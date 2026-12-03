# SetupMint — Project Structure & Directory Map

This document provides an annotated directory tree of the **SetupMint** repository, explaining the role of each directory and citing the exact locations of routes, components, APIs, models, calculations, scripts, and tests.

---

## 1. Top-Level Monorepo Tree

```text
Trading Vault/
├── apps/
│   ├── api/                       # Fastify v5 REST API server & database layer
│   └── web/                       # React 19 + Vite 6 + Tailwind CSS + MUI frontend
├── packages/
│   ├── financial-engine/          # Standalone 30-digit decimal financial calculation engine
│   └── shared/                    # Shared TypeScript types, Zod validation schemas, constants
├── scripts/                       # Database backup, restore, and reconciliation scripts
├── docs/                          # Comprehensive technical and product documentation
├── docker-compose.yml             # Optional Docker configuration for MongoDB
├── package.json                   # Root monorepo workspace configuration
├── package-lock.json              # Monorepo lockfile
├── .env.example                   # Baseline environment variables template
└── README.md                      # Quick start guide & setup instructions
```

---

## 2. Directory Breakdown by Layer

### A. Root Configuration & Scripts
- [`package.json`](file:///Users/komal/projects/Trading%20Vault/package.json): Monorepo workspace configuration defining npm workspaces (`apps/*`, `packages/*`), development scripts (`dev`, `build`, `test`, `db:seed`, `backup:scheduled`, `backup:verify`, `backup:restore-test`, `backup:schedule:install`, `backup:schedule:uninstall`, `db:backup`, `db:restore`, `db:reconcile`), and shared dev dependencies (`concurrently`, `typescript`).
- [`docker-compose.yml`](file:///Users/komal/projects/Trading%20Vault/docker-compose.yml): Runs local MongoDB 7.0 container bound strictly to `127.0.0.1:27017` with volume mapped to `./data/mongo-docker`.
- [`.env.example`](file:///Users/komal/projects/Trading%20Vault/.env.example): Template for local environment variables (`PORT`, `HOST`, `MONGODB_URI`, `SESSION_SECRET`, `S3_*`, `BACKUP_*`, etc.).
- [`scripts/backup-scheduled.js`](file:///Users/komal/projects/Trading%20Vault/scripts/backup-scheduled.js): Unattended nightly scheduled backup pipeline (lockfile, dump, anomaly check, AES-256-GCM encryption, off-site S3 upload, retention pruning, status mirroring).
- [`scripts/backup-verify.js`](file:///Users/komal/projects/Trading%20Vault/scripts/backup-verify.js): Offline backup archive verification tool (auth tag verification, SHA-256 hash checking, EJSON syntax validation without DB writes).
- [`scripts/backup-restore-test.js`](file:///Users/komal/projects/Trading%20Vault/scripts/backup-restore-test.js): Automated disaster recovery validation restoring off-site backups into an in-memory MongoDB replica set with account balance reconciliation.
- [`scripts/backup.js`](file:///Users/komal/projects/Trading%20Vault/scripts/backup.js): Hardened CLI backup script dumping all 19 canonical collections to BSON Extended JSON and incrementally syncing Cloudflare R2 screenshots.
- [`scripts/restore.js`](file:///Users/komal/projects/Trading%20Vault/scripts/restore.js): CLI restoration script supporting encrypted `.enc` archives and uncompressed folders with `--yes-i-am-sure` and `--target-prefix` safety checks.
- [`scripts/reconcile.js`](file:///Users/komal/projects/Trading%20Vault/scripts/reconcile.js): CLI reconciliation script recalculating realized P&L, transaction totals, and current balances across all accounts.
- `scripts/lib/`: Modular backup utilities:
  - [`scripts/lib/constants.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/constants.js): Canonical collection definitions and exclusion lists.
  - [`scripts/lib/backup-config.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/backup-config.js): Environment loader and fail-fast validation.
  - [`scripts/lib/crypto-backup.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/crypto-backup.js): AES-256-GCM authenticated encryption and scrypt key derivation.
  - [`scripts/lib/tar-gz.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/tar-gz.js): Dependency-light POSIX ustar `.tar.gz` archive streaming.
  - [`scripts/lib/retention.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/retention.js): Pure retention rotation function (30 daily, 12 monthly, min 3).
  - [`scripts/lib/anomaly.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/anomaly.js): Manifest record count drop anomaly detector.
  - [`scripts/lib/lockfile.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/lockfile.js): Process concurrency lockfile with 3-hour stale lock reclamation.
  - [`scripts/lib/r2-sync.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/r2-sync.js): Incremental Cloudflare R2 screenshot synchronizer.
  - [`scripts/lib/dump-core.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/dump-core.js): EJSON BSON serializer and SHA-256 checksum calculator.
  - [`scripts/lib/notify.js`](file:///Users/komal/projects/Trading%20Vault/scripts/lib/notify.js): Structured logger and Telegram failure notifier.
- `scripts/schedule/`: Scheduling templates and installers:
  - [`scripts/schedule/com.setupmint.backup.plist`](file:///Users/komal/projects/Trading%20Vault/scripts/schedule/com.setupmint.backup.plist): macOS `launchd` LaunchAgent configuration.
  - [`scripts/schedule/install-launchd.js`](file:///Users/komal/projects/Trading%20Vault/scripts/schedule/install-launchd.js): User LaunchAgent installer.
  - [`scripts/schedule/uninstall-launchd.js`](file:///Users/komal/projects/Trading%20Vault/scripts/schedule/uninstall-launchd.js): User LaunchAgent uninstaller.

---

### B. Shared Library (`packages/shared`)
Contains code and type definitions shared across backend and frontend:
- [`packages/shared/src/types.ts`](file:///Users/komal/projects/Trading%20Vault/packages/shared/src/types.ts): All domain TypeScript interfaces and union types (`AssetClass`, `MarketSegment`, `Direction`, `TradeStatus`, `TradeOutcome`, `ExecutionMode`, `Emotion`, `MistakeTag`, `Confluence`, `ITrade`, `ITradingAccount`, `IStrategy`, `IInstrument`, `IDailyJournal`, `IDashboardStats`, `INormalizedExecution`).
- [`packages/shared/src/schemas.ts`](file:///Users/komal/projects/Trading%20Vault/packages/shared/src/schemas.ts): Shared runtime Zod schemas for validation (`loginSchema`, `registerSchema`, `createAccountSchema`, `createTradeSchema`, `tradeFilterQuerySchema`, `dailyJournalSchema`, `riskCalculatorQuerySchema`).
- [`packages/shared/src/constants.ts`](file:///Users/komal/projects/Trading%20Vault/packages/shared/src/constants.ts): Domain constants and catalogs (`ASSET_CLASSES`, `MARKET_SEGMENTS`, `EMOTIONS`, `MISTAKE_TAGS`, `CONFLUENCES`, `TRADING_SESSIONS`, `PRESET_INSTRUMENTS`, `CHART_ATTACHMENT_CATEGORIES`, `CHART_TIMEFRAMES`).
- [`packages/shared/src/index.ts`](file:///Users/komal/projects/Trading%20Vault/packages/shared/src/index.ts): Barrel export.

---

### C. Financial Engine (`packages/financial-engine`)
Pure, deterministic mathematical calculation library:
- [`packages/financial-engine/src/pnl.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/pnl.ts): Linear P&L calculations (`calculateLinearPnL`, `calculateSimpleExecutionPnL`) for long and short positions with exact decimal arithmetic.
- [`packages/financial-engine/src/fifo.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/fifo.ts): First-In-First-Out (FIFO) matching queue for multi-fill executions and partial exits (`calculateFIFOExecution`).
- [`packages/financial-engine/src/risk.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/risk.ts): Position sizing, risk budget calculations, lot rounding, planned R:R, and realized R-multiples (`calculateRiskAndPositionSize`, `calculateRealizedRMultiple`).
- [`packages/financial-engine/src/metrics.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/metrics.ts): Aggregated quantitative metrics (`calculateDashboardMetrics`) generating win rate, profit factor, expectancy, drawdowns, streaks, and equity curves.
- [`packages/financial-engine/src/currency.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/currency.ts): Deterministic currency conversion rejecting silent 1:1 fallbacks (`convertCurrency`).
- [`packages/financial-engine/src/charges.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/charges.ts): Indian statutory regulatory charges calculator (`calculateIndianCharges`, `IndianChargesCalculator`) covering flat brokerage, exchange fees, STT/CTT, stamp duty, SEBI fees, and 18% GST with Decimal.js.
- [`packages/financial-engine/src/session.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/session.ts): Automatic trading session derivation (`deriveSessionFromTime`) from execution timestamp and exchange.
- [`packages/financial-engine/src/mistakes.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/mistakes.ts): Rule-based mistake detection (`detectMistakeSuggestions`, `checkDailyLossBreach`, `calculateDailySessionSummary`) evaluating revenge trading, overtrading, sizing violations, daily loss limits, and discipline rating scoring.
- [`packages/financial-engine/src/templates.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/templates.ts): Dynamic template resolution (`resolveTemplate`), context-aware ranking (`rankTemplates`), tick rounding (`roundToTick`), and NSE 2026 expiry date calculation (`isNiftyWeeklyExpiry`, `isNseMonthlyExpiry`, `isExpiryDay`).
- [`packages/financial-engine/src/weekly-review.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/weekly-review.ts): Pure deterministic weekly review synthesis (`buildWeeklyReview`) with reconciled metrics, mistake rankings, Empirical-Bayes shrunk expectancy setup rankings ($k=10$), objective focus rule suggestions, and focus rule evaluation (`evaluateFocusRule`).
- [`packages/financial-engine/test/`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/test/): Comprehensive Vitest test suite (**515 tests across 44 test suites**, covering P&L, FIFO, risk, charges, prop firms, alert state machine, excursion analytics, live watcher, dynamic trailing ratchet, weekly review, slippage, kill zones, pattern recognition, sizing analytics, and What-If simulation).

---

### D. Backend API Server (`apps/api`)
Fastify REST API server and database layer:
```text
apps/api/
├── src/
│   ├── config.ts                  # Configuration loader from environment variables
│   ├── server.ts                  # Fastify application factory (buildApp) and server bootstrap
│   ├── storage/                   # Cloudflare R2 object storage provider (IStorageProvider, S3Storage)
│   ├── db/
│   │   ├── connection.ts          # MongoDB Atlas connection manager with fail-fast validation
│   │   └── models/                # 27 Mongoose ODM schemas & models
│   │       ├── User.ts            # User identity, preferences, riskSettings, aiSettings, liveWatcherSettings
│   │       ├── Session.ts         # Stateful SHA-256 hashed sessions with sliding idle + absolute TTL
│   │       ├── TradingAccount.ts  # Trading accounts with Decimal128 balances, profile, and propFirm state
│   │       ├── AccountTransaction.ts # Deposits, withdrawals, and cash flow adjustments
│   │       ├── Trade.ts           # Central trade document (fills, risk, thesis, psychology, excursion, aiAnalysis, auditLog)
│   │       ├── Instrument.ts      # User-owned traded instruments with contract multipliers
│   │       ├── CommodityMaster.ts # MCX/NSE commodity specification registry and aliases
│   │       ├── HolidayCalendar.ts # Exchange holiday & special trading calendars (NSE/BSE/MCX)
│   │       ├── Strategy.ts        # Strategy playbooks with custom child setup variants
│   │       ├── DailyJournal.ts    # Scoped daily reflection reviews ({ userId, date, scopeKey }) & AI debrief
│   │       ├── Attachment.ts      # Private Cloudflare R2 chart screenshots (AUTO_CHART/uploads) & Voice Vault recordings (VOICE_NOTE + voiceMeta)
│   │       ├── BrokerIntegration.ts # FYERS/MT5 connection status and sync history
│   │       ├── BrokerImportMapping.ts # Saved per-broker CSV column mapping configurations
│   │       ├── BrokerFundsSnapshot.ts # Immutable FYERS fund-limit balance snapshots
│   │       ├── TradeCandleSnapshot.ts # Cached historical candles for excursion & chart generation
│   │       ├── MarketDataIntegration.ts # Encrypted Angel One SmartAPI fallback credentials & call budget
│   │       ├── AngelOneInstrument.ts # SmartAPI scrip master token lookup index
│   │       ├── Mt5Command.ts      # Queued MT5/Elefin execution & screenshot command ledger
│   │       ├── PriceAlert.ts      # Armed price alerts (CROSSES_ABOVE/BELOW/TOUCH_EXACT)
│   │       ├── AlertState.ts      # Hysteresis state snapshots for live watcher & Telegram alerts
│   │       ├── AlertEvent.ts      # Append-only alert dispatch & execution latency audit log
│   │       ├── TelegramUpdateAudit.ts # 24h TTL webhook update_id deduplication ledger
│   │       ├── TelegramCallbackLock.ts # 15s TTL double-tap callback idempotency lock
│   │       ├── AiUsageDaily.ts    # Daily per-user AI request, token, and rate-limit telemetry
│   │       ├── AuditLog.ts        # Immutable system audit trail entries
│   │       ├── TradeTemplate.ts   # Rule-driven trade setup templates with dynamic SL/target
│   │       ├── WeeklyReview.ts    # Weekly synthesized performance review snapshots and focus rules
│   │       └── index.ts           # Models barrel export
│   ├── middleware/
│   │   ├── auth.ts                # Session cookie / Bearer / query token validation (requireAuth)
│   │   └── validate.ts            # Param validation middlewares (validateObjectIdParam, validateDateParam)
│   ├── routes/                    # 21 REST API route groups
│   │   ├── auth.routes.ts         # /api/v1/auth
│   │   ├── account.routes.ts      # /api/v1/accounts
│   │   ├── instrument.routes.ts   # /api/v1/instruments
│   │   ├── strategy.routes.ts     # /api/v1/strategies
│   │   ├── trade.routes.ts        # /api/v1/trades
│   │   ├── dashboard.routes.ts    # /api/v1/dashboard
│   │   ├── journal.routes.ts      # /api/v1/journal
│   │   ├── voice-note.routes.ts   # /api/v1/voice-notes (Voice Vault & EOD Closing Briefs)
│   │   ├── review.routes.ts       # /api/v1/review
│   │   ├── analytics.routes.ts    # /api/v1/analytics
│   │   ├── risk.routes.ts         # /api/v1/risk
│   │   ├── template.routes.ts     # /api/v1/templates
│   │   ├── attachment.routes.ts   # /api/v1/attachments
│   │   ├── export-import.routes.ts# /api/v1/export
│   │   ├── settings.routes.ts     # /api/v1/settings
│   │   ├── integrations.routes.ts # /api/v1/integrations (FYERS, Telegram webhook, MT5 webhook)
│   │   ├── market-data.routes.ts  # /api/v1/integrations/market-data (Angel One fallback)
│   │   ├── holiday.routes.ts      # /api/v1/holidays
│   │   ├── carplay.routes.ts      # /api/v1/carplay (Apple CarPlay Siri voice endpoints)
│   │   ├── price-alert.routes.ts  # /api/v1/price-alerts
│   │   └── ai.routes.ts           # /api/v1/ai (Ask SetupMint Copilot, OCR, Edge Mining, Voice Journal)
│   ├── services/                  # 46+ domain services, broker adapters & background workers
│   │   ├── ai-*.service.ts        # ai-gateway, ai-copilot, ai-coach, ai-daily-briefing, ai-weekly-review, ai-voice-journal, ai-edge-miner, ai-pretrade-check, ai-statement-parser, ai-strategy-auditor, ai-scheduler, ai-usage-tracker, ai-cache
│   │   ├── voice-note.service.ts  # Voice Vault aggregation, EOD summary, trade linking & audio attachment storage
│   │   ├── telegram-*.service.ts  # telegram-alert, telegram-polling, telegram-cockpit-ticker
│   │   ├── live-watcher.service.ts & live-execution-worker.service.ts # Live monitoring & execution
│   │   ├── fyers.service.ts, mt5-command.service.ts, mt5-report-parser.ts, broker-auto-sync.service.ts
│   │   ├── carplay.service.ts, gold-news-alert.service.ts, economic-calendar.service.ts
│   │   ├── chart-generator.service.ts, excursion-reconciliation.service.ts, trade-auto-journal.service.ts, trade-ai-analyzer.service.ts
│   │   ├── adapters/              # broker-adapter.interface, adapter-factory, fyers, elefin-mt5, prop-sim, manual
│   │   └── market-data/           # market-data.service, fyers.provider, angel-one.provider, global-cfd.provider, circuit-breaker
│   ├── seed/                      # SetupMint Heavy Seed Data Engine
│   └── scripts/                   # seed.ts, reset-demo.ts, validate-seed.ts, backfill-voice-notes.ts, sync/heal utilities
└── test/                          # Vitest API and integration test suites (64 test suites)
```

---

### E. Frontend Application (`apps/web`)
React 19 + TypeScript + Vite + Tailwind CSS + Material UI:
```text
apps/web/
├── public/                        # Static web assets
├── src/
│   ├── main.tsx                   # React root mount and QueryClient configuration
│   ├── App.tsx                    # React Router definitions (public & protected routes)
│   ├── index.css                  # Tailwind CSS and global style definitions
│   ├── context/                   # React Context Providers
│   │   ├── AuthContext.tsx        # Authentication state (user, loading, login, logout)
│   │   ├── ThemeContext.tsx       # Dark / Light / System theme state & MUI sync
│   │   └── ToastContext.tsx       # Custom animated toast notification system
│   ├── lib/
│   │   ├── api.ts                 # Strongly typed fetch client with ApiError handling
│   │   └── utils.ts               # Formatting helpers (formatCurrency, formatPercent, formatR)
│   ├── theme/
│   │   └── theme.ts               # MUI v9 custom theme generator (colors, typography, components)
│   ├── components/
│   │   ├── brand/                 # SetupMint Pro branding
│   │   │   ├── SetupMintLogo.tsx  # Vector SVG logo & wordmark
│   │   │   └── StratumLogo.tsx    # Re-export alias for backward compatibility
│   │   ├── layout/
│   │   │   ├── AppLayout.tsx      # Sidebar navigation, top bar, global account selector
│   │   │   └── CommandPalette.tsx # Global Cmd/Ctrl+K shortcut command palette
│   │   ├── ui/                    # Reusable UI primitives
│   │   │   ├── ConfirmDialog.tsx  # Confirmation modal for dangerous actions
│   │   │   └── Modal.tsx          # Accessible modal dialog container
│   │   └── trades/                # Trade form and execution components
│   │       ├── TradeFormModal.tsx # Master modal (Quick vs Comprehensive, Simple vs Advanced)
│   │       ├── QuickCloseTradeDialog.tsx # Fast exit modal with live P&L, auto-charges, and broker execution
│   │       ├── tradeTemplates.ts  # Predefined trade setup templates
│   │       ├── form/
│   │       │   ├── MarketTemplateBar.tsx      # Ranked quick setup chips bar (1-6 shortcuts, preview)
│   │       │   ├── TradeCalculationBanner.tsx # Live gross/net P&L & fees banner
│   │       │   ├── TradeTemplateSelector.tsx  # Modal catalog for setup templates (/api/v1/templates)
│   │       │   ├── TradeQuickSection.tsx      # Express entry inputs & template bar integration
│   │       │   ├── TradeAdvancedFills.tsx     # Chronological FIFO fill entries
│   │       │   ├── TradeJournalDetails.tsx    # Thesis, confluences, psychology tabs
│   │       │   ├── TradeIdentityTab.tsx       # Account, symbol, instrument details
│   │       │   ├── TradeExecutionTab.tsx      # Entry/exit prices, fees, multiplier
│   │       │   ├── TradeRiskTab.tsx           # Initial stop, target, risk budget
│   │       │   ├── TradeThesisTab.tsx         # Bias, structure, confluences
│   │       │   └── TradePsychologyTab.tsx     # Emotions, discipline score, mistake flags
│   │       ├── live/              # Live open trade management & broker execution
│   │       │   ├── LiveOpenTradeWatcher.tsx   # Global watcher banner (1s-30s refresh, stop threats, expandable cards)
│   │       │   ├── LiveScalingLadder.tsx      # Multi-target scaling matrix (T1/T2/T3 progress & execution)
│   │       │   ├── LiveGivebackMeter.tsx      # Profit giveback gauge (peak MFE vs current MTM, threat levels)
│   │       │   └── ExecuteLadderStepDialog.tsx # Confirmation dialog for executing ladder step on FYERS broker
│   │       └── attachments/       # Chart attachments
│   │           ├── TradeAttachmentUploader.tsx# File staging & multipart upload uploader
│   │           ├── TradeScreenshotGallery.tsx # Lightbox thumbnail gallery
│   │           └── ChartImageViewerDialog.tsx # Full-resolution screenshot lightbox
│   └── pages/                     # 16 routed page components + 7 Settings tabs
│       ├── LoginPage.tsx          # /login (User login)
│       ├── RegisterPage.tsx       # /register (User registration)
│       ├── DashboardPage.tsx      # / (Performance overview, KPI cards, AI briefing, Prop Panel, equity curve)
│       ├── TradesPage.tsx         # /trades (Trade ledger table, voice note filter/badges, filters, bulk actions)
│       ├── TradeDetailPage.tsx    # /trades/:id (Deep-dive trade inspection, AI analysis, charts & Voice Reflections)
│       ├── JournalCalendarPage.tsx# /journal (Monthly green/red calendar, Rich Markdown editor, AI Debrief & EOD Voice Briefs)
│       ├── VoiceNotesPage.tsx     # /voice-notes (Centralized Voice Vault Hub, Web Mic Recorder & EOD Closing Briefs)
│       ├── WeeklyReviewPage.tsx   # /review/weekly (Synthesized weekly review, AI autofill, focus rule & voice reel)
│       ├── AnalyticsPage.tsx      # /analytics (Psychology, excursion, What-If, pyramiding, sizing, killzones, news & AI Advisor)
│       ├── StrategyPlaybookPage.tsx # /strategies (Dual tabs: Execution Playbooks & Trade Templates)
│       ├── StrategyVariantAnalyticsPage.tsx # /strategies/:id/analytics (Setup variant buckets & performance)
│       ├── RiskCalculatorPage.tsx # /risk-calculator (Position sizing, prop rule capping & trade transfer)
│       ├── AccountsPage.tsx       # /accounts (Multi-broker ledger, Prop Firm cards & cash flows)
│       ├── InstrumentsPage.tsx    # /instruments (Contract specifications & scrips)
│       ├── ReportsPage.tsx        # /reports (CSV/JSON export, CSV import mapping & AI Statement OCR)
│       ├── SettingsPage.tsx       # /settings (Host for 7 modular settings tabs under pages/settings/)
│       └── settings/              # ProfileSystemTab, AiQuotaMonitorCard, RiskGuardrailsTab, ExecutionSettingsTab, MarketStructureTab, BrokerConnectionsTab, TelegramMobileTab
```
