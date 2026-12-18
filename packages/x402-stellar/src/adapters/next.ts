// code/x402-stellar-middleware/src/adapters/next.ts
//
// Next.js App Router adapter around the framework-agnostic core. Returns a
// standard route handler that either serves the protected resource or the
// 402 challenge. The injected handler receives the verified payment receipt
// via the `x402` argument.
//
// Uso (app/api/rate/route.ts):
//   import { withX402 } from "@flovia/x402-stellar/next";
//   export const GET = withX402(
//     async (request, { receipt }) => Response.json({ pair: "EUR/USD", rate: 1.0843 }),
//     { destination: process.env.PROVIDER_ACCOUNT!, amountUsdc: "0.005", network: "testnet" },
//   );

import {
  handleX402,
  x402RequestFromWebRequest,
  type X402HandlerOpts,
  type X402Receipt,
} from "../core";

export interface X402NextContext {
  receipt: X402Receipt | undefined;
}

export type X402NextHandler = (
  request: Request,
  context: X402NextContext,
) => Promise<Response> | Response;

export function withX402(
  routeHandler: X402NextHandler,
  opts: X402HandlerOpts,
): (request: Request) => Promise<Response> {
  const handler = handleX402(opts);

  return async (request: Request): Promise<Response> => {
    const result = await handler(x402RequestFromWebRequest(request));

    if (result.paid) {
      return routeHandler(request, { receipt: result.receipt });
    }

    return Response.json(result.body, {
      status: result.status,
      headers: result.headers,
    });
  };
}
