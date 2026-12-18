// code/x402-stellar-middleware/src/adapters/hono.ts
//
// Hono adapter around the framework-agnostic core. Behavior is identical to
// the previous Hono-native middleware; protocol decisions live in core.ts.

import type { Context, MiddlewareHandler } from "hono";

import { handleX402, type X402HandlerOpts } from "../core";

export interface X402StellarMiddlewareOpts extends X402HandlerOpts {}

export function x402Stellar(opts: X402StellarMiddlewareOpts): MiddlewareHandler {
  const handler = handleX402(opts);

  return async (c: Context, next) => {
    const query = c.req.query();
    const result = await handler({
      method: c.req.method,
      path: c.req.path,
      query,
      header: (name) => c.req.header(name),
    });

    if (result.paid) {
      c.set("x402Payment" as any, result.receipt);
      return next();
    }

    for (const [key, value] of Object.entries(result.headers)) {
      c.header(key, value);
    }
    return c.json(result.body, result.status as any);
  };
}
