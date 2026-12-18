// code/x402-stellar-middleware/tests/core.test.ts
//
// Unit tests for the framework-agnostic core beyond the adapter conformance
// suite: query-param memo fallback, unknown challenges, horizon failures,
// shared replay caches, and web Request normalization.

import { describe, expect, test } from "bun:test";

import {
  createChallengeStore,
  handleX402,
  x402RequestFromWebRequest,
  type X402Request,
} from "../src/core";
import { createReplayCache } from "../src/replay-cache";
import { conformanceOpts } from "./conformance";

function request(
  path: string,
  headers: Record<string, string> = {},
  query: Record<string, string | string[] | undefined> = {},
): X402Request {
  return {
    method: "GET",
    path,
    query,
    header: (name) => headers[name],
  };
}

describe("handleX402 core", () => {
  test("accepts a memo supplied via query param fallback", async () => {
    const handler = handleX402(conformanceOpts());
    const challenge = await handler(request("/api/rate"));
    if (challenge.paid) throw new Error("expected unpaid challenge");
    const memo = (challenge.body as Record<string, unknown>).memo as string;

    const paid = await handler(
      request("/api/rate", { "X-PAYMENT": `tx-ok-${memo}` }, { memo }),
    );
    expect(paid.paid).toBe(true);
    if (paid.paid) {
      expect(paid.receipt.memo).toBe(memo);
    }
  });

  test("rejects an unknown memo with unknown_challenge", async () => {
    const handler = handleX402(conformanceOpts());
    const res = await handler(
      request("/api/rate", { "X-PAYMENT": "tx-ok-fl-unknown;memo=fl-unknown" }),
    );
    expect(res.paid).toBe(false);
    if (!res.paid) {
      expect(res.status).toBe(402);
      expect(res.body).toMatchObject({ error: "unknown_challenge" });
    }
  });

  test("propagates horizon failures as 402 errors", async () => {
    const handler = handleX402(conformanceOpts());
    const res = await handler(
      request("/api/rate", { "X-PAYMENT": "tx-horizon-down;memo=fl-any" }, { memo: "fl-any" }),
    );
    if (!res.paid) {
      expect(res.status).toBe(402);
      expect(res.body).toMatchObject({ error: "horizon_error" });
    }
  });

  test("reuses shared replay cache and challenge store across handlers", async () => {
    const replayCache = createReplayCache();
    const challengeStore = createChallengeStore();
    const base = conformanceOpts({ replayCache, challengeStore });

    const issuer = handleX402(base);
    const challenge = await issuer(request("/api/rate"));
    const memo = (challenge.body as Record<string, unknown>).memo as string;

    const payer = handleX402(base);
    const first = await payer(request("/api/rate", { "X-PAYMENT": `tx-ok-${memo};memo=${memo}` }));
    expect(first.paid).toBe(true);

    const replay = await payer(request("/api/rate", { "X-PAYMENT": `tx-ok-${memo};memo=${memo}` }));
    expect(replay.paid).toBe(false);
    if (!replay.paid) {
      expect(replay.body).toMatchObject({ error: "already_consumed" });
    }
  });

  test("challenge memo binds a single payment even when the verifier is permissive", async () => {
    const handler = handleX402(conformanceOpts());
    const challenge = await handler(request("/api/rate"));
    const memo = (challenge.body as Record<string, unknown>).memo as string;

    const paid = await handler(
      request("/api/rate", { "X-PAYMENT": `tx-other-1;memo=${memo}` }, { memo }),
    );
    expect(paid.paid).toBe(true);

    // The memo was consumed: a second, otherwise valid payment must 402.
    const second = await handler(
      request("/api/rate", { "X-PAYMENT": `tx-other-2;memo=${memo}` }, { memo }),
    );
    expect(second.paid).toBe(false);
    if (!second.paid) {
      expect(second.body).toMatchObject({ error: "unknown_challenge" });
    }
  });
});

describe("x402RequestFromWebRequest", () => {
  test("normalizes path, query, and headers of a web Request", async () => {
    const webRequest = new Request("https://provider.example/api/rate?memo=fl-abc", {
      method: "GET",
      headers: { "X-PAYMENT": "tx-ok-fl-abc" },
    });
    const normalized = x402RequestFromWebRequest(webRequest);
    expect(normalized.path).toBe("/api/rate");
    expect(normalized.query?.memo).toBe("fl-abc");
    expect(normalized.header("X-PAYMENT")).toBe("tx-ok-fl-abc");
    expect(normalized.header("x-payment")).toBe("tx-ok-fl-abc");
  });
});
