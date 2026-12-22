# Antigravity & AI Agent Instructions — SetupMint

Welcome, AI Agent.

Before inspecting or writing code in this repository, you **MUST** read the permanent context document:
👉 [**`docs/AI_CONTEXT.md`**](docs/AI_CONTEXT.md)

It contains:
- Complete product identity, tech stack, and directory mappings.
- **All 24 application REST route groups**, 30 MongoDB database models (including compressed `MarketCandleDay` OHLC Vault), 8 background workers (including `ShadowAndDecaySchedulerWorker`), and endpoints.
- Single source-of-truth account-driven architecture (`TradingAccount.profile`, `resolveAccountContext`, unified `AccountContext`).
- Exact financial calculation specifications in `@tradevault/financial-engine` with 30-digit Decimal.js precision and zero cross-currency aggregation.
- Full-stack AI Trading Suite (Gemini / Local LLM Gateway), Voice Vault & Daily EOD Closing Voice Brief, Live Watcher & Telegram/MT5/FYERS execution, Prop Firm Guard, and CarPlay Siri Voice Briefings.
- Strict rules of engagement regarding financial accuracy, tenant isolation, local-first privacy, and testing requirements.

> [!CAUTION]
> **PERMANENT INVIOLABLE RULE — NEVER DELETE REAL USER ACCOUNTS OR DATA:**
> The primary database contains real live accounts and data (including `komal@gmail.com`, 3 real accounts: FYERS, The5ers, Elefin, plus real trade history and journals).
> 1. **ZERO GLOBAL WIPES:** NEVER call `User.deleteMany({})`, `TradingAccount.deleteMany({})`, or blanket collection drops anywhere in tests, seeders, or scripts.
> 2. **STRICT TEST ISOLATION:** All integration tests MUST isolate and delete ONLY their own ephemeral test users (e.g. matching `@test.local`, `@setupmint.internal`, or specific generated ObjectIds).
> 3. **DEMO-ONLY RESETS:** Scripts like `npm run seed:reset` only target `trader@tradevault.local`. Real user data must NEVER be touched, overwritten, or cleared.

> [!IMPORTANT]
> **PERMANENT MANDATORY RULE — WRITE & RUN TEST CASES FOR EVERY CHANGE:**
> Every feature addition, bug fix, financial calculation, REST endpoint, background worker change, or schema update **MUST** include automated test cases before the task can be considered complete:
> 1. **Financial Engine (`packages/financial-engine/test/`):** Any new or modified math, risk, sizing, trailing, adaptive SL, or simulation logic MUST have pure unit tests covering normal paths, edge cases, and Decimal.js precision.
> 2. **Backend API & Services (`apps/api/test/`):** Any new or modified route, service, persistence field, 3-tier setting override, or worker flow MUST have integration tests using ephemeral isolated `@test.local` users (with full `afterAll` cleanup and zero global wipes).
> 3. **Regression Tests for Bugs:** Every bug fix MUST include a regression test that reproduces the failure before the fix and verifies it passes after.
> 4. **Verify Before Reporting:** Run `npm run typecheck`, `npm run build`, `npm run test:engine`, and the relevant/full `apps/api` test suites, and report actual verified results honestly.

> [!IMPORTANT]
> **PERMANENT DIRECTIVE — ALWAYS PUSH TO AWS AFTER CHANGES:**
> After completing and verifying any code changes, fixes, or features (clean typecheck, tests passing, production build verified), **ALWAYS** commit and push the code to `origin main` (`git push origin main`).
> This triggers the automated CI/CD pipeline (`.github/workflows/deploy-aws.yml`) which packages the distribution bundle and auto-deploys to the AWS production instance with zero downtime.

### Quick Reference Commands:
- `npm run dev` — Start Fastify backend (4000) and Vite frontend (5173).
- `npm run test` — Run all unit and integration tests (544+ financial engine tests across 47 suites + 75+ API integration test suites).
- `npm run test:engine` — Run all 544+ financial engine unit tests across 47 test suites.
- `npm run test:api` — Run all 75+ backend API integration test suites.
- `npm run typecheck` — Typecheck all workspaces.
- `npm run build` — Build production bundles across all workspaces.
- `npm run db:seed` — Populate realistic demo trading records.
- `npm run seed:reset` — Safely reset demo data without touching real user data.

For comprehensive architectural and domain documentation, refer to the [**`docs/`**](docs/README.md) directory.
