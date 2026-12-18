// code/x402-stellar-middleware/tests/fastify.conformance.test.ts
//
// Runs the shared conformance suite against the Fastify adapter. The harness
// drives the preHandler hook with the same structural request/reply shapes
// Fastify uses (request.headers, reply.code().send()), so no fastify
// dependency is required to keep verification offline.

import { x402Fastify } from "../src/adapters/fastify";
import type { X402HandlerOpts } from "../src/core";
import {
  runAdapterConformance,
  type ConformanceHarness,
  type ConformanceHarnessFactory,
  type ConformanceResponse,
} from "./conformance";

class FastifyHarness {
  private preHandler = x402Fastify(this.opts);
  private requestHeaders: Record<string, string> = {};

  constructor(private readonly opts: X402HandlerOpts) {}

  async request(path: string, init?: { headers?: Record<string, string> }) {
    this.requestHeaders = init?.headers ?? {};
    const captured: ConformanceResponse = { status: 0, headers: {}, body: undefined };

    const request = {
      method: "GET",
      url: path,
      query: {} as Record<string, unknown>,
      headers: Object.fromEntries(
        Object.entries(this.requestHeaders).map(([key, value]) => [key.toLowerCase(), value]),
      ),
    };

    const reply = {
      header: (name: string, value: string) => {
        captured.headers[name.toLowerCase()] = value;
      },
      code: (status: number) => ({
        send: (body: unknown) => {
          captured.status = status;
          captured.body = body;
          return reply;
        },
      }),
      send: (body: unknown) => {
        captured.body = body;
      },
    };

    await this.preHandler(request as any, reply as any);

    if (captured.status === 0) {
      const receipt = (request as any).x402Payment as { memo?: string } | undefined;
      captured.status = 200;
      captured.headers["x-receipt-memo"] = receipt?.memo ?? "";
      captured.body = { served: true };
    }

    return captured;
  }
}

const factory: ConformanceHarnessFactory = {
  name: "fastify",
  protectedPath: "/api/rate",
  unprotectedPath: "/api/free",
  async build(opts: X402HandlerOpts): Promise<ConformanceHarness> {
    const harness = new FastifyHarness(opts);
    return { request: (path, init) => harness.request(path, init) };
  },
};

runAdapterConformance(factory);
