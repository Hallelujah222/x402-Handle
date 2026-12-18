// code/x402-stellar-middleware/src/core.ts
//
// Framework-agnostic x402-Stellar handler. `handleX402` takes a minimal,
// framework-neutral request shape and returns a plain result object:
//
//   - no valid payment present -> { status, headers, body } to serialize as-is
//   - valid payment            -> { paid: true, receipt } and the caller serves
//                                  the protected resource
//
// Adapters (hono, express, fastify, next) map this result onto their own
// request/response APIs. All protocol decisions (challenge issuance, memo
// expiry, replay protection, on-chain verification) live here.

import { randomUUID } from "node:crypto";

import {
  X402_VERSION,
  type X402Challenge,
  type X402ServerConfig,
  type VerifyResult,
} from "./types";
import type { ReplayCache } from "./replay-cache";
import { createReplayCache } from "./replay-cache";
import { verifyUsdcPayment } from "./verify";

const USDC_ISSUERS = {
  testnet: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  public: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
};

/** Minimal framework-neutral request shape consumed by `handleX402`. */
export interface X402Request {
  method?: string;
  /** URL pathname (no query string), e.g. "/api/rate". */
  path: string;
  /** Query params already decoded, e.g. { memo: "fl-abc" }. */
  query?: Record<string, string | string[] | undefined>;
  /** Case-insensitive header lookup. */
  header: (name: string) => string | undefined;
}

/** Receipt attached to a request whose payment was verified. */
export interface X402Receipt {
  txHash: string;
  payer: string;
  amount: string;
  memo: string;
}

export type X402UnpaidResult = {
  paid: false;
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

export type X402PaidResult = {
  paid: true;
  receipt: X402Receipt;
};

export type X402Result = X402UnpaidResult | X402PaidResult;

/** Builds an `X402Request` from a standard web `Request` (Next.js, Workers). */
export function x402RequestFromWebRequest(request: Request): X402Request {
  const url = new URL(request.url);
  const query: Record<string, string | string[] | undefined> = {};
  for (const key of url.searchParams.keys()) {
    const values = url.searchParams.getAll(key);
    query[key] = values.length > 1 ? values : values[0];
  }
  return {
    method: request.method,
    path: url.pathname,
    query,
    header: (name) => request.headers.get(name) ?? undefined,
  };
}

interface ChallengeState {
  memo: string;
  expiresAt: number;
}

export interface ChallengeStore {
  issue(memo: string, expiresAt: number): void;
  consume(memo: string): ChallengeState | undefined;
}

export function createChallengeStore(opts: { ttlMs?: number } = {}): ChallengeStore {
  const ttl = opts.ttlMs ?? 24 * 60 * 60 * 1000;
  const store = new Map<string, ChallengeState>();
  return {
    issue(memo, expiresAt) {
      const now = Date.now();
      for (const [key, state] of store) {
        if (state.expiresAt + ttl < now) store.delete(key);
      }
      store.set(memo, { memo, expiresAt });
    },
    consume(memo) {
      const state = store.get(memo);
      if (!state) return undefined;
      store.delete(memo);
      return state;
    },
  };
}

export type PaymentVerifier = (opts: {
  txHash: string;
  expected: {
    destination: string;
    amountUsdc: string;
    memo: string;
    network: "testnet" | "public";
    usdcIssuer?: string;
  };
  horizonUrl?: string;
}) => Promise<VerifyResult>;

export interface X402HandlerOpts extends X402ServerConfig {
  replayCache?: ReplayCache;
  challengeStore?: ChallengeStore;
  /** Injectable verifier; defaults to Horizon verification. Tests use fakes. */
  verifyPayment?: PaymentVerifier;
}

export interface X402Handler {
  (request: X402Request): Promise<X402Result>;
}

/**
 * Memo unique per challenge: short (28 Stellar bytes) and random.
 * Format: "fl-<10hex>" -> 13 chars, inside the Stellar memo limit.
 */
function newMemo(): string {
  return `fl-${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

function parsePaymentHeader(paymentHeader: string): { txHash: string; memo?: string } {
  let txHash = paymentHeader.trim();
  let memo: string | undefined;
  if (paymentHeader.includes(";")) {
    const parts = paymentHeader.split(";").map((s) => s.trim());
    txHash = parts[0];
    for (const p of parts.slice(1)) {
      const [k, v] = p.split("=");
      if (k === "memo" && v) memo = v;
    }
  }
  return { txHash, memo };
}

/** Extracts a single query param value, tolerating array forms. */
function queryParam(
  query: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  const raw = query?.[name];
  if (raw == null) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

/** Creates a framework-agnostic x402 handler bound to one paid resource. */
export function handleX402(opts: X402HandlerOpts): X402Handler {
  const replayCache = opts.replayCache ?? createReplayCache();
  const challengeStore = opts.challengeStore ?? createChallengeStore();
  const verify = opts.verifyPayment ?? verifyUsdcPayment;
  const ttl = opts.challengeTtlSec ?? 300;
  const issuer = opts.usdcIssuer ?? USDC_ISSUERS[opts.network];

  function challenge(memo: string): X402Challenge {
    return {
      version: X402_VERSION,
      network: opts.network,
      asset: { code: "USDC", issuer },
      amount: opts.amountUsdc,
      destination: opts.destination,
      memo,
      expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  function unpaid(body: unknown, status = 402, headers: Record<string, string> = {}) {
    return { paid: false as const, status, headers, body };
  }

  return async (request: X402Request): Promise<X402Result> => {
    if (opts.pathPattern && !opts.pathPattern.test(request.path)) {
      // Unprotected path: adapters treat this as "continue without payment".
      return { paid: true, receipt: { txHash: "", payer: "", amount: "", memo: "" } };
    }

    const paymentHeader = request.header("X-PAYMENT");

    // ─── No payment: respond 402 with challenge ───────────────────────
    if (!paymentHeader) {
      const memo = newMemo();
      challengeStore.issue(memo, Date.now() + ttl * 1000);
      return unpaid(
        challenge(memo),
        402,
        { "X-PAYMENT-MEMO": memo, "Content-Type": "application/json" },
      );
    }

    // ─── Payment present: verify ──────────────────────────────────────
    const { txHash, memo: headerMemo } = parsePaymentHeader(paymentHeader);

    if (replayCache.has(txHash)) {
      return unpaid({
        error: "already_consumed",
        detail: "This payment was already used.",
      });
    }

    const expectedMemo = headerMemo ?? queryParam(request.query, "memo");
    if (!expectedMemo) {
      return unpaid({ ...challenge(newMemo()), error: "missing_memo" });
    }

    const state = challengeStore.consume(expectedMemo);
    if (!state) {
      return unpaid({ error: "unknown_challenge", detail: "Challenge expired or unknown memo." });
    }
    if (state.memo !== expectedMemo || state.expiresAt < Date.now()) {
      return unpaid({
        error: "challenge_expired",
        detail: "Challenge expired before payment verification.",
      });
    }

    const result = await verify({
      txHash,
      expected: {
        destination: opts.destination,
        amountUsdc: opts.amountUsdc,
        memo: expectedMemo,
        network: opts.network,
        usdcIssuer: issuer,
      },
      horizonUrl: opts.horizonUrl,
    });

    if (!result.ok) {
      return unpaid({ error: result.reason, detail: result.detail });
    }

    // ─── Valid payment: mark consumed + optional callback ─────────────
    replayCache.add(txHash);
    if (opts.onPaymentVerified) {
      try {
        await opts.onPaymentVerified({
          txHash: result.txHash,
          payer: result.payer,
          amount: result.amount,
          memo: result.memo,
        });
      } catch (err) {
        console.error("[x402-stellar] onPaymentVerified callback error:", err);
      }
    }

    return {
      paid: true,
      receipt: {
        txHash: result.txHash,
        payer: result.payer,
        amount: result.amount,
        memo: result.memo,
      },
    };
  };
}
