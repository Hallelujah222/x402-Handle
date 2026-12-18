// packages/handle/tests/init.test.ts
//
// Offline tests for `handle init`: env scaffolding, snippet printing, flag
// parsing, and best-effort Testnet registration with an injected fetch.

import { describe, expect, test } from "bun:test";

import { mergeEnvContent, middlewareSnippets, runHandleInit } from "../src/init";
import { parseInitArgs, usage } from "../src/cli";

const PROVIDER = {
  publicKey: "GPROVIDERPROVIDERPROVIDERPROVIDERPROVIDERPROVIDERPROVID",
  secret: "SSECRETSECRETSECRETSECRETSECRETSECRETSECRETSECRETSECRE",
};

function harness() {
  const printed: string[] = [];
  let envContent = "";
  const urls: string[] = [];
  return {
    printed,
    urls,
    readEnv: () => envContent,
    deps: {
      print: (line: string) => {
        printed.push(line);
      },
      readEnvFile: () => envContent,
      writeEnvFile: (content: string) => {
        envContent = content;
      },
      fetchImpl: (async (url: unknown) => {
        urls.push(String(url));
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
      generateProvider: () => ({ ...PROVIDER }),
    },
  };
}

describe("mergeEnvContent", () => {
  test("appends new keys and updates existing ones", () => {
    const merged = mergeEnvContent("EXISTING=1\nKEPT=no\n", {
      EXISTING: "2",
      NEW_KEY: "value",
    });
    expect(merged).toContain("EXISTING=2");
    expect(merged).toContain("KEPT=no");
    expect(merged).toContain("NEW_KEY=value");
    expect(merged).not.toContain("EXISTING=1");
  });
});

describe("middlewareSnippets", () => {
  test("contains one working snippet per framework", () => {
    const snippets = middlewareSnippets(PROVIDER.publicKey, "0.005");
    expect(Object.keys(snippets).sort()).toEqual(["express", "fastify", "hono", "next"]);
    expect(snippets.hono).toContain('import { x402Stellar } from "@flovia/x402-stellar/hono";');
    expect(snippets.express).toContain('import { x402Express } from "@flovia/x402-stellar/express";');
    expect(snippets.fastify).toContain('import { x402Fastify } from "@flovia/x402-stellar/fastify";');
    expect(snippets.next).toContain('import { withX402 } from "@flovia/x402-stellar/next";');
    for (const snippet of Object.values(snippets)) {
      expect(snippet).toContain(PROVIDER.publicKey);
      expect(snippet).toContain('"0.005"');
    }
  });
});

describe("runHandleInit", () => {
  test("scaffolds .env and prints snippets offline without network calls", async () => {
    const h = harness();
    const result = await runHandleInit({ offline: true }, h.deps);

    expect(result.publicKey).toBe(PROVIDER.publicKey);
    expect(result.funded).toBe(false);
    expect(h.urls.length).toBe(0);
    expect(h.readEnv()).toContain(`PROVIDER_ACCOUNT=${PROVIDER.publicKey}`);
    expect(h.readEnv()).toContain(`PROVIDER_SECRET=${PROVIDER.secret}`);
    expect(h.readEnv()).toContain("HANDLE_NETWORK=testnet");
    expect(h.readEnv()).toContain("X402_AMOUNT_USDC=0.005");
    expect(h.readEnv()).toContain("X402_CHALLENGE_TTL_SEC=300");
    expect(h.readEnv()).toContain("HORIZON_URL=https://horizon-testnet.stellar.org");

    const output = h.printed.join("\n");
    expect(output).toContain("@flovia/x402-stellar/hono");
    expect(output).toContain("@flovia/x402-stellar/express");
    expect(output).toContain("@flovia/x402-stellar/fastify");
    expect(output).toContain("@flovia/x402-stellar/next");
    expect(output).toContain("docs/framework-adapters.md");
  });

  test("registers the provider on Testnet via Friendbot when online", async () => {
    const h = harness();
    const result = await runHandleInit(
      {},
      { ...h.deps, addUsdcTrustline: async () => true },
    );

    expect(h.urls.some((url) => url.startsWith("https://friendbot.stellar.org/?addr="))).toBe(
      true,
    );
    expect(h.urls.some((url) => url.includes(encodeURIComponent(PROVIDER.publicKey)))).toBe(true);
    expect(result.funded).toBe(true);
  });

  test("keeps scaffolding usable when Testnet registration fails", async () => {
    const h = harness();
    const failingFetch = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const result = await runHandleInit({}, { ...h.deps, fetchImpl: failingFetch });

    expect(result.funded).toBe(false);
    expect(result.usdcTrustline).toBe(false);
    expect(h.readEnv()).toContain(`PROVIDER_ACCOUNT=${PROVIDER.publicKey}`);
    expect(h.printed.join("\n")).toContain("Testnet registration failed");
  });

  test("respects custom amount and ttl options", async () => {
    const h = harness();
    await runHandleInit({ offline: true, amountUsdc: "0.02", challengeTtlSec: 120 }, h.deps);
    expect(h.readEnv()).toContain("X402_AMOUNT_USDC=0.02");
    expect(h.readEnv()).toContain("X402_CHALLENGE_TTL_SEC=120");
  });

  test("preserves pre-existing .env entries", async () => {
    const h = harness();
    h.deps.readEnvFile = () => "UNRELATED=keep\n";
    await runHandleInit({ offline: true }, h.deps);
    expect(h.readEnv()).toContain("UNRELATED=keep");
  });
});

describe("parseInitArgs", () => {
  test("parses offline, amount, ttl, and network flags", () => {
    const { opts } = parseInitArgs([
      "--offline",
      "--amount",
      "0.02",
      "--ttl",
      "60",
      "--network",
      "public",
    ]);
    expect(opts.offline).toBe(true);
    expect(opts.amountUsdc).toBe("0.02");
    expect(opts.challengeTtlSec).toBe(60);
    expect(opts.network).toBe("public");
  });

  test("ignores malformed numeric flags and unknown networks", () => {
    const { opts } = parseInitArgs(["--ttl", "abc", "--network", "mainnet"]);
    expect(opts.challengeTtlSec).toBeUndefined();
    expect(opts.network).toBeUndefined();
  });

  test("exposes usage text mentioning every adapter", () => {
    const text = usage();
    for (const framework of ["Hono", "Express", "Fastify", "Next.js"]) {
      expect(text).toContain(framework);
    }
  });
});
