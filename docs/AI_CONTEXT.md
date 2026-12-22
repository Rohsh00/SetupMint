# SetupMint — Permanent AI & Developer Context

> **CRITICAL DIRECTIVE FOR ALL AI CODING AGENTS (Antigravity, Gemini, Claude, Cursor):**
> Read this document first before undertaking any modification, refactoring, feature addition, or debugging task on this codebase. It provides the ground truth regarding application architecture, domain rules, calculation engines, and development protocols.

---

## 1. Product Identity & Purpose

- **Product Name:** **SetupMint — Trade. Track. Improve.** (PRO)
- **Codebase / Monorepo Name:** `tradevault-monorepo` (`@tradevault/api`, `@tradevault/web`, `@tradevault/financial-engine`, `@tradevault/shared`)
- **Product Vision:** A cloud-native, privacy-respecting trading journal and quantitative performance analytics platform engineered primarily for serious Indian retail traders (Equities, F&O, MCX Commodities) and global discretionary traders.
- **Privacy Standard:** 100% private cloud storage in the trader's dedicated MongoDB Atlas cluster and Cloudflare R2 bucket. No commercial UI kit subscriptions, telemetry, or third-party behavioral trackers. Data is stored strictly in the trader's personal cloud infrastructure.

---

## 2. Target Users & Supported Workflows

- **Target Traders:** Indian Index F&O traders (NIFTY, BANKNIFTY, FINNIFTY), MCX Commodity traders (Crude Oil, Natural Gas, Gold, Copper), Price Action / Smart Money Concepts (SMC) traders, and multi-broker account operators (FYERS, Zerodha, Angel One, Upstox, ICICI Direct).
- **Core Workflows:**
  1. Express & Comprehensive Manual Trade Logging (Simple Mode & Advanced FIFO Multi-Fill Mode) with Automated Post-Close Multi-Timeframe Charts (`4h`/`1h`/`15m`/`5m`/`1m`) and Post-Exit MFE/MAE Reconciliation.
  2. Pre-Trade Risk Calculator, **3-Layer Pre-Trade Execution Checklist & Go/No-Go Gate** (Auto-Verified System Guards + Personal Global Rules + Strategy/Variant Playbook Rules across Web, Risk Calculator, Trade Entry Modal, `Cmd+K`, and Telegram `/checklist` 1-tap order gate), & Prop Firm Challenge Rule Guard with one-click parameter transfer into the trade form.
  3. Visual Monthly Journal Calendar with scoped green/red P&L heatmaps, rich Markdown reflection editor (with clipboard screenshot paste), and Weekly Review focus-rule synthesis.
  4. **Voice Vault & Daily EOD Closing Voice Brief (`/voice-notes`):** Centralized trade voice reflections and End-of-Day Closing Voice Briefs (`EOD_BRIEF`) captured via Browser Web Mic or Telegram (`/eod` + scheduled EOD prompt), with trade-aware AI transcription and `DailyJournal` auto-fill.
  5. **Full-Stack AI Trading Suite & Local LLM Gateway:** Conversational "Ask SetupMint" Copilot (Web + Telegram `/ask`), multimodal per-trade chart/thesis analyzer, Daily AI Briefing & Coach Debrief, Weekly Review AI autofill, Quantitative Desk Advisor, Edge Mining, Statement OCR, and real-time AI quota monitoring (supporting Gemini, local Ollama, and local OpenAI-compatible APIs).
  6. Psychology & Discipline Tracking (quantifying monetary losses from revenge trading, overtrading, moving stop losses, position sizing violations, and behavioral anti-tilt lockouts).
  7. Quantitative Strategy Playbooks & Setup Variants measuring empirical win rates, profit factors, and Bayesian edge.
  8. Real-Time Risk Surveillance, MT5/Elefin & FYERS Execution, Armed Price Alerts, Gold Macro News Defense, Two-Way Telegram Bot, and Apple CarPlay Siri Voice Briefings.
  9. Data Portability & Disaster Recovery: CSV/JSON export, interactive broker tradebook/ledger CSV import with batch undo, and AES-256-GCM encrypted nightly off-site backups.

---

## 3. Confirmed Technology Stack

- **Monorepo:** npm workspaces (`apps/*`, `packages/*`), Node.js LTS (`>=20.0.0`), npm (`>=10.0.0`).
- **Backend API (`apps/api`):** Fastify v5, TypeScript 5.7, Mongoose ODM v8, `@fastify/cookie`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/multipart`, Pino structured logger.
- **Frontend SPA (`apps/web`):** React 19, TypeScript, Vite 6, Material UI (MUI v9), Emotion, Tailwind CSS v3, TanStack React Query v5, React Hook Form v7, Zod v3, Recharts v2.
- **Financial Calculation Engine (`packages/financial-engine`):** Pure mathematical library using **`decimal.js`** with **30-digit precision** (`ROUND_HALF_UP`). Zero floating-point round-off errors.
- **Shared Package (`packages/shared`):** Shared TypeScript types, Zod schemas, market constants, instrument presets.
- **Persistence:** MongoDB Atlas dedicated cloud cluster (`mongodb+srv://`). Strictly cloud-only with zero local/in-memory fallbacks.
- **Private Attachment Storage:** Cloudflare R2 private bucket via S3 API (`@aws-sdk/client-s3`), streamed through authenticated endpoints.
- **Testing:** Vitest v3 with isolated in-memory test storage and database mocks.

---

## 4. Key Directory & Source Locations

```text
Trading Vault/
├── apps/
│   ├── api/src/
│   │   ├── config.ts              # Env config & fail-fast production secret/bucket validation
│   │   ├── server.ts              # Fastify app factory (buildApp) & 7 background workers
│   │   ├── db/connection.ts       # Cloud-only MongoDB Atlas connection manager
│   │   ├── db/models/             # 27 Mongoose models (User, Trade, TradingAccount, Attachment, DailyJournal, WeeklyReview, AiUsageDaily, Mt5Command, PriceAlert, etc.)
│   │   ├── routes/                # 21 REST API route groups (/auth, /trades, /voice-notes, /ai, /carplay, /price-alerts, /holidays, /review, etc.)
│   │   ├── services/              # 46+ services (AI suite, voice-note, telegram-alert, live-watcher, fyers, mt5-command, carplay, gold-news-alert, excursion-reconciliation, adapters/, market-data/)
│   │   ├── seed/                  # SetupMint Seed Engine (8 profiles, PRNG, validator)
│   │   └── scripts/               # seed.ts, reset-demo.ts, validate-seed.ts, backfill-voice-notes.ts, sync/heal scripts
│   └── web/src/
│       ├── App.tsx                # React Router routing tree (16 routed pages)
│       ├── context/               # AuthContext, ThemeContext, ToastContext, AccountScopeContext, DateRangeContext, TradeDrillContext
│       ├── lib/api.ts             # Fetch API client with ApiError handling & cross-origin attachment URL resolution
│       ├── components/brand/      # SetupMintLogo.tsx, StratumLogo.tsx
│       ├── components/layout/     # AppLayout.tsx (sidebar, mobile bottom nav, global account scope & Ask SetupMint copilot)
│       ├── components/trades/     # TradeFormModal.tsx, TradeAdvancedFills.tsx, voice/ (VoiceAudioPlayer, VoiceRecorderButton)
│       │   └── live/              # LiveOpenTradeWatcher.tsx, LiveScalingLadder.tsx, LiveGivebackMeter.tsx, ExecuteLadderStepDialog.tsx, PanicKillSwitchDialog.tsx
│       └── pages/                 # 16 routed pages + 7 modular Settings tabs (apps/web/src/pages/settings/)
├── packages/
│   ├── financial-engine/src/      # 44+ modules (pnl, fifo, risk, metrics, currency, charges, session, templates, excursion, live-watcher, prop-firm, prop-guard, slippage, weekly-review, drawdown, monte-carlo, etc.)
│   └── shared/src/                # types.ts, schemas.ts, constants.ts, date-range.ts, help-content.ts
├── scripts/                       # backup.js, backup-scheduled.js, backup-verify.js, backup-restore-test.js, restore.js, reconcile.js, generate-glossary.ts
└── docs/                          # Comprehensive markdown documentation library (including GLOSSARY.md)
```

---

## 5. Primary Application Routes

- `/login`, `/register`, `/terms`, & `/privacy` — Authentication, starter account onboarding, 2-step OTP password reset & public Terms/Privacy/Risk Disclaimer pages
- `/` — Performance Overview & Equity Curve (`DashboardPage`)
- `/trades` — Master Trade Ledger with filtering & bulk actions (`TradesPage`)
- `/trades/:id` — In-Depth Trade Review & Chart Gallery (`TradeDetailPage`)
- `/journal` — Monthly P&L Calendar Heatmap & Daily Reflection (`JournalCalendarPage`)
- `/voice-notes` — Centralized Voice Vault Hub (`/api/v1/voice-notes`, audio playback reel, AI transcripts, trade linking, web mic recording & `🌙 EOD_BRIEF` End-of-Day Closing Briefs with `/eod` Telegram prompt & Daily Journal auto-fill) (`VoiceNotesPage`)
- `/review/weekly` — Synthesized Weekly Review, Focus Rule Adherence, AI 1-Click Autofill & Weekly Voice Reel (`WeeklyReviewPage`)
- `/challenge` — **Customizable Multi-Account Discipline Challenge & Analytics** (single-account or multi-account selection across FYERS/Elefin/The5ers, dynamic custom rules & prep checklists with 10 parametric auto-evaluators + manual self-audit rules, trade pinning/exclusion, Actual vs. 100%-Disciplined R curve, per-account breakdown, rule leak attribution, fatigue trend, emotion/symbol/strategy/session analytics, & cycle progression) (`DisciplineChallengePage`)
- `/analytics` — Psychology, Session Analytics, Execution Quality MAE/MFE, Pyramiding, Sizing, Killzones, News Impact, What-If Simulation & AI Quantitative Advisor (`AnalyticsPage`)
- `/rule-simulator` — **Auto-Execution Rule Simulator Lab** (`RuleSimulatorPage`): Exhaustive 1:1→1:15 Auto-Edge Scanner (200+ scenarios across 8 strategy families, 70/30 walk-forward, Consistency Score, Multi-Period Freshness & Regime Map, Best-By-Symbol / Direction / Session / Market Phase matrices, Side-by-Side Scenario Comparator), Custom Rule Simulator with interactive OHLC Trade Replay Charts, **Live Shadow-Test Forward Mode** (Hands-Off Post-Exit Replay vs. Manual-Assist toggle, instrument-grouped collapsible cards, Pick Existing Closed Trade + Custom Paper Trade, Drill-Down Proof, 1-Click Promote to Live), **Automatic Edge-Decay Health Monitor**, and **SL Distance Optimizer (`0.75×`→`2.0×`) · Daily Tilt-Lock Sizing · Combined Multi-Symbol Live Portfolio Lab**
- `/strategies` — Strategy Playbooks, Setup Templates & Statistical Scores (`StrategyPlaybookPage`)
- `/strategies/:id/analytics` — Strategy Setup Variant Analytics & Performance Buckets (`StrategyVariantAnalyticsPage`)
- `/risk-calculator` — Position Sizing with Prop Rule Capping & Form Transfer (`RiskCalculatorPage`)
- `/accounts` — Multi-Broker Accounts, Prop Challenge Cards & Cash Flows (`AccountsPage`)
- `/instruments` — User-Owned Market Specifications & Traded Summaries (`InstrumentsPage`)
- `/reports` — CSV/JSON Export, Interactive Broker Tradebook/Ledger Import & Statement OCR (`ReportsPage`)
- `/settings` — 7 Modular Tabs: Profile/System & AI Quota Monitor, Risk Guardrails, Execution & Step-Trailing Ratchet, Market Structure & Auto-Charts, Broker Connections (FYERS/MT5/Angel One), Telegram/CarPlay/EOD Voice Prompt (`SettingsPage`)

---

## 6. Database Entities & Consistency Invariants

### Entities (30 Mongoose Models):
- `User` (with `role: 'USER' | 'ADMIN'`, `aiSettings`, `riskSettings`, `liveWatcherSettings` including `shadowTests`, `symbolProfiles`, `edgeDecayAlertsEnabled`, `telegramAlertEvents`, `patternDetectionSettings`), `Session` (SHA-256 tokenHash, sliding idle + absolute TTL), `PasswordResetToken` (keyed HMAC-SHA256 OTP hash, 10m TTL, 5-attempt lockout), `TradingAccount` (`Decimal128`, `profile`, `autoExecutionProfile` with per-symbol overrides, `propFirm`, per-account `mt5WebhookSecretHash`), `AccountTransaction`, `Trade` (with `setup` variant metadata, `risk.initialStopLoss` entry anchor, `risk.currentStopLoss`, `risk.plannedRiskAmount`, `review`, `calculated.excursion`, `calculated.liveMfeSummary`, `aiAnalysis`, and `auditLog`), `DisciplineChallenge`, `Instrument`, `CommodityMaster`, `HolidayCalendar`, `Strategy` (with `variants` array), `TradeTemplate`, `DailyJournal` (scoped by `{ userId, date, scopeKey }` + `aiDebrief`), `WeeklyReview`, `Attachment` (chart snapshots `AUTO_CHART` + voice recordings `VOICE_NOTE` with `voiceMeta` supporting `PRE_TRADE`, `IN_TRADE`, `POST_TRADE`, `EOD_BRIEF`), `BrokerIntegration`, `BrokerImportMapping`, `BrokerFundsSnapshot`, `TradeCandleSnapshot`, `MarketCandleDay` (shared gzip-compressed `GZIP_TUPLE_V1` daily 1m/5m OHLC vault deduplicated across trades), `MarketDataIntegration` (Angel One SmartAPI fallback), `AngelOneInstrument`, `Mt5Command`, `PriceAlert`, `AlertState`, `AlertEvent`, `TelegramUpdateAudit`, `TelegramCallbackLock`, `AiUsageDaily`, `AuditLog`.

### Server Background Workers (Started in `apps/api/src/server.ts`):
- `LiveExecutionWorker` — Live open trade monitoring, 3-tier (`Global → Account → Symbol`) auto-execution, stop-threat/giveback evaluation (strictly honoring `telegramAlertEvents` toggles), armed price alert triggers, dynamic step-trailing ratchet, and R-milestone alerts.
- `BrokerAutoSyncWorker` — Periodic broker synchronization for connected accounts.
- `TelegramPollingService` — Long-polling receiver fallback for Telegram bot commands when webhook mode is inactive.
- `TelegramCockpitTickerWorker` — Live refresh loop for pinned Telegram `/cockpit` cards.
- `GoldNewsAlertWorker` — 24/7 XAUUSD macro catalyst calendar scanner & multi-stage reminder dispatcher.
- `AiSchedulerWorker` — Scheduled daily morning briefings, EOD debriefs, and **Daily EOD Closing Voice Brief** reminders.
- `ExcursionReconciliationWorker` — Asynchronous post-exit MFE/MAE & R-left-on-table reconciliation worker (with 30-minute per-trade retry cooldown and 15-minute backoff on upstream `429` rate limits).
- `ShadowAndDecaySchedulerWorker` — Automated 6-hour background daemon sending one-time Telegram **Shadow-Test Graduation Alerts** (Day 7 or 5+ live trades beating manual) and **Weekly Edge-Decay Audits** on armed rules.

### Invariants:
1. **Tenant Isolation:** Every document includes `userId: ObjectId`. All queries must filter by `{ userId: req.user.id }`.
2. **Authoritative Account Balance Invariant:**
   $$\text{Current Balance} = \text{Initial Balance} + \sum \text{Closed Trades Net P&L} + \sum \text{Deposits} - \sum \text{Withdrawals} + \sum \text{Adjustments}$$
   *Never modify account balances via client-side calculations. Always trigger `AccountService.recalculateAccountBalances(accountId, userId)`.*
3. **Parent Strategy & Child Variant Integrity:**
   - Strategies support arbitrary, full custom child setup variants (`variants: IStrategyVariant[]`).
   - Setup matching attributes (`expected`) are 100% optional and custom — zero static restrictions or locked concepts.
   - Child variants referenced by historical trades can only be archived (`isActive: false`), never deleted. Deletion attempts return `409 Conflict` (`VARIANT_IN_USE`).
   - Setup variant classification modifications are recorded in the trade's `auditLog` with action `CLASSIFIED`.
   - Starter/predefined parent strategies and variants are populated into the database via demo seed.
4. **Instrument Ownership & One-Underlying Invariant:**
   - The instruments collection contains **only** instruments the user has traded or custom created (`source: 'AUTO' | 'CUSTOM'`).
   - One instrument per underlying: option strikes, expiries, and call/put flags belong to `Trade` (`underlying`, `optionType`, `strikePrice`, `expiryDate`), pointing to a single root `Instrument` (`NIFTY`, `BANKNIFTY`, `CRUDEOIL`).
   - Editing an instrument can cascade to trades (`applyToTrades: true`), recalculating trade metrics and reconciling account balances in a single transaction.
   - Deleting an instrument referenced by trades returns `409 Conflict`.
5. **Soft-Delete Archival:** Deleting an account with existing trades sets `status = 'ARCHIVED'` to protect historical trade records.
6. **Physical Storage Cleanup:** Deleting a trade or attachment physically removes the object from Cloudflare R2 via `storage.delete()`.
8. **Account-Driven Core Invariant:**
   - The selected account (or scope) is the single source of truth across the entire platform.
   - Currency, symbol precision, fee model, timezone (IANA), trading sessions, instrument specs, position model (netting FIFO vs hedging), broker adapter, and execution capabilities are **all** derived dynamically from the active account profile (`TradingAccount.profile`), never from user settings, global defaults, or constants.
   - Outside of registries and broker adapters, zero hardcoded `₹`, `$`, `INR`, `USD`, `NSE`, or `FYERS` defaults exist anywhere in logic or UI.
9. **Zero Cross-Currency Aggregation Invariant:**
   - Money values are represented end-to-end as `{ amount: Decimal, currency: ISO-4217 }`.
   - Never sum or compare money across different currencies. Multi-currency scopes strictly return and render `byCurrency` breakdowns.
   - Unitless values (R-multiple, Win %, Profit Factor) may combine across currencies. Cross-currency totals are allowed only through an explicit user-managed exchange rate store.
10. **Prop Firm Challenge Rule Guard Invariant:**
    - For prop challenge accounts (`accountType: 'PROP_FIRM'`), the automated execution pipeline enforces pre-trade rule verification (daily loss limit buffer, maximum loss limit buffer, lot size caps, mandatory stop loss requirement, weekend hold rules, and news window restrictions).
    - Automation never breaches a prop challenge rule; manual user overrides require explicit audited confirmation.
11. **Account-Driven UI Capability Invariant:**
    - The entire SetupMint UI is strictly capability-driven and account-bound. Every button, tab, card, menu item, form field, banner, shortcut, command-palette action, and Settings section renders **only** if the active account or scope supports it.
    - Derived via `resolveAccountUiCapabilities(scope, accounts)` in `@tradevault/financial-engine`:
      - **Zero Speculative / "Just in Case" UI:** If a feature is unsupported for the active scope, it is hidden (`null` in DOM), never disabled, greyed out, or shown as an "upgrade/connect" teaser. (Exception: Contextual "Connect FYERS" CTA shown strictly for FYERS accounts).
      - **Broker Live Actions:** Live order exits, stop adjustments, scaling ladders, giveback triggers, panic kill switches, FYERS trade/funds sync, and FYERS daily session chips render ONLY when `executionAdapterKey === 'FYERS'`.
      - **Market & Prop Isolation:** Forex and Prop accounts hide Indian statutory charge breakdowns, NSE templates, and MCX lots, rendering commission/swap fees, 24/5 forex sessions, and prop challenge / rule advisory panels. Non-prop accounts hide prop panels.
      - **Position Model Gating:** Hedging accounts expose ticket-based position UI and hide FIFO matching/fills UI. Netting accounts expose FIFO fill calculations.
      - **Demo & Archived Guards:** Demo accounts hide real broker calls and execution switches. Archived accounts are strictly read-only, hiding trade creation, editing, closing, and cash flows.
      - **Defense in Depth:** Broker execution and integration endpoints (`/broker-sl`, `/broker-exit`, `/broker-ladder-step`, `sync-funds`, `broker-link`, `/integrations/fyers/*`) strictly reject requests targeting unsupported accounts with HTTP `409 Conflict` (`CAPABILITY_NOT_SUPPORTED`).

---

## 7. Financial Calculations Standard

All monetary calculations reside in `@tradevault/financial-engine`:
- **Linear Gross P&L:**
  - $\text{Long Gross} = (P_{\text{exit}} - P_{\text{entry}}) \times Q \times M$
  - $\text{Short Gross} = (P_{\text{entry}} - P_{\text{exit}}) \times Q \times M$
- **Net P&L:** $\text{Gross P&L} - \text{Total Costs} + \text{Adjustments}$
- **FIFO Matching Queue:** Exit fills match earliest open entry lots chronologically. Excess exits throw an error.
- **Indian Statutory Charges:** Modeled in `IndianChargesCalculator` (`@tradevault/financial-engine`) (flat ₹20 leg brokerage, STT/CTT rates, SEBI turnover fees, stamp duty, 18% GST).
- **Position Sizing:** Raw quantity is **floored** to the nearest integer multiple of `lotSize`. Never round up.
- **Profit Factor Zero-Loss Edge Case:** Returns `999.99` if losses are zero and gains are positive.
- **Currency Conversion:** Requires explicit rate; never assumes a silent 1:1 fallback.
- **Variant Performance Analytics:** Calculates exact bucket metrics, win rates, expectancy, profit factor states (`NORMAL`, `NO_LOSSES`, `NO_TRADES`), sample size warnings, and mathematical invariant reconciliation across all parent and child variants.
- **Multi-Panel Performance Curves:** Synchronized Recharts dual-panel engine calculating 30-digit Decimal high-water mark, underwater drawdown series, maximum drawdown, and recovery duration (in calendar days and trades) in `drawdown.ts`; cumulative R-multiples ($R_i = \text{realizedRMultiple}$) with sample coverage tracking in `cumulative-r.ts`; deterministic Mulberry32 Monte Carlo forward expectancy cones (P5, P25, P50, P75, P95) gated on edge verdicts in `monte-carlo.ts`; and event markers for daily loss limit breaches and high-tilt days in `events.ts`.
- **Universal Trade Drill-Down & Reconciliation:** Resolves single trades, trade ID sets, or dynamic analytical filters via `POST /api/v1/trades/drilldown` with strict tenant isolation, 200-trade page limits, and Decimal.js aggregate reconciliation in `reconciliation.ts`.
- **Multi-Target Scaling Ladder Engine:** 3-tier scaling ladder in `live-watcher.ts` calculating Target 1 (+1.0R, 50% partial exit, breakeven stop loss lock), Target 2 (+2.0R, 33% partial exit, trail stop to +1.0R), and Target 3 Runner (+3.0R or planned target, 100% exit, trail stop behind swing) with real-time distance and progress percentages.
- **Dynamic Step-Trailing Ratchet & Giveback Auto-Exit:** Pure 30-digit Decimal.js evaluators (`calculateDynamicTrailingStop`, `evaluateGivebackAutoExit` in `live-watcher.ts`) supporting Step-R ratchets, high-water mark trailing, and automatic runner exits upon `CRITICAL_REVERSAL` profit giveback.
- **Live Trading Safety & Tactical Cockpit:** 1-click Emergency Panic Kill Switch (`PanicKillSwitchDialog`), daily floating loss circuit breaker with real-time risk alerts, real-time tactical price gauge (`LivePriceGauge`), intraday MIS square-off countdown (targeting 15:15 IST), and HTML5 desktop web notifications (`notificationService`).
- **Live Profit Giveback Meter & Threat Radar:** Evaluates real-time profit retention and giveback from peak MFE in `live-watcher.ts`, detecting threat states (`SAFE`, `WATCH`, `LEAKING`, `CRITICAL_REVERSAL`) to prevent round-trip surrendered profits.
- **MFE Reach Funnel & Round-Trip Loss Quantifier:** Excursion analytics funnel in `excursion-analytics.ts` evaluating progression across 0.5R, 1.0R, 1.5R, 2.0R, 2.5R, 3.0R milestones, win conversion percentages, and quantifying round-trip loss rates and surrendered R/₹ for trades reaching $\ge +1.0R$ that closed at a loss.
- **Initial Stop Loss Entry Anchoring:** When trailing a stop loss (`POST /trades/:id/broker-sl` or ladder step), `risk.currentStopLoss` updates, but `risk.initialStopLoss` remains anchored at entry to preserve the true 1R risk budget denominator ($|P_{\text{entry}} - P_{\text{initialStopLoss}}| \times Q \times M$) across all realized and unrealized R calculations.
- **Auto-Execution Rule Simulator, Shared OHLC Vault & Quant Risk Lab (`auto-execution-engine.ts`, `auto-execution-optimizer.ts`):**
  - **Shared Compressed OHLC Vault (`MarketCandleDay`):** Dual-read vault (`OhlcVaultService`) compressing daily 1m/5m OHLC bars (`GZIP_TUPLE_V1`) once per symbol/day and slicing exact trade windows in memory.
  - **5 Forensic Mathematical Integrity Guards:** Entry-Bar Basis Calibration (clamping broker-vs-feed basis offset, rejecting snapshots >2.5% off without corrupt MFE fallback), Conservative Bar-0 Guard, Protective SL Validation, Derived 1R Risk Fallback (`initialRiskAmount → plannedRiskAmount → estimatedRiskAmount → |entry − SL| × Q × M`), and Conservative Intrabar Stop-Before-Target Ordering.
  - **True Hands-Off Post-Exit Replay:** Continues replaying past early manual exits for **all** rule families (Auto-BE, Partials, Step/Points Trail, Giveback Shield, Stagnation Stop, Fixed Targets, and Initial `-1R` SL).
  - **Market Regime Classifier & SL/Sizing Risk Lab:** Classifies every trade's OHLC structure (`BULLISH_TREND`, `BEARISH_TREND`, `CONSOLIDATION`, `VOLATILE_BREAKOUT`), computes constant-dollar-risk SL sensitivity (`0.75×`→`2.0×`), simulates Daily Tilt Locks (`-2R`/`-3R`) & `0.5×` Loss-Streak step-downs (`runQuantRiskLab`), and replays combined 3-tier armed live portfolio rules (`simulateLivePortfolioForUser`).

---

## 8. Demo Mode & Seed Engine

- **Demo Identity:** Demo user is `trader@tradevault.local` (Password: `TradeVault@123`). Active developer/user login is `komal@gmail.com`.
- **8 Profiles:** `beginner`, `active-trader` (default), `options-specialist`, `commodity-trader`, `multi-broker`, `psychology`, `analytics`, `edge-cases`.
- **4 Core Institutional Strategies:** Seeded via `seed-komal-strategies.ts` populating complete rulebooks for Intraday Index Trend Following, Opening Range Breakout (ORB), Mean Reversion Fade, and Expiry Scalping.
- **Determinism:** Seeded via Mulberry32 PRNG. Supplying the same `--seed=<n>` produces identical data.
- **On-Demand Instruments:** Instruments are created on-the-fly via `InstrumentService.ensureForTrade` only for traded underlyings (0 unused instruments).
- **Safe Reset:** `npm run seed:reset` wipes only records matching `trader@tradevault.local`. Real registered users are never touched.

---

## 9. Local Development & Operational Commands

```bash
# Start dev servers (Fastify on 4000, Vite on 5173)
npm run dev

# Run all test suites across the monorepo
npm run test

# Run financial engine unit tests (543+ verified unit tests across 47 test suites)
npm run test:engine

# Run backend API integration and regression tests (66 test suites)
npm run test:api

# Backfill and normalize instruments for existing trades
npm run instruments:backfill

# Backfill account profiles (idempotent, --yes to apply)
npm run accounts:backfill

# Backfill voice note attachments (idempotent)
npx tsx apps/api/src/scripts/backfill-voice-notes.ts

# Typecheck all packages
npm run typecheck

# Build production bundles for all packages
npm run build

# Seed default active-trader demo data
npm run db:seed

# Seed 4 core institutional strategies
npx tsx apps/api/src/scripts/seed-komal-strategies.ts

# Safely reset demo data
npm run seed:reset

# Validate seed data integrity
npm run seed:validate

# Backup local database and chart screenshots
npm run db:backup

# Restore local database and chart screenshots
npm run db:restore

# Reconcile all account balances
npm run db:reconcile
```

---

## 10. Permanent Rules of Engagement for AI Agents

1. **Inspect Existing Code First:** Always read relevant source files using `view_file` or `grep_search` before modifying code. Never guess function signatures, schemas, or routes.
2. **Reuse Established Patterns:**
   - Use `request<T>()` from [`apps/web/src/lib/api.ts`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/lib/api.ts) for frontend API calls.
   - Use `@tradevault/financial-engine` for all financial math; never implement ad-hoc floating-point calculations in components.
   - Use shared Zod schemas from `@tradevault/shared` for validation.
3. **Preserve Financial Integrity:**
   - Always invoke `AccountService.recalculateAccountBalances()` after any trade creation, update, deletion, or CSV import.
   - Never use IEEE-754 floating point arithmetic for monetary balances; use `decimal.js` or `Decimal128`.
4. **Preserve Cloud-Only Architecture & Privacy:**
   - Chart screenshots are stored exclusively in Cloudflare R2 via `@tradevault/api` storage provider and streamed through authenticated endpoints. Never reintroduce local disk storage or fallbacks.
   - Database persistence runs exclusively against MongoDB Atlas. Fail-fast on startup with clear diagnostic errors if credentials or network are unreachable. Never reintroduce embedded or in-memory MongoDB fallbacks in production.
   - Do not add telemetry or external analytics beacons.
5. **Protect Secrets & Broker Credentials:**
   - Never commit API keys, FYERS app secrets, or session secrets.
   - Never place real broker orders in tests or seed scripts.
   - Live broker execution routes (`/broker-sl`, `/broker-exit`, `/broker-ladder-step`) require explicit `executeBroker: true` flag and enforce IPv4 DNS resolution and alphanumeric order tags.
6. **Maintain Documentation Consistency:**
   - Whenever you add a new route, database model, or calculation parameter, update the relevant file in `docs/` and summarize the change.
7. **MANDATORY TEST CASE WRITING & VERIFICATION (NON-NEGOTIABLE):**
   - **Always Write Tests:** Every new feature, bug fix, financial calculation, REST endpoint, background worker behavior, or persistence change **MUST** ship with dedicated automated test cases:
     - **Financial Engine (`packages/financial-engine/test/*.test.ts`):** Pure unit tests covering happy paths, boundary/edge cases, fallback chains, and 30-digit Decimal.js precision.
     - **Backend API & Services (`apps/api/test/*.test.ts`):** Fastify `app.inject()` + service integration tests covering auth/tenant isolation, schema validation, 3-tier settings resolution, and worker side effects (strictly using ephemeral `@test.local` users with `afterAll` cleanup).
     - **Bug Fixes:** Must include a regression test proving the bug is fixed and cannot recur.
   - **Verify Before Reporting Completion:** Run `npm run typecheck`, `npm run build`, `npm run test:engine`, and the relevant (or full) `apps/api` test suites after every meaningful code edit.
   - Report actual verified test counts and output honestly. Never state a task is complete without writing tests and running verification.
8. **CRITICAL DATA SAFETY INVARIANT — NEVER DELETE REAL USER ACCOUNTS OR DATA:**
   - The primary database on MongoDB Atlas contains real user trading data (including `komal@gmail.com` with real trade histories, journals, attachments, and accounts: FYERS, The5ers, Elefin).
   - **ZERO BLANKET DELETES:** Never execute `User.deleteMany({})`, `TradingAccount.deleteMany({})`, `Trade.deleteMany({})`, or blanket collection drops anywhere in tests, seeders, or scripts.
   - **STRICT TEST ISOLATION:** All integration tests must isolate and delete ONLY their own ephemeral test users (using `@test.local`, `@setupmint.internal`, or specific generated test IDs).
   - **DEMO RESETS ONLY:** Demo resets (`npm run seed:reset`) must strictly isolate and delete ONLY `trader@tradevault.local`. Real user data must never be touched or cleared.

---

## 11. Links to Detailed Documentation

- [**PRODUCT_OVERVIEW.md**](PRODUCT_OVERVIEW.md) — Product vision, problems solved, target traders.
- [**PRODUCT_FEATURES.md**](PRODUCT_FEATURES.md) — Exhaustive module inventory with inputs, outputs, and statuses.
- [**APPLICATION_ARCHITECTURE.md**](APPLICATION_ARCHITECTURE.md) — Monorepo design, Fastify plugins, and MongoDB fallback hierarchy.
- [**PROJECT_STRUCTURE.md**](PROJECT_STRUCTURE.md) — Complete annotated directory tree.
- [**ROUTES_AND_PAGES.md**](ROUTES_AND_PAGES.md) — Specifications for all 16 application routes.
- [**USER_FLOWS.md**](USER_FLOWS.md) — Step-by-step user workflows and Mermaid diagrams.
- [**DATABASE_SCHEMA.md**](DATABASE_SCHEMA.md) — MongoDB schemas, field definitions, and indexes.
- [**DATA_RELATIONSHIPS.md**](DATA_RELATIONSHIPS.md) — Entity-relationship diagrams and referential integrity rules.
- [**API_REFERENCE.md**](API_REFERENCE.md) — REST API v1 endpoints reference.
- [**BUSINESS_LOGIC.md**](BUSINESS_LOGIC.md) — Trade lifecycles, mistake flags, and reconciliation rules.
- [**TRADING_CALCULATIONS.md**](TRADING_CALCULATIONS.md) — Exact mathematical formulas and Decimal.js implementations.
- [**BROKER_INTEGRATIONS.md**](BROKER_INTEGRATIONS.md) — FYERS API v3 adapter architecture and reconciliation.
- [**SEED_DATA_AND_DEMO_MODE.md**](SEED_DATA_AND_DEMO_MODE.md) — 8 seed profiles, PRNG, and validation engine.
- [**AUTHENTICATION_AND_SECURITY.md**](AUTHENTICATION_AND_SECURITY.md) — Cookie sessions, bcrypt, and magic bytes upload protection.
- [**FILE_STORAGE_AND_ATTACHMENTS.md**](FILE_STORAGE_AND_ATTACHMENTS.md) — Private disk storage and streaming.
- [**UI_COMPONENTS_AND_DESIGN_SYSTEM.md**](UI_COMPONENTS_AND_DESIGN_SYSTEM.md) — MUI v9 and Tailwind design system.
- [**CONFIGURATION_AND_ENVIRONMENT.md**](CONFIGURATION_AND_ENVIRONMENT.md) — Safe environment variable references.
- [**LOCAL_SETUP_AND_DEVELOPMENT.md**](LOCAL_SETUP_AND_DEVELOPMENT.md) — Developer setup instructions.
- [**TESTING_AND_QUALITY_ASSURANCE.md**](TESTING_AND_QUALITY_ASSURANCE.md) — Vitest test suites and assertion coverage.
- [**DEPLOYMENT_AND_OPERATIONS.md**](DEPLOYMENT_AND_OPERATIONS.md) — Production builds and backup procedures.
- [**KNOWN_LIMITATIONS_AND_TECHNICAL_DEBT.md**](KNOWN_LIMITATIONS_AND_TECHNICAL_DEBT.md) — Known boundaries and technical debt.
