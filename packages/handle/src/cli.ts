// packages/handle/src/cli.ts
//
// Argument parsing for the `handle` CLI. Only `handle init` exists today;
// unknown subcommands print usage and exit non-zero.

import { readFileSync, writeFileSync } from "node:fs";

import { runHandleInit, type HandleInitOptions } from "./init";

export interface ParsedInitArgs {
  opts: HandleInitOptions;
  help: boolean;
}

/** Parses `handle init [--offline] [--amount <usdc>] [--ttl <sec>] [--network testnet|public]`. */
export function parseInitArgs(argv: string[]): ParsedInitArgs {
  const opts: HandleInitOptions = {};
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--amount") {
      const value = argv[++i];
      if (value !== undefined) opts.amountUsdc = value;
    } else if (arg === "--ttl") {
      const value = argv[++i];
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) opts.challengeTtlSec = parsed;
    } else if (arg === "--network") {
      const value = argv[++i];
      if (value === "testnet" || value === "public") opts.network = value;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    }
  }

  return { opts, help };
}

export function usage(): string {
  return [
    "handle — x402-Stellar provider tooling",
    "",
    "Usage:",
    "  handle init [--offline] [--amount <usdc>] [--ttl <sec>] [--network testnet|public]",
    "",
    "Commands:",
    "  init   Scaffolds .env, registers the provider account on Testnet, and",
    "         prints the x402 middleware snippet for Hono, Express, Fastify and Next.js.",
    "",
    "Flags:",
    "  --offline           Skip all live network calls.",
    "  --amount <usdc>     Price per request (default 0.005).",
    "  --ttl <sec>         Challenge TTL in seconds (default 300).",
    "  --network <net>     testnet (default) or public (init only scaffolds).",
  ].join("\n");
}

export async function runHandleCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h") {
    console.log(usage());
    return command ? 0 : 1;
  }

  if (command !== "init") {
    console.error(`Unknown command: ${command}`);
    console.log(usage());
    return 1;
  }

  const { opts, help } = parseInitArgs(rest);
  if (help) {
    console.log(usage());
    return 0;
  }

  await runHandleInit(opts, {
    readEnvFile: () => {
      try {
        return readFileSync(".env", "utf8");
      } catch {
        return "";
      }
    },
    writeEnvFile: (content) => {
      writeFileSync(".env", content, "utf8");
    },
  });
  return 0;
}
