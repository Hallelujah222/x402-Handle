// code/x402-stellar-middleware/tests/hono.conformance.test.ts
//
// Runs the shared conformance suite against the Hono adapter using the real
// Hono app + middleware stack. Only offline fake verification is involved.

import { Hono } from "hono";

import { x402Stellar } from "../src/adapters/hono";
import type { X402HandlerOpts } from "../src/core";
import {
  runAdapterConformance,
  type ConformanceHarness,
  type ConformanceHarnessFactory,
  type ConformanceResponse,
} from "./conformance";

const factory: ConformanceHarnessFactory = {
  name: "hono",
  protectedPath: "/api/rate",
  unprotectedPath: "/api/free",
  async build(opts: X402HandlerOpts): Promise<ConformanceHarness> {
    const app = new Hono();
    app.use(x402Stellar(opts));
    app.get("/api/rate", (c) => {
      const receipt = (c.get("x402Payment" as any) ?? {}) as { memo?: string };
      c.header("X-Receipt-Memo", receipt?.memo ?? "");
      return c.json({ served: true });
    });
    app.get("/api/free", (c) => c.json({ served: true }));

    return {
      async request(path, init): Promise<ConformanceResponse> {
        const res = await app.request(path, { headers: init?.headers ?? {} });
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        let body: unknown;
        const text = await res.text();
        try {
          body = text ? JSON.parse(text) : undefined;
        } catch {
          body = text;
        }
        return { status: res.status, headers, body };
      },
    };
  },
};

runAdapterConformance(factory);
