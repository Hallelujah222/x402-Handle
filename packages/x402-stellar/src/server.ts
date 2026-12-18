// code/x402-stellar-middleware/src/server.ts
//
// Backwards-compatible entrypoint for the Hono middleware. The implementation
// moved to the framework-agnostic core plus the Hono adapter; new code should
// import from "@flovia/x402-stellar/hono" (or keep using this path).

export { x402Stellar } from "./adapters/hono";
export type {
  X402StellarMiddlewareOpts,
} from "./adapters/hono";
export {
  handleX402,
  x402RequestFromWebRequest,
} from "./core";
export type {
  X402Handler,
  X402HandlerOpts,
  X402PaidResult,
  X402Receipt,
  X402Request,
  X402Result,
  X402UnpaidResult,
  ChallengeStore,
  PaymentVerifier,
} from "./core";
