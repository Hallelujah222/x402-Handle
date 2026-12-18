// code/x402-stellar-middleware/tests/next.conformance.test.ts
//
// Runs the shared conformance suite against the Next.js App Router adapter.
// The harness drives the wrapped route handler with real web Request/Response
// objects, which is exactly what Next.js passes to route handlers.

import { withX402 } from "../src/adapters/next";
import type { X402HandlerOpts } from "../src/core";
import {
  runAdapterConformance,
  type ConformanceHarness,
  type ConformanceHarnessFactory,
  type ConformanceResponse,
} from "./conformance";

const factory: ConformanceHarnessFactory = {
  name: "next",
  protectedPath: "/api/rate",
  unprotectedPath: "/api/free",
  async build(opts: X402HandlerOpts): Promise<ConformanceHarness> {
    const protectedHandler = withX402(
      (_request, { receipt }) =>
        Response.json({ served: true }, { headers: { "X-Receipt-Memo": receipt?.memo ?? "" } }),
      opts,
    );
    const unprotectedHandler = withX402(async () => Response.json({ served: true }), opts);

    async function run(
      path: string,
      handler: (request: Request) => Promise<Response>,
      init?: { headers?: Record<string, string> },
    ): Promise<ConformanceResponse> {
      const request = new Request(`https://provider.example${path}`, {
        method: "GET",
        headers: init?.headers ?? {},
      });
      const res = await handler(request);
      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      const text = await res.text();
      let body: unknown;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = text;
      }
      return { status: res.status, headers, body };
    }

    return {
      async request(path, init) {
        if (path === factory.unprotectedPath) {
          return run(path, unprotectedHandler, init);
        }
        return run(path, protectedHandler, init);
      },
    };
  },
};

runAdapterConformance(factory);
