#!/usr/bin/env bun
// packages/handle/bin/handle.ts — `npx handle init`

import { runHandleCli } from "../src/cli";

const exitCode = await runHandleCli(Bun.argv.slice(2));
process.exit(exitCode);
