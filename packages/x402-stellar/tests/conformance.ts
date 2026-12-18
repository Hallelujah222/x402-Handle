// code/x402-stellar-middleware/tests/conformance.ts
//
// Shared conformance suite for every adapter (hono, express, fastify, next).
// A harness builds the adapter with the given options and exposes a minimal
// fetch-like `request` function. The suite is fully offline: on-chain
// verification is injected as a fake, so it exercises adapter plumbing plus
// the core protocol decisions (402 challenge, valid payment, replay, memo
// expiry) without touching Horizon.

import { describe, expect, test } from "bun:test";

import type { X402HandlerOpts, X402Result } from "../src/core";
import type { PaymentVerifier } from "../src/core";

export interface ConformanceRequestInit {
  headers?: Record<string, string>;
}

export interface ConformanceResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface ConformanceHarness {
  request(path: string, init?: ConformanceRequestInit): Promise<ConformanceResponse>;
}

export interface ConformanceHarnessFactory {
  name: string;
  protectedPath: string;
  unprotectedPath: string;
  build(opts: X402HandlerOpts): Promise<ConformanceHarness>;
}

const DESTINATION = "GDESTINATIONDESTINATIONDESTINATIONDESTINATIONDESTIN";

function paidResult(memo: string): X402PaidLike {
  return {
    ok: true,
    payer: "GPGAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPA",
    amount: "0.005",
    txHash: `tx-${memo}`,
    memo,
  };
}

type X402PaidLike = {
  ok: true;
  payer: string;
  amount: string;
  txHash: string;
  memo: string;
};

/** Fake verifier that treats any header "tx-ok-<memo>" as a valid payment. */
export function fakeVerifier(): PaymentVerifier {
  return async ({ txHash, expected }) => {
    if (txHash === "tx-horizon-down") {
      return { ok: false, reason: "horizon_error", detail: "injected failure" };
    }
    if (txHash.startsWith("tx-wrong-memo")) {
      return { ok: false, reason: "memo_mismatch", detail: "injected mismatch" };
    }
    if (txHash.startsWith("tx-wrong-destination")) {
      return { ok: false, reason: "destination_mismatch", detail: "injected mismatch" };
    }
    if (txHash.startsWith("tx-underpay")) {
      return { ok: false, reason: "underpayment", detail: "injected underpayment" };
    }
    if (txHash.startsWith("tx-unsuccessful")) {
      return { ok: false, reason: "tx_failed", detail: "injected failed tx" };
    }
    return paidResult(expected.memo);
  };
}

export function conformanceOpts(overrides: Partial<X402HandlerOpts> = {}): X402HandlerOpts {
  return {
    destination: DESTINATION,
    amountUsdc: "0.005",
    network: "testnet",
    challengeTtlSec: 1,
    verifyPayment: fakeVerifier(),
    ...overrides,
  };
}

/**
 * Runs the adapter conformance suite (402 challenge, valid payment, replay,
 * expired memo) against a harness factory. Called from every adapter's test
 * file so all frameworks share the exact same protocol assertions.
 */
export function runAdapterConformance(factory: ConformanceHarnessFactory): void {
  describe(`${factory.name} adapter conformance`, () => {
    test("responds 402 with a parseable challenge when no payment is present", async () => {
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const res = await harness.request(factory.protectedPath);
      expect(res.status).toBe(402);
      const challenge = res.body as Record<string, unknown>;
      expect(challenge.version).toBe("x402-stellar-1");
      expect(challenge.network).toBe("testnet");
      expect((challenge.asset as Record<string, string>).code).toBe("USDC");
      expect((challenge.asset as Record<string, string>).issuer).toBe(
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      );
      expect(challenge.amount).toBe("0.005");
      expect(challenge.destination).toBe(DESTINATION);
      expect(typeof challenge.memo).toBe("string");
      expect((challenge.memo as string).length).toBeLessThanOrEqual(28);
      expect(typeof challenge.expires_at).toBe("string");
      const memoHeader = headerValue(res.headers, "x-payment-memo");
      expect(memoHeader).toBe(challenge.memo);
    });

    test("serves the protected resource after a valid payment", async () => {
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const challengeRes = await harness.request(factory.protectedPath);
      const challenge = challengeRes.body as Record<string, unknown>;
      const memo = challenge.memo as string;

      const paid = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": `tx-ok-${memo};memo=${memo}` },
      });
      expect(paid.status).toBe(200);
      expect(paid.body).toEqual({ served: true });
      expect(paid.headers["x-receipt-memo"]).toBe(memo);
    });

    test("rejects a replayed payment with already_consumed", async () => {
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const challengeRes = await harness.request(factory.protectedPath);
      const memo = (challengeRes.body as Record<string, unknown>).memo as string;
      const paymentHeader = `tx-ok-${memo};memo=${memo}`;

      const first = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": paymentHeader },
      });
      expect(first.status).toBe(200);

      const replay = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": paymentHeader },
      });
      expect(replay.status).toBe(402);
      expect(replay.body).toMatchObject({ error: "already_consumed" });
    });

    test("rejects a payment against an expired challenge memo", async () => {
      const harness = await factory.build(
        conformanceOpts({
          challengeTtlSec: 0,
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const challengeRes = await harness.request(factory.protectedPath);
      const memo = (challengeRes.body as Record<string, unknown>).memo as string;

      const paid = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": `tx-ok-${memo};memo=${memo}` },
      });
      expect(paid.status).toBe(402);
      expect(paid.body).toMatchObject({ error: "challenge_expired" });
    });

    test("forwards payment-verification failures as 402 errors", async () => {
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const challengeRes = await harness.request(factory.protectedPath);
      const memo = (challengeRes.body as Record<string, unknown>).memo as string;

      const mismatch = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": `tx-wrong-memo-${memo};memo=${memo}` },
      });
      expect(mismatch.status).toBe(402);
      expect(mismatch.body).toMatchObject({ error: "memo_mismatch" });

      const underpaid = await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": `tx-underpay-${memo};memo=${memo}` },
      });
      expect(underpaid.status).toBe(402);
      expect(underpaid.body).toMatchObject({ error: "underpayment" });
    });

    test("skips protection on paths outside pathPattern", async () => {
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
        }),
      );
      const res = await harness.request(factory.unprotectedPath);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ served: true });
    });

    test("delivers onPaymentVerified with the receipt", async () => {
      const receipts: Array<Record<string, string>> = [];
      const harness = await factory.build(
        conformanceOpts({
          pathPattern: new RegExp(`^${escapeRegExp(factory.protectedPath)}$`),
          onPaymentVerified: async (info) => {
            receipts.push({ txHash: info.txHash, payer: info.payer, memo: info.memo });
          },
        }),
      );
      const challengeRes = await harness.request(factory.protectedPath);
      const memo = (challengeRes.body as Record<string, unknown>).memo as string;

      await harness.request(factory.protectedPath, {
        headers: { "X-PAYMENT": `tx-ok-${memo};memo=${memo}` },
      });

      expect(receipts.length).toBe(1);
      expect(receipts[0]?.memo).toBe(memo);
      expect(receipts[0]?.txHash).toBe(`tx-ok-${memo}`);
      expect(receipts[0]?.payer).toBe("GPGAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPAYERPA");
    });
  });
}

export const conformanceDestination = DESTINATION;

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const key = Object.keys(headers).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key === undefined ? undefined : headers[key];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Re-exported for adapter tests that assert on core results directly.
export type { X402Result };
