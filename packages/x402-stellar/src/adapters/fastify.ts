// code/x402-stellar-middleware/src/adapters/fastify.ts
//
// Fastify adapter around the framework-agnostic core. Typed against minimal
// structural interfaces so the package does not need fastify as a dependency.
//
// Uso:
//   import { x402Fastify } from "@flovia/x402-stellar/fastify";
//   app.addHook("preHandler", x402Fastify({ destination, amountUsdc, network }));

import { handleX402, type X402HandlerOpts } from "../core";

export interface X402FastifyRequest {
  method?: string;
  url?: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
}

export interface X402FastifyReply {
  code(status: number): X402FastifyReply;
  header(name: string, value: string): unknown;
  send(body: unknown): unknown;
}

export type X402FastifyPreHandler = (
  request: X402FastifyRequest,
  reply: X402FastifyReply,
) => Promise<void>;

export function x402Fastify(opts: X402HandlerOpts): X402FastifyPreHandler {
  const handler = handleX402(opts);

  return async (request, reply) => {
    const path = extractPath(request.url ?? "/");
    const query = normalizeQuery(request.query);
    const result = await handler({
      method: request.method,
      path,
      query,
      header: (name) => firstHeaderValue(request.headers?.[name.toLowerCase()]),
    });

    if (result.paid) {
      (request as any).x402Payment = result.receipt;
      return;
    }

    for (const [key, value] of Object.entries(result.headers)) {
      reply.header(key, value);
    }
    reply.code(result.status).send(result.body);
  };
}

function extractPath(url: string): string {
  const queryIndex = url.indexOf("?");
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  if (value == null) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function normalizeQuery(
  query: Record<string, unknown> | undefined,
): Record<string, string | string[] | undefined> {
  const normalized: Record<string, string | string[] | undefined> = {};
  if (!query) return normalized;
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") {
      normalized[key] = value;
    } else if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
      normalized[key] = value as string[];
    }
  }
  return normalized;
}
