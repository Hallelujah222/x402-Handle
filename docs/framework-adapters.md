# Framework adapters for x402-Stellar

`@flovia/x402-stellar` is framework-agnostic at its core. All protocol
decisions — challenge issuance, memo binding and expiry, replay protection,
and Horizon verification — live in one handler:

```ts
import { handleX402 } from "@flovia/x402-stellar/core";

const handle = handleX402({
  destination: process.env.PROVIDER_ACCOUNT!,
  amountUsdc: "0.005",
  network: "testnet",
});

const result = await handle({
  path: "/api/rate",
  query: {},
  header: (name) => requestHeaders[name],
});

if (result.paid) {
  // result.receipt: { txHash, payer, amount, memo }
} else {
  // respond with result.status, result.headers, result.body (402 challenge)
}
```

Adapters are thin wrappers that translate framework request/response objects
into that core result. Every adapter attaches the verified payment receipt to
the request context (`x402Payment`) or passes it to the route handler.

## Install (monorepo)

```bash
bun add @flovia/x402-stellar
```

## Hono

```ts
import { Hono } from "hono";
import { x402Stellar } from "@flovia/x402-stellar/hono";

const app = new Hono();

app.use(
  "/api/*",
  x402Stellar({
    destination: process.env.PROVIDER_ACCOUNT!,
    amountUsdc: "0.005",
    network: "testnet",
    onPaymentVerified: async ({ txHash, payer }) => {
      // optional: log_payment to the Soroban contract
    },
  }),
);

app.get("/api/rate", (c) => c.json({ pair: "EUR/USD", rate: 1.0843 }));

export default app;
```

The verified receipt is available in handlers as `c.get("x402Payment")`.

## Express

```ts
import express from "express";
import { x402Express } from "@flovia/x402-stellar/express";

const app = express();

app.use(
  "/api/rate",
  x402Express({
    destination: process.env.PROVIDER_ACCOUNT!,
    amountUsdc: "0.005",
    network: "testnet",
  }),
);

app.get("/api/rate", (req, res) => {
  const receipt = (req as any).x402Payment; // { txHash, payer, amount, memo }
  res.json({ pair: "EUR/USD", rate: 1.0843 });
});

app.listen(3000);
```

## Fastify

```ts
import Fastify from "fastify";
import { x402Fastify } from "@flovia/x402-stellar/fastify";

const app = Fastify();

app.addHook(
  "preHandler",
  x402Fastify({
    destination: process.env.PROVIDER_ACCOUNT!,
    amountUsdc: "0.005",
    network: "testnet",
  }),
);

app.get("/api/rate", async (request) => {
  const receipt = (request as any).x402Payment; // { txHash, payer, amount, memo }
  return { pair: "EUR/USD", rate: 1.0843 };
});

await app.listen({ port: 3000 });
```

Scope the hook to paid routes with Fastify's route-level hooks when only some
endpoints require payment.

## Next.js (App Router)

```ts
// app/api/rate/route.ts
import { withX402 } from "@flovia/x402-stellar/next";

export const GET = withX402(
  async (_request, { receipt }) =>
    Response.json({
      pair: "EUR/USD",
      rate: 1.0843,
      paidBy: receipt?.payer,
    }),
  {
    destination: process.env.PROVIDER_ACCOUNT!,
    amountUsdc: "0.005",
    network: "testnet",
  },
);
```

## `handle init`

The `handle` CLI scaffolds a provider end to end:

```bash
npx handle init
```

It writes `.env` (`PROVIDER_ACCOUNT`, `PROVIDER_SECRET`, `HANDLE_NETWORK`,
`X402_AMOUNT_USDC`, `X402_CHALLENGE_TTL_SEC`, `HORIZON_URL`), funds and
registers the generated provider account on Testnet (Friendbot plus the USDC
trustline), and prints the middleware snippet for Hono, Express, Fastify and
Next.js. Add `--offline` to skip all live network calls, or `--network public`
to scaffold a Public-network configuration.

## Conformance suite

Every adapter runs the same offline conformance suite
(`packages/x402-stellar/tests/conformance.ts`):

- 402 challenge with a parseable `x402-stellar-1` body, memo, and expiry
- valid payment serves the protected resource and exposes the receipt
- replayed payment returns `402 { "error": "already_consumed" }`
- expired challenge memo returns `402 { "error": "challenge_expired" }`
- verification failures (`memo_mismatch`, `underpayment`, …) surface as 402
- paths outside `pathPattern` stay free
- `onPaymentVerified` receives the receipt

Adapters are exercised through structural request/response shapes, so the
suite needs no express/fastify/next dependency installation and never talks to
Horizon.
