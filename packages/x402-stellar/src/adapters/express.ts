// code/x402-stellar-middleware/src/adapters/express.ts
//
// Express adapter around the framework-agnostic core. Typed against minimal
// structural interfaces so the package does not need express as a dependency.
//
// Uso:
//   import { x402Express } from "@flovia/x402-stellar/express";
//   app.use("/api/rate", x402Express({ destination, amountUsdc, network }));

import { handleX402, type X402HandlerOpts } from "../core";

export interface X402ExpressRequest {
  method?: string;
  path: string;
  query?: Record<string, unknown>;
  get(name: string): string | undefined;
}

export interface X402ExpressResponse {
  status(code: number): { json(body: unknown): unknown };
  setHeader(name: string, value: string): unknown;
}

export type X402ExpressNext = (err?: unknown) => void;

export type X402ExpressMiddleware = (
  req: X402ExpressRequest,
  res: X402ExpressResponse,
  next: X402ExpressNext,
) => Promise<void>;

export function x402Express(opts: X402HandlerOpts): X402ExpressMiddleware {
  const handler = handleX402(opts);

  return async (req, res, next) => {
    const query = normalizeQuery(req.query);
    const result = await handler({
      method: req.method,
      path: req.path,
      query,
      header: (name) => req.get(name),
    });

    if (result.paid) {
      (req as any).x402Payment = result.receipt;
      return next();
    }

    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }
    res.status(result.status).json(result.body);
  };
}

/** Express query values may arrive as string[] | ParsedQs | ParsedQs[]. */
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
