// code/x402-stellar-middleware/tests/express.conformance.test.ts
//
// Runs the shared conformance suite against the Express adapter. The harness
// drives the middleware with the same structural request/response shapes
// Express uses (req.get, res.status().json()), so no express dependency is
// required to keep verification offline and dependency-free.

import { x402Express } from "../src/adapters/express";
import type { X402HandlerOpts } from "../src/core";
import {
  runAdapterConformance,
  type ConformanceHarness,
  type ConformanceHarnessFactory,
  type ConformanceResponse,
} from "./conformance";

class ExpressHarness {
  private middleware = x402Express(this.opts);
  private requestHeaders: Record<string, string> = {};

  constructor(private readonly opts: X402HandlerOpts) {}

  async request(path: string, init?: { headers?: Record<string, string> }) {
    this.requestHeaders = init?.headers ?? {};
    const captured: ConformanceResponse = { status: 0, headers: {}, body: undefined };

    const req = {
      method: "GET",
      path,
      query: {} as Record<string, unknown>,
      get: (name: string) => this.requestHeaders[name.toLowerCase()],
    };

    const res = {
      setHeader: (name: string, value: string) => {
        captured.headers[name.toLowerCase()] = value;
      },
      status: (code: number) => ({
        json: (body: unknown) => {
          captured.status = code;
          captured.body = body;
        },
      }),
    };

    await this.middleware(req as any, res as any, () => {
      const receipt = (req as any).x402Payment as { memo?: string } | undefined;
      captured.status = 200;
      captured.headers["x-receipt-memo"] = receipt?.memo ?? "";
      captured.body = { served: true };
    });

    return captured;
  }
}

const factory: ConformanceHarnessFactory = {
  name: "express",
  protectedPath: "/api/rate",
  unprotectedPath: "/api/free",
  async build(opts: X402HandlerOpts): Promise<ConformanceHarness> {
    const harness = new ExpressHarness(opts);
    return { request: (path, init) => harness.request(path, init) };
  },
};

runAdapterConformance(factory);
