// packages/handle/src/init.ts
//
// `handle init` scaffolding core. Kept dependency-injected so tests run fully
// offline: file access, fetch, and keypair generation can all be replaced.

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";

export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const TESTNET_FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export interface HandleInitDeps {
  readEnvFile?: () => string;
  writeEnvFile?: (content: string) => void;
  print?: (line: string) => void;
  fetchImpl?: typeof fetch;
  generateProvider?: () => { publicKey: string; secret: string };
  addUsdcTrustline?: (secret: string, horizonUrl: string) => Promise<boolean>;
}

export interface HandleInitOptions {
  offline?: boolean;
  amountUsdc?: string;
  challengeTtlSec?: number;
  network?: "testnet" | "public";
}

export interface HandleInitResult {
  publicKey: string;
  secret: string;
  envPath: string;
  envWritten: boolean;
  funded: boolean;
  usdcTrustline: boolean;
}

function defaultPrint(line: string): void {
  console.log(line);
}

function generateProviderKeypair(): { publicKey: string; secret: string } {
  const keypair = Keypair.random();
  return { publicKey: keypair.publicKey(), secret: keypair.secret() };
}

/** Merges entries into existing .env content, preserving untouched lines. */
export function mergeEnvContent(
  current: string,
  entries: Record<string, string>,
): string {
  const lines = current.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const seen = new Map<string, number>();

  lines.forEach((line, index) => {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (match) seen.set(match[1], index);
  });

  for (const [key, value] of Object.entries(entries)) {
    const rendered = `${key}=${value}`;
    const existingIndex = seen.get(key);
    if (existingIndex === undefined) {
      lines.push(rendered);
      seen.set(key, lines.length - 1);
    } else {
      lines[existingIndex] = rendered;
    }
  }

  const joined = lines.join("\n");
  return joined.endsWith("\n") ? joined : `${joined}\n`;
}

export function middlewareSnippets(providerAccount: string, amountUsdc: string): Record<string, string> {
  return {
    hono: [
      'import { Hono } from "hono";',
      'import { x402Stellar } from "@flovia/x402-stellar/hono";',
      "",
      "const app = new Hono();",
      "",
      "app.use(",
      '  "/api/*",',
      "  x402Stellar({",
      `    destination: "${providerAccount}",`,
      `    amountUsdc: "${amountUsdc}",`,
      '    network: "testnet",',
      "  }),",
      ");",
      "",
      'app.get("/api/rate", (c) => c.json({ pair: "EUR/USD", rate: 1.0843 }));',
      "",
      "export default app;",
    ].join("\n"),
    express: [
      'import express from "express";',
      'import { x402Express } from "@flovia/x402-stellar/express";',
      "",
      "const app = express();",
      "",
      "app.use(",
      '  "/api/rate",',
      "  x402Express({",
      `    destination: "${providerAccount}",`,
      `    amountUsdc: "${amountUsdc}",`,
      '    network: "testnet",',
      "  }),",
      ");",
      "",
      'app.get("/api/rate", (_req, res) => res.json({ pair: "EUR/USD", rate: 1.0843 }));',
      "",
      "app.listen(3000);",
    ].join("\n"),
    fastify: [
      'import Fastify from "fastify";',
      'import { x402Fastify } from "@flovia/x402-stellar/fastify";',
      "",
      "const app = Fastify();",
      "",
      'app.addHook("preHandler", x402Fastify({',
      `  destination: "${providerAccount}",`,
      `  amountUsdc: "${amountUsdc}",`,
      '  network: "testnet",',
      "}));",
      "",
      'app.get("/api/rate", async () => ({ pair: "EUR/USD", rate: 1.0843 }));',
      "",
      "await app.listen({ port: 3000 });",
    ].join("\n"),
    next: [
      "// app/api/rate/route.ts",
      'import { withX402 } from "@flovia/x402-stellar/next";',
      "",
      "export const GET = withX402(",
      '  async () => Response.json({ pair: "EUR/USD", rate: 1.0843 }),',
      "  {",
      `    destination: "${providerAccount}",`,
      `    amountUsdc: "${amountUsdc}",`,
      '    network: "testnet",',
      "  },",
      ");",
    ].join("\n"),
  };
}

async function fundWithFriendbot(
  publicKey: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const res = await fetchImpl(`${TESTNET_FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
  return res.ok;
}

async function addUsdcTrustline(
  secret: string,
  horizonUrl: string,
): Promise<boolean> {
  const server = new Horizon.Server(horizonUrl);
  const keypair = Keypair.fromSecret(secret);
  const account = await server.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset("USDC", TESTNET_USDC_ISSUER),
      }),
    )
    .setTimeout(30)
    .build();
  tx.sign(keypair);
  const submitted = await server.submitTransaction(tx);
  return Boolean(submitted?.successful);
}

/**
 * Runs `handle init`: writes/updates `.env`, funds and registers the provider
 * account on Testnet (best-effort, skippable with `offline`), and prints the
 * middleware snippet for every supported framework.
 */
export async function runHandleInit(
  opts: HandleInitOptions = {},
  deps: HandleInitDeps = {},
): Promise<HandleInitResult> {
  const print = deps.print ?? defaultPrint;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const generateProvider = deps.generateProvider ?? generateProviderKeypair;
  const trustlineFn = deps.addUsdcTrustline ?? addUsdcTrustline;
  const readEnvFile = deps.readEnvFile ?? (() => "");
  const network = opts.network ?? "testnet";
  const amountUsdc = opts.amountUsdc ?? "0.005";
  const challengeTtlSec = opts.challengeTtlSec ?? 300;
  const offline = opts.offline ?? network === "public";

  const provider = generateProvider();
  let funded = false;
  let usdcTrustline = false;

  if (!offline && network === "testnet") {
    try {
      funded = await fundWithFriendbot(provider.publicKey, fetchImpl);
      if (funded) {
        usdcTrustline = await trustlineFn(provider.secret, TESTNET_HORIZON_URL);
      }
    } catch (err) {
      print(`[handle] Testnet registration failed (continuing offline): ${String(err)}`);
    }
  }

  let envWritten = false;
  const writeEnvFile =
    deps.writeEnvFile ??
    ((content: string) => {
      writeFileSync(".env", content, "utf8");
    });

  const entries: Record<string, string> = {
    PROVIDER_ACCOUNT: provider.publicKey,
    PROVIDER_SECRET: provider.secret,
    HANDLE_NETWORK: network,
    X402_AMOUNT_USDC: amountUsdc,
    X402_CHALLENGE_TTL_SEC: String(challengeTtlSec),
    HORIZON_URL: TESTNET_HORIZON_URL,
  };

  let envWritten = false;
  try {
    const merged = mergeEnvContent(readEnvFile(), entries);
    writeEnvFile(merged);
    envWritten = true;
  } catch (err) {
    print(`[handle] Failed to write .env: ${String(err)}`);
  }

  print("handle init — x402-Stellar provider scaffold");
  print(`Provider account: ${provider.publicKey}`);
  print(f"Network: {network} (amount {amountUsdc} USDC)`);
  if (offline) {
    print("Registration: skipped (--offline / public network)");
  } else if (funded) {
    print("Registration: funded on Testnet");
  } else {
    print("Registration: not funded — retry with network access or fund via Friendbot");
  }
  if (!offline && funded && !usdcTrustline) {
    print("USDC trustline: not established — set it before accepting payments.");
  }
  print("Wrote .env with PROVIDER_ACCOUNT / PROVIDER_SECRET (do not commit it).");
  print("");
  print("Middleware snippets (one per framework):");
  const snippets = middlewareSnippets(provider.publicKey, amountUsdc);
  for (const [framework, snippet] of Object.entries(snippets)) {
    print("");
    print(`--- ${framework} ---`);
    print(snippet);
  }
  print("");
  print("Docs: docs/framework-adapters.md");

  return {
    publicKey: provider.publicKey,
    secret: provider.secret,
    envPath: ".env",
    envWritten,
    funded,
    usdcTrustline,
  };
}
