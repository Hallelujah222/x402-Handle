// packages/handle/src/index.ts
export {
  mergeEnvContent,
  middlewareSnippets,
  runHandleInit,
  TESTNET_FRIENDBOT_URL,
  TESTNET_HORIZON_URL,
  TESTNET_USDC_ISSUER,
} from "./init";
export type {
  HandleInitDeps,
  HandleInitOptions,
  HandleInitResult,
} from "./init";
export { parseInitArgs, runHandleCli, usage } from "./cli";
export type { ParsedInitArgs } from "./cli";
