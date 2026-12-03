# SetupMint — Product Features & Module Inventory

This document provides a comprehensive, verified feature inventory of all modules in **SetupMint**, grounded strictly in the codebase implementation.

---

## 1. Authentication & Session Management

- **Status:** **IMPLEMENTED**
- **Purpose:** Secure, stateful user authentication and tenant isolation.
- **Problem Solved:** Prevents unauthorized access to sensitive financial data while allowing persistent login sessions across application refreshes.
- **Main User Interactions:** Registration, login, logout, viewing user profile in navigation bar.
- **Inputs & Outputs:**
  - *Inputs:* Email, password (min 8 chars), display name, default base currency (`INR`).
  - *Outputs:* HttpOnly session cookie (`tv_session`), user profile payload.
- **Frontend Components:** [`LoginPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/LoginPage.tsx), [`RegisterPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/RegisterPage.tsx), [`AuthContext.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/context/AuthContext.tsx), `ProtectedRoute` in [`App.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/App.tsx).
- **Backend APIs & Services:**
  - `POST /api/v1/auth/register` (rate limited to 15 req/min)
  - `POST /api/v1/auth/login` (rate limited to 15 req/min)
  - `POST /api/v1/auth/logout`
  - `GET /api/v1/auth/me`
- **Database Entities:** `User`, `Session` (with 30-day TTL index on `expiresAt`).
- **Business Rules & Calculations:** Passwords hashed with bcrypt (salt rounds: 10). Session token generated using 32 random bytes (`crypto.randomBytes(32).toString('hex')`).
- **Validation & Error Handling:** Validated via `registerSchema` and `loginSchema` (Zod). Returns `409 USER_EXISTS`, `401 INVALID_CREDENTIALS`, or `401 SESSION_EXPIRED`.

---

## 2. Trading Accounts & Cash Flows

- **Status:** **IMPLEMENTED**
- **Purpose:** Segregated ledger management for multiple trading accounts and brokers.
- **Problem Solved:** Allows traders to track capital across different brokers (FYERS, Zerodha, Upstox, Prop firms) and prevents account balance drift through authoritative balance recalculation.
- **Main User Interactions:**
  - View accounts with current balance, initial balance, total deposits, withdrawals, and realized P&L.
  - Create new account with broker, account type, initial balance, and risk rules.
  - Record cash deposits and withdrawals.
  - Authoritatively reconcile account balance from raw trade and cash flow records.
  - Archive or delete account.
- **Inputs & Outputs:**
  - *Inputs:* Account name, broker, account number, account type (`EQUITY`, `COMMODITY`, `FUTURES_OPTIONS`, etc.), currency, initial balance, transaction amount and date.
  - *Outputs:* Authoritative `AccountBalanceSummary` with real-time balance.
- **Frontend Components:** [`AccountsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AccountsPage.tsx), global account selector dropdown in [`AppLayout.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/AppLayout.tsx).
- **Backend APIs & Services:**
  - `GET /api/v1/accounts`
  - `POST /api/v1/accounts`
  - `GET /api/v1/accounts/:id`
  - `PUT /api/v1/accounts/:id`
  - `DELETE /api/v1/accounts/:id` (archives if trades exist; hard deletes if 0 trades)
  - `POST /api/v1/accounts/:id/transactions`
  - `GET /api/v1/accounts/:id/transactions`
  - `POST /api/v1/accounts/:id/reconcile`
  - Backend Service: [`AccountService.recalculateAccountBalances`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/services/account.service.ts)
- **Database Entities:** `TradingAccount`, `AccountTransaction`, `Trade`.
- **Business Rules & Calculations:**
  - $\text{Current Balance} = \text{Initial Balance} + \text{Realized P&L} + \text{Deposits} - \text{Withdrawals} + \text{Adjustments}$
  - Monetary values stored in database as `Schema.Types.Decimal128` to guarantee zero IEEE-754 drift.
  - Soft delete rule: If an account has associated trades, calling DELETE sets `status = 'ARCHIVED'` rather than cascading deletion, preventing historical data loss.

---

## 3. Trade Entry & Management

- **Status:** **IMPLEMENTED**
- **Purpose:** Rapid and comprehensive manual logging of discretionary trades.
- **Problem Solved:** Simplifies trade entry while capturing extensive pre-trade, execution, risk, and psychological metadata.
- **Main User Interactions:**
  - Switch between **Simple Mode** (single trade leg with auto-calculation) and **Advanced Mode** (FIFO multiple entry and exit fills).
  - Toggle between **Quick Mode** (express entry) and **Comprehensive Mode** (full thesis, psychology, confluences).
  - Select quick templates (e.g. Nifty Breakout, BankNifty Mean Reversion).
  - Instrument selection with instant metadata autofill: exchange, market segment, currency, contract multiplier, and lot size.
  - Dedicated **Lots** input field synchronized bidirectionally with quantity (`Quantity = Lots * LotSize`).
  - Automatic trading session derivation from entry timestamp (`NSE_REGULAR`, `MCX_EVENING`, `NEW_YORK`, `LONDON`, `OFF_HOURS`).
  - **Market-Based, Rule-Driven Trade Setup Templates:**
    - 25 built-in templates across 6 market groups (`FNO`, `STOCKS`, `FOREX_GOLD`, `CRYPTO`, `MCX`, `PRICE_ACTION`).
    - Tailored for institutional liquidity and S/R traders with 5 specialized setups: Liquidity Sweep Reversal, Equal Highs/Lows Raid, PDH/PDL Sweep Reversal, Support/Resistance Flip Retest, and Supply/Demand Zone Rejection.
    - Templates describe institutional setups for markets and **NEVER** hardcode symbols such as `NIFTY` or `BANKNIFTY`. They adapt to whichever symbol the trader selects.
    - Dynamic contextual ranking (`rankTemplates`) elevates matching templates based on asset class, trading session time window in IST, and expiry day recognition (with NSE 2026 holiday shifts).
    - Quick access bar ([`MarketTemplateBar.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/form/MarketTemplateBar.tsx)) with top 6 ranked chips and keyboard shortcuts (`1-6` to preview, `Enter` to apply).
    - Popover preview showing `"Will prefill (empty fields only)"` to guarantee non-destructive prefilling that respects `dirtyFields`.
    - Pure `decimal.js` rule resolution (`resolveTemplate`) computing stop loss (`PERCENT`, `POINTS`, `PREMIUM_PERCENT`, `MANUAL`), target from `minRR`, and rounding to instrument `tickSize`.
    - Provenance tracking tags (`"from template"`, `"from rule"`, `"auto"`) and complete "Undo template" action.
    - Dynamic stop loss and target recomputation whenever the trader updates entry price or direction.
    - Custom template creation, favoriting, and tenant-isolated performance tracking via `/api/v1/templates`.
  - **Liquidity & S/R Trade Journaling Workflow:**
    - Thesis tab: 51 technical confluences grouped into 4 distinct collapsible categories (Liquidity surfaced first, Support/Resistance, Confirmation/Structure, and Indicators/Other) with real-time text search and multi-select chip filter.
    - Psychology tab: 23 emotional states grouped by Positive, Neutral, and Negative in `<optgroup>` pickers; 29 discrete mistake tags categorized into Liquidity/Level, Execution/Timing, Risk/Discipline, and Session/Context; interactive 10-point `LIQUIDITY_RULE_CHECKLIST` with visual adherence badge ("Rules Followed: X / 10").
  - Automatic Indian statutory charges calculation (`calculateIndianCharges` in `@tradevault/financial-engine`) with live `TradeCalculationBanner` recomputation, "Auto" badge, manual fee override detection, and "Reset to auto" action.
  - Persistent preference memory: remembers last-used account, strategy, symbol, workflow mode, and execution mode.
  - Quick Close action on `/trades` and `/trades/:id` for OPEN/PLANNED trades via [`QuickCloseTradeDialog`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/QuickCloseTradeDialog.tsx): prompts for exit price, exit time, optional exit fees, auto-computes round-trip statutory charges, and live Net P&L.
  - Global Command Palette ([`CommandPalette.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/CommandPalette.tsx)) accessible via `Cmd+K` / `Ctrl+K` with quick actions:
    - *Log New Trade (`N`)*
    - *Apply Trade Setup Template (`T`)*
    - *Repeat Last Trade (`R`)*: Instantly clones the most recent trade via `POST /api/v1/trades/:id/duplicate`.
    - *Jump to Today's Journal (`J`)*
    - *Open Risk Calculator (`C`)*
    - *Jump to Page*: Instant filter and jump to any view.
  - Strategy-aware entry: selecting a strategy playbook pre-populates `thesis.confluences` with the strategy's checklist/entry rules, and verifies `plannedRewardRiskRatio >= strategy.minRiskReward` (displays warning banner if R:R threshold is breached).
  - Search, filter by account, symbol, asset class, direction, status, outcome, template (`templateId`), and date range.
  - Pagination and sorting.
  - Trade duplication, bulk tagging, and bulk deletion.
- **Inputs & Outputs:**
  - *Inputs:* Account ID, symbol, asset class, direction (`LONG`/`SHORT`), status (`PLANNED`/`OPEN`/`CLOSED`/`CANCELLED`), template ID (`templateId`), entry/exit prices, lots/quantity, contract multiplier, fees breakdown, confluences, emotions, mistakes.
  - *Outputs:* Persisted trade document with linked `templateId`, calculated gross/net P&L, itemized statutory charges, realized R-multiple, outcome classification.
- **Frontend Components:**
  - [`TradesPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/TradesPage.tsx)
  - [`TradeDetailPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/TradeDetailPage.tsx)
  - [`TradeInteractiveChart.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/TradeInteractiveChart.tsx) (Primary TradingView Lightweight Charts v5 candlestick engine with live resolution switching, stop trail step lines, execution window bands, R-ladder targets, and underlying proxy fallback)
  - [`TradeScreenshotGallery.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/attachments/TradeScreenshotGallery.tsx) (Saved Snapshots gallery with permanent SVG audit trail, staleness detection, and one-click regeneration)
  - [`TradeFormModal.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/TradeFormModal.tsx)
  - [`MarketTemplateBar.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/form/MarketTemplateBar.tsx)
  - [`QuickCloseTradeDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/QuickCloseTradeDialog.tsx)
  - [`CommandPalette.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/CommandPalette.tsx)
  - Sub-components: `TradeQuickSection`, `TradeAdvancedFills`, `TradeCalculationBanner`, `TradeJournalDetails`, `TradeTemplateSelector`.
- **Backend APIs & Services:**
  - `GET /api/v1/trades` (supports filtering by `templateId`, sorting, pagination)
  - `POST /api/v1/trades` (persists `templateId`, triggers auto-snapshot if status is `CLOSED`, recalculates account balance)
  - `GET /api/v1/trades/:id` (returns populated trade with `formattedAttachments` including `settingsSource` and `isStale`)
  - `GET /api/v1/trades/:id/interactive-candles` (provides normalized candle data for the primary chart with underlying proxy fallback)
  - `PUT /api/v1/trades/:id` (supports partial simple execution payload for quick closing; auto-generates snapshot on close or marks snapshots stale if edited)
  - `DELETE /api/v1/trades/:id` (unlinks cloud storage objects and recalculates account balance)
  - `POST /api/v1/trades/:id/duplicate`
  - `POST /api/v1/trades/bulk-tag`
  - `POST /api/v1/trades/bulk-delete`
  - `GET /api/v1/templates` (lists built-in & custom templates with live trade performance aggregation)
  - `POST /api/v1/templates` (creates custom user template)
  - `PUT /api/v1/templates/:id` (updates custom template; protects built-ins with `BUILT_IN_READ_ONLY`)
  - `DELETE /api/v1/templates/:id` (deletes custom template)
  - `POST /api/v1/templates/:id/favorite` (toggles favorite status)
  - `POST /api/v1/templates/:id/use` (increments usage count)
- **Database Entities:** `Trade`, `TradingAccount`, `Attachment`, `Strategy`, `TradeTemplate`.
- **Business Rules & Calculations:**
  - Linear Gross P&L computed via `@tradevault/financial-engine`.
  - Advanced mode uses strict FIFO lot matching via `calculateFIFOExecution`.
  - Every trade modification appends an immutable entry to `auditLog` (actions: `CREATED`, `UPDATED`, `CLOSED`, `DUPLICATED`).
  - Closed trades automatically trigger `ChartGeneratorService.ensureTradeSnapshot`, generating permanent SVG snapshots stored in Cloudflare R2 based on user `PatternDetectionSettings` and instrument overrides, eliminating historical visual loss when broker lookback expires.
  - Modifying closed trade execution parameters marks existing snapshots with `isStale: true` until regenerated.
  - Account balances are authoritatively recomputed on every trade creation, update, closure, or deletion.
  - Template performance statistics (total trades, win rate, net P&L, profit factor) are aggregated authoritatively by tenant.

---

## 4. Multi-Fill Execution Matching (FIFO Engine)

- **Status:** **IMPLEMENTED**
- **Purpose:** Accurate P&L and cost basis calculation for scaled entries and partial exits.
- **Problem Solved:** Avoids incorrect average exit math by matching exit lots against open entry lots in strict chronological order.
- **Main User Interactions:** In Advanced Mode, user adds multiple entry lots at different times/prices and records partial exits as the trade progresses.
- **Inputs & Outputs:**
  - *Inputs:* Array of `ITradeFill` objects (`fillId`, `type: 'ENTRY'|'EXIT'`, `price`, `quantity`, `timestamp`, `fees`).
  - *Outputs:* `FIFOSummary` containing realized gross P&L, weighted average entry price, weighted average exit price, remaining open quantity, closed quantity, and individual lot match details.
- **Frontend Components:** [`TradeAdvancedFills.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/form/TradeAdvancedFills.tsx).
- **Backend Services:** [`calculateFIFOExecution`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/fifo.ts).
- **Business Rules & Calculations:**
  - Fills sorted chronologically by timestamp.
  - Each exit lot reduces the earliest open entry lot.
  - If exit quantity exceeds available open entry quantity, engine throws an explicit error (`Exit fill exceeds available open entry lots`).

---

## 5. Psychology & Discipline Tracking

- **Status:** **IMPLEMENTED**
- **Purpose:** Systematic tracking of emotional state, discipline compliance, and trading mistakes with pure rule-based detection.
- **Problem Solved:** Quantifies the monetary cost of emotional undiscipline and automatically detects rule violations (e.g. revenge trading, overtrading, size violations) without external heuristics or telemetry.
- **Main User Interactions:**
  - Rate discipline from 1 to 5 stars (with automated objective scoring baseline).
  - Configure user-level risk guardrails in Settings: `maxDailyLoss`, `maxDailyTrades`, `maxOpenTrades`, `maxRiskPerTradePercent`, `revengeTradingMinutes`.
  - View automated mistake suggestion tooltips on pending trades in Review Queue.
  - Tag emotions before entry, during trade, and after exit (`CALM`, `CONFIDENT`, `ANXIOUS`, `FEARFUL`, `GREEDY`, `FRUSTRATED`, etc.).
  - Toggle discrete mistake flags: **Revenge Trading**, **Overtrading**, **Premature Exit**, **Stop Loss Moved**, **Position Size Violation**.
  - Check checklist completion and rule adherence.
  - View psychology analytics comparing discipline scores and emotional states to net P&L.
- **Frontend Components:**
  - [`TradePsychologyTab.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/form/TradePsychologyTab.tsx)
  - [`SettingsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/SettingsPage.tsx) (Discipline & Risk Guardrails Card)
  - [`AnalyticsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AnalyticsPage.tsx) (Psychology tab)
- **Backend APIs & Services:**
  - `GET /api/v1/review/suggest-mistakes/:tradeId`
  - `GET /api/v1/analytics/psychology`
- **Database Entities:** Embedded `psychology` subdocument in `Trade`, `riskSettings` subdocument in `User`.
- **Business Rules & Calculations:**
  - `detectMistakeSuggestions` evaluates revenge trading (within $N$ minutes of a loss with $\ge$ size), overtrading (daily count or simultaneous open trades), and position sizing violations ($> \text{maxRiskPerTradePercent}$).
  - `checkDailyLossBreach` evaluates cumulative realized losses against daily risk limit.
  - Tracks total monetary loss caused by each mistake flag across closed trades.
  - Computes win rate and net P&L segmented by 1–5 discipline ratings and entry emotions.

---

## 6. Visual Monthly Journal Calendar & Daily Review Queue

- **Status:** **IMPLEMENTED**
- **Purpose:** Calendar-based view of daily trading performance with automated end-of-day session reflection reviews.
- **Problem Solved:** Fosters disciplined daily review routines and eliminates manual friction in synthesizing trade performance and mistakes.
- **Main User Interactions:**
  - Navigate months using previous/next buttons.
  - View daily green (profit) / red (loss) badges with trade counts and net P&L.
  - **Daily Review Queue Widget** on Dashboard: Shows unreviewed trades, unreviewed days, revenge/sizing/volume breakdown chips, and daily loss breach alerts.
  - One-click **"Start Daily Review"** jumps directly into session reflection.
  - **Automated Session Prefill**: Automatically pre-selects suggested best trade ($\max(\text{NetPnL}) > 0$), worst trade ($\min(\text{NetPnL}) < 0$), aggregates mistake tags into removable chips, and derives rule-based discipline rating (1–5).
  - Click any calendar day to open reflection review and view all trades taken on that date.
  - Record market conditions, market bias, discipline rating, best/worst trade links, mistakes, lessons learned, and next-day plan.
- **Inputs & Outputs:**
  - *Inputs:* Year-Month (`YYYY-MM`), daily reflection notes, ratings, biases, linked trades.
  - *Outputs:* Calendar grid data with daily aggregates, review queue status, and detailed journal entries with session prefills.
- **Frontend Components:**
  - [`JournalCalendarPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/JournalCalendarPage.tsx)
  - [`DashboardPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/DashboardPage.tsx) (Review Queue Widget)
- **Backend APIs & Services:**
  - `GET /api/v1/review/queue`
  - `GET /api/v1/review/prefill/:date`
  - `GET /api/v1/journal/calendar?yearMonth=YYYY-MM`
  - `GET /api/v1/journal/:date` (returns journal record and auto-calculated `prefill` session summary)
  - `POST /api/v1/journal/:date` (upserts review)
  - `DELETE /api/v1/journal/:date`
- **Database Entities:** `DailyJournal`, `Trade`, `User`.
- **Business Rules & Calculations:**
  - Dates stored as `YYYY-MM-DD` strings to eliminate timezone shift issues between client and server.
  - Discipline score calculated starting at 5 with penalties: -2 for daily loss breach, -1 for revenge trading, -1 for overtrading, -1 for size violation (clamped to $[1, 5]$).

---

## 6b. Synthesized Weekly Review & Focus Rule Engine

- **Status:** **IMPLEMENTED**
- **Purpose:** Automatically synthesize an entire trading week into a consolidated, immutable report with KPI deltas, quantified behavioural mistake costs, setup reliability rankings, risk guardrail events, and automated evaluation of ONE weekly focus rule.
- **Problem Solved:** Eliminates manual weekend journaling fatigue, holds traders strictly accountable to a single behavioural focus commitment, and identifies bleeding setups and leaks through empirical-Bayes shrunk expectancy.
- **Main User Interactions:**
  - Navigate ISO weeks using previous/next week controls or direct `?week=YYYY-Www` URL query param.
  - Inspect KPI strip with deltas vs the previous week (Net P&L, Win Rate %, Avg Realized R, Profit Factor, Expectancy, Max Drawdown, and R-multiple coverage %).
  - Check whether last week's focus rule was followed, review machine-evaluated target vs actual metrics, and toggle manual adherence overrides if needed.
  - Review top mistakes ranked by exact ₹ loss (sum of $|netPnL|$ where $netPnL < 0$) with one-click drilldown into the flagged trades.
  - Identify best and worst setups (setup templates and strategy playbooks) scored by empirical-Bayes shrunk expectancy ($k=10$), with warning badges when sample size $n < 30$.
  - Monitor discipline ratings across calendar weekdays, daily loss limit breaches, high-tilt sessions ($\ge 61$), overtrading sessions, and count of days without a reflection journal.
  - Analyze performance breakdown by weekday and market session.
  - Accept the deterministic, rule-based focus rule suggestion for the upcoming week (prioritized: loss breach > top mistake cost > setup pause > repeat winner) or select/customize a rule.
  - Record freeform weekly reflection markdown notes (up to 5,000 characters).
  - Save as `DRAFT` or click **"Finalize Week"** (with `ConfirmDialog`) to permanently freeze the mathematical snapshot.
  - Universal drilldown: click any KPI card, mistake row, setup card, risk event chip, or weekday/session row to open `TradeDrillDrawer` with underlying trades.
  - Dashboard integration: on Sundays or when the last ISO week is unfinalized, an alert prompt card guides the trader to finalize their review.
- **Inputs & Outputs:**
  - *Inputs:* ISO week string (`YYYY-Www`), optional `accountId`, focus rule commitment, reflection notes, manual adherence override, draft/finalized status.
  - *Outputs:* `IWeeklyReviewSnapshot` and `IWeeklyReview` with live or frozen metrics and previous focus rule evaluation.
- **Frontend Components:**
  - [`WeeklyReviewPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/WeeklyReviewPage.tsx)
  - [`DashboardPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/DashboardPage.tsx) (Weekly Review Ready prompt card)
  - Navigation in [`AppLayout.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/AppLayout.tsx) (RateReview icon & `W` hotkey)
  - Command in [`CommandPalette.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/CommandPalette.tsx)
- **Backend APIs & Services:**
  - `GET /api/v1/review/weekly?week=YYYY-Www&accountId=...`
  - `GET /api/v1/review/weekly/:week`
  - `POST /api/v1/review/weekly/:week`
  - `GET /api/v1/review/weekly` (list recent 12 reviews)
  - Standalone pure financial engine: [`buildWeeklyReview`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/weekly-review.ts) & [`evaluateFocusRule`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/weekly-review.ts)
- **Database Entities:** `WeeklyReview`, `Trade`, `DailyJournal`, `TradeTemplate`, `Strategy`.
- **Business Rules & Calculations:**
  - Week boundaries computed using ISO-8601 Monday-start in Indian Standard Time (IST, UTC+05:30), fully supporting 53-week years and leap years.
  - Calculations are pure, deterministic, and implemented in `@tradevault/financial-engine` using `Decimal.js` (30 digits, `ROUND_HALF_UP`) with zero floating-point error.
  - Summary metrics use `computeTradeAggregates` so totals reconcile to the exact paisa with `/dashboard/stats` and universal drilldowns.
  - Shrunk expectancy uses Empirical-Bayes shrinkage $E_{shrunk} = \frac{n}{n + k} \bar{X} + \frac{k}{n + k} \mu_{prior}$ with $k=10$ and sample-size warnings for $n < 30$.
  - Focus rule suggestions are 100% deterministic and rule-based (no external AI/telemetry).
  - Snapshot is mutable while in `DRAFT`; setting `FINALIZED` freezes the calculation permanently.

---

## 7. Interactive Risk & Position Sizing Calculator

- **Status:** **IMPLEMENTED**
- **Purpose:** Pre-trade position sizing and risk/reward modeling.
- **Problem Solved:** Prevents over-leveraging and account blow-ups by enforcing mathematical risk budgets and instrument-specific lot rounding.
- **Main User Interactions:**
  - Input account equity (or auto-pull from selected account).
  - Choose between Percentage Risk (e.g., 1%) or Fixed Monetary Risk (e.g., ₹2,000).
  - Select instrument (automatically loads contract multiplier, lot size, and tick size).
  - Enter entry price, initial stop loss, and target price.
  - View raw suggested quantity, rounded lot quantity, estimated loss at stop, and planned R:R.
  - Click **"Transfer to Trade Form"** to push calculated parameters directly into a new trade entry modal.
- **Inputs & Outputs:**
  - *Inputs:* `IRiskCalculationParams` (equity, risk %, entry, stop, target, lot size, multiplier).
  - *Outputs:* `IRiskCalculationResult` (suggested lots, monetary loss, warnings).
- **Frontend Components:** [`RiskCalculatorPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/RiskCalculatorPage.tsx).
- **Backend APIs & Services:**
  - `POST /api/v1/risk/calculate`
  - Standalone engine: [`calculateRiskAndPositionSize`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/risk.ts)
- **Business Rules & Calculations:**
  - Floors raw quantity to the nearest integer multiple of `lotSize` or `quantityIncrement`.
  - Warns if stop distance is zero or invalid for trade direction (e.g. stop above entry for a LONG trade).
  - Warns if minimum lot size exceeds intended risk budget.

---

## 8. Strategy Playbook Management

- **Status:** **IMPLEMENTED**
- **Purpose:** Creation, documentation, and quantitative evaluation of trading strategies.
- **Problem Solved:** Enables traders to verify whether their setups have statistical edge.
- **Main User Interactions:**
  - Create/edit strategy playbooks with asset classes, timeframes, entry rules, stop-loss rules, target rules, invalidation criteria, and checklists.
  - Pre-seeded with 13 comprehensive institutional strategy playbooks across F&O, MCX, and Price Action (including 6 specialized Liquidity and S/R playbooks).
  - View real-time aggregated strategy performance: total trades, win rate, net P&L, and profit factor.
  - Associate trades with strategies via dropdown in trade logging modal.
- **Frontend Components:** [`StrategyPlaybookPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/StrategyPlaybookPage.tsx).
- **Backend APIs & Services:**
  - `GET /api/v1/strategies` (aggregates closed trade stats via MongoDB `$facet`/`$group`)
  - `POST /api/v1/strategies`
  - `GET /api/v1/strategies/:id`
  - `PUT /api/v1/strategies/:id`
  - `DELETE /api/v1/strategies/:id`
- **Database Entities:** `Strategy`, `Trade`.

---

## 9. Private Chart Screenshot Attachments

- **Status:** **IMPLEMENTED**
- **Purpose:** Secure local storage and visualization of trade chart screenshots.
- **Problem Solved:** Keeps chart intellectual property private on local disk while providing rich visual trade reviews.
- **Main User Interactions:**
  - Multi-file drag and drop or direct clipboard paste (`Ctrl+V` / `Cmd+V`) up to 12 images per trade.
  - Automatic stage categorization on paste/drop (`SETUP` -> `ENTRY` -> `EXIT` -> `REVIEW`).
  - Add timeframe and captions.
  - View full-resolution lightbox gallery with zoom and category badges.
  - Delete attachments.
- **Inputs & Outputs:**
  - *Inputs:* Image files (PNG, JPEG, WebP, max 10MB).
  - *Outputs:* Persisted object in private Cloudflare R2 bucket, attachment record in MongoDB, authenticated download/stream URLs.
- **Frontend Components:**
  - [`TradeScreenshotGallery.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/attachments/TradeScreenshotGallery.tsx)
  - [`TradeAttachmentUploader.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/attachments/TradeAttachmentUploader.tsx)
  - [`ChartImageViewerDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/attachments/ChartImageViewerDialog.tsx)
- **Backend APIs & Services:**
  - `POST /api/v1/attachments/trades/:tradeId/upload`
  - `GET /api/v1/attachments/trades/:tradeId`
  - `PUT /api/v1/attachments/:id`
  - `GET /api/v1/attachments/:id/download`
  - `GET /api/v1/attachments/:id/stream`
  - `DELETE /api/v1/attachments/:id`
- **Database Entities:** `Attachment`, `Trade`.
- **Business Rules & Calculations:**
  - Validates file magic bytes (signatures) to block disguised executable files.
  - Maximum 12 attachments per trade.
  - Files unlinked from disk upon deletion.

---

## 10. Instruments & Market Specifications

- **Status:** **IMPLEMENTED**
- **Purpose:** User-owned instrument definitions with precise multipliers, lot sizes, and tick sizes — strictly limited to instruments the user has traded or created.
- **Problem Solved:** Ensures correct monetary calculations across Indian Equities, Index F&O, MCX Commodities, Forex, and Crypto without cluttering the UI with global presets, catalogs, or unused seeded instruments.
- **Main User Interactions:**
  - View user-only instruments table enriched with live trading summaries (total trade count, first & last traded timestamps, net P&L).
  - Review auto-created instruments: symbols traded for the first time automatically create an underlying instrument (`source: 'AUTO'`). Unknown instruments flag a "Review specs" badge (`needsReview: true`) for user verification.
  - One instrument per underlying: options contracts (strikes, expiries, CE/PE) map to their parent underlying instrument (`NIFTY`, `BANKNIFTY`, etc.).
  - Create custom instruments with specific contract multipliers, lot sizes, and tick sizes (`source: 'CUSTOM'`).
  - Edit instrument specifications with optional trade cascading: view real-time impact preview (`POST /preview-update` showing affected trades and financial P&L delta), confirm with cascade dialog (`applyToTrades: true`), recalculating trade metrics via `@tradevault/financial-engine` and authoritatively reconciling account balances.
  - Delete unused instruments: safe deletion blocked with 409 Conflict if trades reference the instrument.
- **Frontend Components:** [`InstrumentsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/InstrumentsPage.tsx).
- **Backend APIs & Services:**
  - `GET /api/v1/instruments` (returns only user-owned traded and custom instruments with trade summaries)
  - `POST /api/v1/instruments` (creates custom instrument)
  - `POST /api/v1/instruments/:id/preview-update` (previews financial impact on existing trades)
  - `PUT /api/v1/instruments/:id` (updates specs, cascades to trades when `applyToTrades: true`, reconciles account balances)
  - `DELETE /api/v1/instruments/:id` (validates trade references, returns 409 Conflict if in use)
- **Database Entities:** `Instrument`, `Trade`.

---

## 11. Reports, Smart Broker CSV Import & Export, and Data Portability

- **Status:** **IMPLEMENTED**
- **Purpose:** Complete data ownership, backup, historical migration, and frictionless broker tradebook import.
- **Problem Solved:** Prevents vendor lock-in, eliminates manual entry of historical broker executions, automatically aggregates raw fills into round-trip trades, computes statutory regulatory charges, and offers reversible batch imports.
- **Main User Interactions:**
  - Export filtered trades to CSV or full JSON.
  - Upload broker CSV tradebooks (Zerodha, FYERS, Angel One, Upstox, or custom).
  - Review auto-detected broker format, execution mode (FIFO fills vs completed trades), and saved column mapping.
  - Option to save customized column mappings per broker.
  - Commit import with automatic FIFO position matching and duplicate detection.
  - One-click "Undo Last Import" or historical batch undo with instant account balance recalculation.
- **Frontend Components:** [`ReportsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/ReportsPage.tsx), [`ConfirmDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/ui/ConfirmDialog.tsx).
- **Backend APIs & Services:**
  - `GET /api/v1/export/csv`
  - `GET /api/v1/export/json`
  - `POST /api/v1/export/import/preview`
  - `POST /api/v1/export/import/commit`
  - `POST /api/v1/export/import/undo`
  - `GET /api/v1/export/import/batches`
  - `GET /api/v1/export/mappings`
  - `POST /api/v1/export/mappings`
  - `AccountService.recalculateAccountBalances()`
- **Database Entities:** `Trade`, `TradingAccount`, `BrokerImportMapping`.
- **Business Rules & Calculations:**
  - Heuristic broker format detection from tradebook CSV header signatures.
  - Sequential FIFO fill matching for scale-ins and exits using `@tradevault/financial-engine`.
  - Regulatory charges computed via `IndianChargesCalculator` (exchange turnover charges, SEBI fees, stamp duty, STT/CTT, GST).
  - Duplicate check prevents importing identical executions.
  - Batch tracking via `importBatchId` enables atomic reversals.
  - Reconciles account balances authoritatively after import completion or batch undo.

---

## 12. Performance Analytics & Dashboard

- **Status:** **IMPLEMENTED**
- **Purpose:** Quantitative metrics and visual reporting.
- **Problem Solved:** Replaces subjective performance impressions with exact statistical indicators.
- **Metrics Calculated:**
  - Net Realized P&L, Gross P&L, Total Costs
  - Win Rate, Loss Rate, Profit Factor, Expectancy
  - Average Winning Trade vs Average Losing Trade
  - Peak-to-Trough Drawdown (Monetary & Percentage)
  - Current Streak, Max Consecutive Wins, Max Consecutive Losses
  - Average Holding Time in minutes
  - Rule adherence percentage
  - Cumulative equity curve
  - Performance by weekday, session, instrument, and strategy
  - P&L distribution histogram buckets
- **Frontend Components:** [`DashboardPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/DashboardPage.tsx), [`AnalyticsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AnalyticsPage.tsx).
- **Backend APIs & Services:**
  - `GET /api/v1/dashboard/stats`
  - Calculation Engine: [`calculateDashboardMetrics`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/metrics.ts)

---

## 13. FYERS Broker Integration

- **Status:** **IMPLEMENTED**
- **Purpose:** Read-only FYERS API v3 tradebook and funds synchronization with explicit user-controlled reconciliation.
- **Implemented Features:**
  - Per-user App ID/Secret configuration with AES-256-GCM encryption at rest.
  - Short-lived hashed OAuth state, daily token expiry handling, and encrypted access/refresh tokens.
  - Tradebook sync with FIFO round-trip grouping and statutory charge calculation.
  - Per-account FYERS linking and funds snapshot persistence.
  - `PENDING_REVIEW` balance adjustments when broker `Clear Balance` drifts beyond tolerance; confirm/reject workflow recalculates balances only on confirmation.
  - No order placement, modification, or cancellation.
- **CSV Alternative:** FYERS tradebook and cash-ledger imports remain available without API authorization.
- **Documentation:** See `docs/BROKER_INTEGRATIONS.md` and `docs/FYERS_INTEGRATION.md`.

---

## 14. Demo Mode & Seed Engine

- **Status:** **IMPLEMENTED**
- **Purpose:** High-fidelity simulation of realistic trading histories for product demonstration and test validation.
- **Problem Solved:** Allows users and evaluators to test all features with rich data without exposing real money or broker credentials.
- **Key Capabilities:**
  - 8 distinct trader profiles (A through H) across 5 density levels (minimal to stress).
  - Deterministic PRNG seeding (Mulberry32).
  - Generates synthetic TradingView-style SVG candlestick charts.
  - Safe demo reset script (`npm run seed:reset`) wiping only demo records.
  - Automated integrity validator (`npm run seed:validate`).
- **Frontend & CLI Components:**
  - CLI: `npm run db:seed`, `npm run seed:reset`, `npm run seed:validate`.
  - Engine: [`SetupMintSeedEngine`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/seed/seed-engine.ts).

---

## 15. Excursion Analytics & Execution Quality

- **Status:** **IMPLEMENTED**
- **Purpose:** FYERS historical candlestick-powered Maximum Favorable Excursion (MFE), Maximum Adverse Excursion (MAE), Exit Efficiency, and post-stop reversal detection.
- **Problem Solved:** Pinpoints whether stop-losses were set too tightly inside liquidity pools, trades exited prematurely before reaching full potential, or large floating gains were surrendered before closing.
- **Key Capabilities:**
  - **MFE & MAE Calculation:** Evaluates exact high/low ticks across 1-minute (and 5-minute) historical candles strictly within trade lifecycle timestamps.
  - **Exit Efficiency Rating:** Measures captured profit as a percentage of maximum favorable run.
  - **Diagnostic Badges:** Automated heuristics detect `GAVE_BACK_PROFIT`, `STOP_TOO_TIGHT_EVIDENCE`, `EXITED_EARLY`, and `HELD_INTO_REVERSAL`.
  - **Interactive Execution Quality Tab:** Recharts Scatter Plot (`maeR` vs `mfeR`) with win/loss color differentiation and hover trade inspection.
  - **Trade Detail Excursion Card:** Displays MFE, MAE, R multiples, Exit Efficiency progress bar gauge, and one-click compute/recompute button.
  - **Strategy Variant Metrics:** Variant performance buckets report Average MFE (R), Average MAE (R), and Exit Efficiency.
  - **Batch Backfill Tooling:** In-app Settings backfill trigger and CLI script (`npm run excursion:backfill`).
- **Frontend & Backend Components:**
  - Frontend: `TradeDetailPage.tsx`, `AnalyticsPage.tsx`, `StrategyVariantAnalyticsPage.tsx`, `SettingsPage.tsx`.
  - Backend: `excursion.ts` (`@tradevault/financial-engine`), `TradeCandleSnapshot` model, `/trades/:id/excursion/compute`, `/integrations/fyers/excursion-backfill`, `/analytics/excursion`.

---

## 16. Multi-Panel Performance Equity View

- **Status:** **IMPLEMENTED**
- **Purpose:** Synchronized multi-tier performance analysis integrating absolute currency curves, cumulative R-multiples, drawdown underwater profiles, strategy comparisons, forward Monte Carlo projections, and emotional/risk event markers.
- **Problem Solved:** Sizing variation and account capital changes often distort currency equity curves. This view decouples edge evaluation (in R) from capital growth (in money), while exposing historical recovery durations and future statistical dispersion cones.
- **Key Capabilities:**
  - **Synchronized Dual-Panel Layout:** Uses Recharts `syncId="setupmint-equity-sync"` to synchronize crosshair coordinates between the main equity curve and the underwater drawdown panel.
  - **Money vs R-Curve Toggle:** Switch seamlessly between Money Curve (₹/$), Cumulative-R Curve, or a synchronized dual-axis Both view.
  - **R-Coverage Indicator:** Transparently displays the percentage of trades with valid initial risk budgets included in the R calculation.
  - **Per-Strategy Overlays:** Select and overlay up to 6 distinct strategy curves simultaneously, with automated sample-size warnings (`< 30 trades`).
  - **Monte Carlo Expectancy Cone:** Projects 1,000 deterministic bootstrap simulations over 50, 100, or 200 future trades using `Mulberry32PRNG`, displaying P5, P25, P50, P75, and P95 percentile bands (strictly gated on positive edge verification).
  - **Psychological & Risk Event Markers:** Pinpoints daily loss limit breach days and high-tilt days ($\ge 61$) directly on the equity curve.
  - **Direct Trade Drilldown:** Every curve point and event marker is clickable, launching the underlying trade(s) directly in the Universal `TradeDrillDrawer`.
- **Frontend & Backend Components:**
  - Frontend: [`MultiPanelEquityCurve.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/dashboard/MultiPanelEquityCurve.tsx), [`DashboardPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/DashboardPage.tsx).
  - Backend: `GET /api/v1/dashboard/equity-curves`, `drawdown.ts`, `cumulative-r.ts`, `monte-carlo.ts`, `events.ts`.

---

## 17. Universal Trade Drill-Down System

- **Status:** **IMPLEMENTED**
- **Purpose:** Comprehensive, zero-discrepancy trade traceability across all visual surfaces in SetupMint.
- **Problem Solved:** Eliminates disconnected numbers in dashboards and reports. The user never sees a metric, chart point, table row, or distribution bar that cannot be instantly traced back to its raw trade executions.
- **Key Capabilities:**
  - **Unified Drill Descriptor Contract:** Strongly typed contract (`DrillDescriptor`: `kind: 'TRADE' | 'TRADES' | 'FILTER'`) in `@tradevault/shared` powering single-trade lookups, explicit trade sets, and dynamic filtered trade groups.
  - **Authoritative Resolver Endpoint:** `POST /api/v1/trades/drilldown` resolves any descriptor with strict user-tenant isolation, server-side pagination (capped at 200), and 30-digit Decimal aggregate reconciliation (`totalCount`, `sumNetPnL`, `avgNetPnL`, `sumRealizedR`, `avgRealizedR`, `winCount`, `lossCount`, `breakevenCount`, `winRatePercent`).
  - **Universal Drawer Component (`TradeDrillDrawer`):** Mounted globally in `AppLayout.tsx`. Features responsive design (620px right-hand drawer on desktop, bottom sheet on mobile `< 900px`), full single-trade view with attachments and action buttons, sortable multi-trade table view, and keyboard navigation (`j` / `k` for next/previous trade, `Esc` to close).
  - **URL Synchronization & Deep Linking:** Serializes active descriptors into `?drill=...` query parameters, supporting instant page reloads and shareable deep links.
  - **Ubiquitous Surface Wiring:**
    - *Dashboard:* Net P&L card, Win Rate card, Profit Factor/Expectancy card, Max Drawdown card, Daily Loss Breach alert, Performance by Instrument table, Performance by Strategy table, Daily Review Queue, and Recent Trades.
    - *Multi-Panel Equity Curve:* Equity points, drawdown points, daily loss breach markers, and high-tilt markers.
    - *Analytics:* Drawdown coordinates, P&L distribution histogram buckets, discipline score rows, emotion rows, mistake cards, weekday rows, session rows, excursion summary cards, and MAE/MFE scatter dots.
    - *What-If Simulator:* Baseline evaluable trades, mean R, net P&L, distribution bars, and simulation cell inspector.
    - *Strategy Playbooks & Analytics:* Playbook strategy cards, edge validation chips, "Trades" action button, and strategy variant closed trade counts / view trade actions.
    - *Journal Calendar:* Monthly trade execution totals, calendar day trade count badges, Daily Review dialog drawer button, and individual trade rows.
    - *Instruments:* Master instrument trade count cells and net P&L cells.
- **Frontend & Backend Components:**
  - Shared: `DrillDescriptor`, `IDrilldownAggregate`, `IDrilldownResponse` in `@tradevault/shared`.
  - Backend: [`trade-query.service.ts`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/services/trade-query.service.ts), `POST /api/v1/trades/drilldown`, `reconciliation.ts`.
  - Frontend: [`TradeDrillContext.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/context/TradeDrillContext.tsx), [`TradeDrillDrawer.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/drilldown/TradeDrillDrawer.tsx).

---

## 18. Live Open Trade Watcher & Execution Monitor

- **Status:** **IMPLEMENTED**
- **Purpose:** Real-time floating MTM, unrealized $R$-multiple, and dynamic Stop Loss / Target proximity monitoring for open discretionary trades.
- **Problem Solved:** Open positions without live tracking induce execution anxiety, delay reaction when stops are threatened, and leave traders uncertain about exact live P&L and net charges until manual close.
- **Key Capabilities:**
  - **Live Floating MTM & Statutory Charges Calculation:**
    - Real-time Gross P&L, estimated Indian statutory regulatory charges (STT, exchange turnover fees, SEBI charges, stamp duty, GST), and floating Net P&L computed using pure 30-digit `Decimal.js` math with `Decimal.ROUND_HALF_UP`.
    - Handles both `SIMPLE` and `ADVANCED` trade execution modes, currency contracts, and tick sizes.
  - **Real-Time Unrealized $R$ Multiple:**
    - Evaluates floating Net P&L relative to the trade's initial planned risk budget (`plannedRiskAmount` or `plannedStopLoss`).
  - **Stop Loss Proximity & Threat Warning System:**
    - Real-time distance to initial Stop Loss measured in both points and ticks (`(LTP - SL) / tickSize`).
    - Dynamic threat level evaluation based on remaining risk buffer:
      - `SAFE`: $> 50\%$ buffer remaining.
      - `ATTENTION`: $\le 50\%$ buffer remaining.
      - `CRITICAL`: $\le 25\%$ buffer remaining.
      - `BREACHED`: Stop loss reached or exceeded ($\le 0$ buffer remaining).
      - `NO_STOP`: Handled gracefully when no stop loss was defined.
  - **Target Proximity & Visual Journey Progress:**
    - Real-time distance to profit target in points and ticks.
    - Clamped percentage progress bar ($0\%$ to $100\%$) tracking the price journey from entry to target.
  - **Live Broker Feeds & Simulated Tick Fallback:**
    - Multi-provider architecture fetching batch quotes from FYERS Data API v3 (`/quotes?symbols=...`) using AES-256-GCM encrypted tokens.
    - Seamless fallback to deterministic micro-fluctuation simulation (`SIMULATED` provider tag) when markets are closed or broker session is unauthenticated, ensuring smooth workflow testing.
  - **Ubiquitous Visual Surfaces:**
    - **Global Watcher Banner:** Integrated into [`DashboardPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/DashboardPage.tsx) (above KPI cards) and [`TradesPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/TradesPage.tsx) (above ledger filter bar) with pulsating live beacon, auto-refresh interval selector (`Off`, `1s`, `2s`, `5s`, `10s`, `30s`), dual-view mode switcher (`Cockpit Cards` vs `Compact Table View`), aggregate open trade count, total floating Net MTM, portfolio unrealized R, and expandable position cockpits.
    - **Top-Mounted Action Cockpit & Split 2-Column Layout:** Eliminates vertical scrolling by placing high-speed execution controls (`Close 100% @ LTP`, `Book 50%`, `Lock BE`, `Adjust SL`) right beneath the symbol and MTM ticker at the top of each card. Employs a responsive split card structure with vital signs on the left and tactical strategy inspector sub-tabs (`🪜 Scaling Ladder` vs `🛡️ Giveback Radar`) on the right.
    - **Ultra-Dense Multi-Position Table View:** Single-row tabular layout displaying instrument, side, entry, LTP, floating MTM, stop buffer, target progression, giveback alerts, and instant 1-click execution actions (`Book 50%`, `Close 100%`, `Lock BE`, `⚙️ Rules`). Features fixed column width and `nowrap` typography, eliminating vertical and horizontal clipping.
    - **Single-Trade Live Execution Monitor:** Mounted directly in [`TradeDetailPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/TradeDetailPage.tsx) for open trades, featuring large monospace LTP and Net MTM readouts, dynamic color states, risk threat chips, target progress bar, and instant manual quote refresh.
    - **Lot-Aware Indian F&O Scaling:** Resolves contract lot sizes dynamically (e.g. NIFTY=65/25/50/75, BANKNIFTY=15/30, FINNIFTY=25/40, MIDCPNIFTY=50, SENSEX=10). Guaranteed whole-lot calculations prevent invalid fractional order rejections on exchange/FYERS (e.g. 130 units = 2 lots of 65; 1 lot cannot be split).
    - **Custom Scaling Ladder & Auto-Execution Engine (`LiveCustomRulesDialog.tsx`):**
      - User-configurable R-multiples for T1, T2, T3 (e.g., +1.0R, +1.5R, +2.0R, +3.0R) and custom exit ratios (30%, 50%, 70%, or custom lots).
      - User-selectable trailing actions: **True BE with Fees Protected**, **Nominal BE**, **Custom Points**, or **Trail to Previous Step Target**.
      - User-controlled **Auto-Execution Switch**: When enabled, automatically transmits partial exits to FYERS API and modifies live trailing stop losses as price milestones are hit in real time.
    - **True Breakeven Calculation Including Fees (`charges.ts`):** 30-digit precision math calculating the exact price at which Gross P&L covers all estimated brokerage, STT/CTT, exchange turnover, GST, and SEBI charges, ensuring Net P&L = ₹0 upon stop hit. Surfaced directly in 1-click **Lock BE + Fees** button and hotkey `B`.
    - **Quantitative Options Greeks Engine (`options-greeks.ts` & `LiveOptionsGreeksCard.tsx`):**
      - Real-time analytical Black-Scholes pricing and Greeks calculation for option contracts.
      - Positional Delta, Gamma, Vega, and market-hours Theta decay (₹/hour and ₹/day based on 6.25 IST trading hours).
      - Moneyness badge (`ITM`, `ATM`, `OTM`), intrinsic vs time value breakdown, and IV crush radar.
    - **Trade Stagnation & Time-Stop Radar (`stagnation.ts`):**
      - Continuous monitoring of trade holding duration, time elapsed since peak MFE, and real-time P&L velocity (₹/min and R/min).
      - Holding efficiency score (0–100%) and early time-stop warnings (`THETA_BLEEDING`, `STAGNANT_MOMENTUM_EXHAUSTED`, `GIVEBACK_ACCELERATING`) to curb capital deadweight.
    - **Portfolio-Level Risk & Correlated Exposure (`portfolio-risk.ts` & `LivePortfolioRiskBanner.tsx`):**
      - Aggregates net directional delta and directional bias across all open trades.
      - Conflicting correlated index positions radar: detects when simultaneous opposing bets (e.g. Long NIFTY CE and Long BANKNIFTY PE) neutralize delta while doubling brokerage and exchange taxes.
      - Total portfolio theta burn monitoring across multi-leg and concurrent option positions.
    - **Ultra-Fast Scalper Keyboard Hotkeys:**
      - Optional toggle for instantaneous zero-latency cockpit hotkeys:
        - `B`: Quick Lock True Breakeven + statutory fee buffer points.
        - `Space`: Execute 50% partial exit at current market LTP.
        - `K`: Open emergency Panic Kill Switch modal to flatten all open trades immediately.
    - **In-Trade Psychological Pulse Check-In (`LiveOpenTradeWatcher.tsx` & `POST /live-pulse`):**
      - Low-friction emotional check-in buttons (`😌 Calm`, `⚡ FOMO`, `⏳ Hesitant`, `💰 Greedy`, `🚨 Anxious`) allowing traders to tag their intra-trade psychological state.
      - Appends timestamped emotional pulse checkpoints to `trade.auditLog` with LTP and floating MTM snapshot for post-trade psychological review.
    - **Intra-Trade P&L Trajectory Sparklines (`LiveSparkline.tsx`):**
      - Compact SVG sparklines embedded in Cockpit Card headers and Dense Table rows showing trade MTM progression from entry through MAE, MFE, and current floating net P&L.
    - **Server-Sent Events (SSE) Streaming (`GET /trades/live/stream`):**
      - Dedicated SSE endpoint providing low-overhead server-pushed updates for active positions without polling overhead.
    - **Live Profit Giveback Meter & Leak Alerts (`LiveGivebackMeter.tsx`):** Real-time gauge monitoring peak floating MTM vs current MTM, displaying ₹/R giveback, retention percentage, and threat alert levels (`SAFE`, `WATCH`, `LEAKING`, `CRITICAL_REVERSAL`).
    - **Data Health & Freshness Guard System (`evaluateDataHealth` & `ILiveDataHealth`):**
      - Continuous per-position and global connection health monitoring tracking `provider` (`FYERS` | `SIMULATED`), `connectionState` (`LIVE` | `DELAYED` | `STALE` | `DISCONNECTED` | `MARKET_CLOSED`), `tickAgeSeconds`, `isTokenExpired`, and `tokenCountdownStr`.
      - **Stale Quote Guard:** Cards and dense table rows automatically dim, display warning outlines, and render `STALE (Xs)` badges when tick age exceeds user-configured threshold (`staleDataThresholdSeconds`, default 10s).
      - **Broker Execution Safety Interlock:** Blocks real broker orders (`POST /broker-exit`, `POST /broker-sl`, `POST /broker-ladder-step` return `400 BROKER_EXECUTION_BLOCKED`) whenever feed is simulated, token is expired, or data is stale. Journal-only recording actions remain safely enabled.
    - **Hold-to-Confirm Mis-Click Shield (`HoldToConfirmButton.tsx`):**
      - Tactile ~600ms hold requirement with animated radial and linear SVG progress ring for market orders (`Close 100%`, `Book 50%`, Panic Kill Switch).
      - Touch, mouse, and keyboard space/enter accessible with instant cancellation on pointer release.
    - **Pre-Flight Financial Outcome Preview Panel (`calculatePreFlightExecutionPreview`):**
      - Pure Decimal.js engine function previewing lot-aware exit units, runner remaining lots, gross P&L, auto statutory charges, net realized P&L, and realized R-multiple before order transmission.
      - Dynamic slippage warning alert if execution price drifts $> 0.5\%$ from rendered quote.
    - **Order Execution Lifecycle Stepper:**
      - Visual 3-step progress track (`Sending` -> `Exchange Ack (Working)` -> `Filled / Rejected`) displaying FYERS `orderId`, traded fill price, and exchange rejection messages with double-submission prevention locks.
    - **Active FYERS Live Order Execution:** 1-click True Breakeven lock, lot-aware partial exits, live trailing stop modification, and full market close with automatic pending SL orderbook cancellation.
    - **Three-Tier Card Density Hierarchy (`cardDensity`: `'glance'` | `'standard'` | `'deep'`):**
      - `Glance`: Ultra-compact, 1-glance footprint rendering symbol, side, net floating P&L with % return, unrealized R, current LTP, entry price, SL distance runway, and hold-to-confirm quick market actions.
      - `Standard`: Adds tactical price section (Classic Gauge or Unified Vertical Ladder) and Giveback Radar tabs.
      - `Deep`: Adds Options Greeks card, Stagnation radar & P&L velocity, Sparkline MFE/MAE timeline, and pulse check-in history.
      - Persisted per user in DB (`user.liveWatcherSettings.cardDensity`) and `localStorage` fallback.
    - **Deterministic Urgency vs Entry-Time Sorting (`sortMode`: `'urgency'` | `'entryTime'`):**
      - Priority sort sequence: `BREACHED` (1) > `CRITICAL` (2) > `CRITICAL_REVERSAL` / `LEAKING` (3) > `ATTENTION` / `WATCH` (4) > `SAFE` (5), with proximity to SL as secondary tie-breaker.
      - Automatically surfaces the most threatened, high-urgency positions to the top of the screen.
    - **Auto-Expansion with 60-Second Manual Collapse Immunity:**
      - High-threat positions (`BREACHED`, `CRITICAL`, `CRITICAL_REVERSAL`, `LEAKING`) auto-expand to ensure safety alerts are never overlooked.
      - Trader manual collapse is strictly respected for 60 seconds to avoid fighting user intent.
    - **Next-Action Deterministic Hint Strip (`selectNextActionHint` & `INextActionHint`):**
      - Pure financial engine evaluation recommending ONE single highest-priority operational step: Stop Breached Exit > Stop Critical Cut > Reversal Flatten > Ladder Step Met Scale Out > Profit Leaking Book 50% > Stagnation Review.
      - Single-click opens the matching pre-filled confirmation dialog with pre-flight risk preview (never executes blindly).
    - **Unified Vertical Price Ladder (`LiveUnifiedPriceLadder.tsx`):**
      - Depth of Market (DOM) style vertical price ladder displaying all key levels from highest to lowest: Targets (T1/T2/T3), Peak MFE watermark, Live LTP (pulsing indicator), True Breakeven (with statutory fee cushion), Fill Entry price, Trailed Stop Loss, and Anchored Initial Stop Loss.
      - Supports 1-click execution for met steps and 1-click True Breakeven locking directly on ladder rungs with a toggle between Classic Gauge and Vertical Ladder.
    - **Pinned Portfolio Risk & Discipline Strip (`LivePortfolioRiskBanner.tsx`):**
      - Real-time progress bar tracking day floating loss vs `maxDailyLoss` with dedicated 75% warning and 100% circuit breaker markers.
      - Total open risk capital across positions vs `maxRiskPerTradePercent`.
      - Open trades count vs `maxOpenTrades` cap.
      - Trades today count vs `maxDailyTrades` discipline cap.
    - **Tab Title & Dynamic Favicon Alert Badges:**
      - Throttled real-time updates (2.5–3s) reflecting critical trade counts and floating Net P&L (e.g. `🚨 2 CRITICAL | -₹3,200 | SetupMint`).
      - Dynamic SVG favicon with alert state badge dots (🔴 Red on critical stop threat, 🟢 Green on positive floating P&L, 🟡 Amber on active trades) that safely restores original title and icon on unmount.
    - **In-App Threat Alert Center (`LiveAlertCenterDialog.tsx`):**
      - Multi-channel synchronized threat alert management connected directly to MongoDB `AlertState`.
      - Shows active, snoozed, and cleared alerts with severity badges, trade direction, and metric telemetry.
      - Quick-snooze actions (`15m`, `30m`, `1h`) concurrently silence Telegram notifications; manual clears propagate across all devices.
    - **Watcher Layout Presets (`IWatcherLayoutPreset`):**
      - Built-in configurations: "⚡ Scalping" (1s refresh, Glance density, Vertical Ladder, Hotkeys ON), "📐 Positional" (30s refresh, Standard density, Classic Gauge, Hotkeys OFF), and "🔬 Deep Analytics" (5s refresh, Deep density, Vertical Ladder, Hotkeys ON).
      - Allows saving customized layout views to user database profile with 1-click switcher and `[P]` cycle hotkey.
    - **Interactive Hotkey Cheat Sheet & Key Hints (`HotkeyCheatSheetDialog.tsx`):**
      - Modal overlay accessible via `?` or header action detailing all rapid execution and view navigation shortcuts.
      - Visible key hint badges displayed directly on buttons (`[B]` Lock BE, `[Space]` Book 50%, `[K]` Panic Kill Switch).
    - **Pop-Out Mini Watcher Companion (Document Picture-in-Picture API):**
      - Opens an always-on-top native floating Picture-in-Picture window containing the Glance density trade monitor, next-action triggers, and live MTM via `createPortal`.
      - Graceful fallback to standalone popup window for browsers without Document PiP support.
    - **Accessibility & Cognitive Ergonomics:**
      - Screen-reader `aria-live="assertive"` regions announce critical/breached stop threats immediately; `aria-live="polite"` announces target executions.
      - Monospace tabular numerals (`font-variant-numeric: tabular-nums`) across all prices and P&L readouts preventing layout jitter.
      - Colorblind-safe iconography (🔴 `[!]`, 🟡 `[▲]`, 🟢 `[✓]`, 🛡️ `BE`) alongside colors.
    - **Post-Trade Feedback Loop & Flight Recorder Quick-Review (`TradeFlightRecorderDialog.tsx` & `generatePostTradeReviewSummary`):**
      - Automatic post-trade debrief modal offered immediately upon full position close or requested from trade row actions.
      - Pure financial engine calculations in `@tradevault/financial-engine` evaluate MFE capture efficiency, surrendered giveback P&L, execution quality grade (A+ through F with plain-English reasons), and algorithmic mistake suggestions (`SURRENDERED_PROFIT`, `STOP_LOSS_WIDENED`, `FOMO_CHASE`, `HELD_INTO_REVERSAL`).
      - Pre-fills trader emotional state from the last recorded in-trade pulse check-in, rule adherence confirmation, reflection notes, ASCII trade receipt generation to clipboard, and seamless 1-click navigation into the full Trade Journal.
    - **Intra-Trade MTM Sparkline with Emotional Pulse Checkpoints (`LiveSparkline.tsx` & `TradeDetailPage.tsx`):**
      - Plots the full chronological trade trajectory with peak MFE, lowest MAE, entry, and exit points.
      - Renders interactive emotion-coded pulse nodes (Calm, Confident, Anxious, FOMO, Greedy) along the MTM curve with hover tooltips displaying exact P&L, R, and trader notes.
      - Displays an In-Trade Emotional Pulse History timeline and identified tactical mistakes under the Psychology & Discipline Audit.
- **Frontend & Backend Components:**
  - Shared: `ILiveQuote`, `ILiveOpenTradeMetric`, `ILiveWatcherSummary`, `StopThreatLevel`, `LiveQuoteProvider`, `GivebackThreatLevel`, `ILiveGivebackMetric`, `TargetLadderStepStatus`, `ILiveTargetLadderStep`, `ILiveTargetLadder`, `ICustomLadderRuleStep`, `ICustomLadderRules`, `IOptionsGreeksResult`, `IPositionGreeksSummary`, `ITradeStagnationMetric`, `IPortfolioRiskResult`, `CardDensityLevel`, `LiveWatcherSortMode`, `LadderViewMode`, `INextActionHint`, `IWatcherLayoutPreset`, `ILiveAlertState`, `ISuggestedMistake`, `INormalizedPulseCheckIn`, `IPostTradeReviewData` in [`packages/shared/src/types.ts`](file:///Users/komal/projects/Trading%20Vault/packages/shared/src/types.ts).
  - Engine: `live-watcher.ts` (`selectNextActionHint`, `evaluateDataHealth`, `calculatePreFlightExecutionPreview`, `generatePostTradeReviewSummary`), `charges.ts`, `options-greeks.ts`, `stagnation.ts`, `portfolio-risk.ts` in [`packages/financial-engine/src/`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/).
  - Backend API: `live-watcher.service.ts`, `fyers.service.ts`, `settings.routes.ts`, `trade.routes.ts`, `GET /trades/live/alerts`, `POST /trades/live/alerts/:id/snooze`, `POST /trades/live/alerts/:id/clear`, `POST /trades/:id/broker-sl`, `POST /trades/:id/broker-exit`, `POST /trades/:id/broker-ladder-step`, `POST /trades/:id/live-pulse`, `GET /trades/live/watcher`, `GET /trades/:id/live`, `GET /trades/live/stream`.
  - Frontend: [`LiveOpenTradeWatcher.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveOpenTradeWatcher.tsx), [`TradeFlightRecorderDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/TradeFlightRecorderDialog.tsx), [`LiveAlertCenterDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveAlertCenterDialog.tsx), [`HotkeyCheatSheetDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/HotkeyCheatSheetDialog.tsx), [`LiveUnifiedPriceLadder.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveUnifiedPriceLadder.tsx), [`LiveOptionsGreeksCard.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveOptionsGreeksCard.tsx), [`LivePortfolioRiskBanner.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LivePortfolioRiskBanner.tsx), [`HoldToConfirmButton.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/HoldToConfirmButton.tsx), [`LiveSparkline.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveSparkline.tsx), [`LivePriceGauge.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LivePriceGauge.tsx), [`LiveCustomRulesDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveCustomRulesDialog.tsx), [`LiveScalingLadder.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveScalingLadder.tsx), [`LiveGivebackMeter.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/LiveGivebackMeter.tsx), [`ExecuteLadderStepDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/live/ExecuteLadderStepDialog.tsx), [`QuickCloseTradeDialog.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/trades/QuickCloseTradeDialog.tsx).

---

### Module 17: MFE Reach Funnel & Round-Trip Loss Prevention
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Traders frequently hold winning trades that reach significant profit (e.g. +1.5R to +3.0R) only to let them reverse into losses because of lack of trailing discipline or objective giveback rules.
- **Key Capabilities:**
  - **Excursion Reach Funnel:** Evaluates what proportion of trades reach $\ge +0.5R, +1.0R, +1.5R, +2.0R, +2.5R, +3.0R$ maximum favorable excursion during their lifecycle.
  - **Win Conversion Efficiency:** Calculates the percentage of trades that, having reached a given R milestone, actually close as profitable trades versus decaying into scratch or negative trades.
  - **Round-Trip Loss Quantifier:** Identifies trades that reached $\ge +1.0R$ MFE but closed at a loss ($P&L < 0$), quantifying exact total surrendered R-multiples and monetary losses in ₹.
  - **Dynamic Actionable Insights:** Surfaces specific operational recommendations (e.g. "Critical Giveback Alert: 38% of trades reaching +1.0R closed negative. Locking breakeven at +1.0R would have saved ₹42,500").
- **Frontend & Backend Components:**
  - Engine: `calculateMfeReachFunnel` in [`packages/financial-engine/src/excursion-analytics.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/excursion-analytics.ts).
  - Shared: `IMfeReachStep`, `IMfeReachFunnel` in [`packages/financial-engine/src/excursion-analytics.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/excursion-analytics.ts).
  - Frontend: Funnel breakdown and round-trip loss card mounted in [`AnalyticsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AnalyticsPage.tsx) under the Execution Quality tab.

---

### Module 18: Core Institutional Strategy Playbooks & Seeder
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Traders starting on SetupMint lack structured, institutional playbooks with pre-defined rules, variant setups, and checklists.
- **Key Capabilities:**
  - **4 Institutional Playbooks:**
    1. **Intraday Index Trend Following:** EMA alignment, BOS pullback entry, trailing stop along 15m structure.
    2. **Opening Range Breakout (ORB):** First 15m session boundary break, high volume filter, tight risk budget.
    3. **Mean Reversion Fade:** Extreme standard deviation exhaustion at liquidity sweep levels (equal highs/lows).
    4. **High-Probability Expiry Scalping:** 0DTE gamma scalp targeting Open Interest walls with strict time stops.
  - **Automated Seeding CLI:** Standalone script `npx tsx apps/api/src/scripts/seed-komal-strategies.ts` creating strategies, variants, confluences, entry/exit criteria, and psychological checklists idempotently.

---

### Module 19: Two-Way Telegram Bot & Real-Time Risk Push Alerts
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Traders cannot sit in front of browser charts all day. When away from the desk, high-risk events (critical stop threats, runaway givebacks, naked positions, daily loss breaches) require instantaneous audible alerts and emergency 1-tap mobile execution without needing to open or log in to a browser.
- **Key Capabilities:**
  - **Two-Way Interactive Telegram Webhook:** Dedicated webhook receiver (`POST /api/v1/integrations/telegram/webhook`) routing Telegram updates to `TelegramAlertService`.
  - **Interactive Inline Buttons with Live Broker Execution:**
    - `🚨 Market Exit` (`exit:<tradeId>`): Instantly closes the trade at market on FYERS and updates the message in-place.
    - `🛡️ Lock True BE` (`lock_be:<tradeId>`): Trails the resting stop loss order to the exact breakeven price covering all statutory charges.
    - `🎯 Book 50%` (`book_50:<tradeId>`): Books half the position and moves the remaining stop to breakeven.
    - `🛑 Emergency Killswitch` (`panic_prompt` / `confirm_panic`): Two-tap fail-safe flattening all open positions on the broker.
  - **Mobile Chat Commands:**
    - `/pnl`: Live floating Gross/Net P&L, unrealized R-multiple, fees, realized today, and total day P&L monospace card.
    - `/trades`: Detailed breakdown of active open trades with current LTP, distance to SL, exposure, and action buttons.
    - `/summary`: Today's session performance digest (W/L ratio, win rate %, net P&L, harvested R).
    - `/news` or `/goldnews`: Live XAUUSD (Gold) catalyst radar, upcoming US macro events, IST/UTC release times, forecasts, previous figures, and countdowns.
    - `/newsremind <minutes>`: Set custom Telegram reminder lead time on the fly directly from mobile chat (e.g. `/newsremind 15`, `/newsremind 30,60`, `/newsremind off`).
    - `/panic`: Emergency killswitch request.
    - `/help`: Command documentation.
  - **10 Configurable Alert Categories & Gold News Defense:**
    - Subscribed alerts via Settings UI: `stopThreatCritical`, `givebackLeaking`, `ladderMilestoneReached`, `dailyLossBreached`, `nakedPositionWarning`, `tokenExpiryWarning`, `tradeOpened`, `tradeClosed`, `eodSummaryDigest`, and `goldNewsReminder`.
    - **Gold (XAUUSD) Catalyst News Defense Daemon:** Background `GoldNewsAlertWorker` scanning US macro releases 24/7, sending customizable proactive reminders (`5m`, `15m`, `30m`, `45m`, `60m`, or custom minutes) + ±5m blackout alerts with inline buttons (`Live XAUUSD Chart`, `Open Trades`, `Mute 1h`, `Acknowledge`).
  - **Audible & Monospace Layout:** Strictly audible mobile notifications (`disable_notification: false`), monospace aligned tables, and visual ASCII progress bars (`[████████░░] 80%`).
- **Frontend & Backend Components:**
  - Backend API: `telegram-alert.service.ts`, `integrations.routes.ts`, `settings.routes.ts`, `live-execution-worker.service.ts`.
  - Frontend: [`SettingsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/SettingsPage.tsx) (Telegram Bot Token, Chat ID, event toggles, Test Link, and Webhook Registration).
  - Documentation: [**`docs/TELEGRAM_INTEGRATION.md`**](file:///Users/komal/projects/Trading%20Vault/docs/TELEGRAM_INTEGRATION.md).

---

### Module 20: Funded Prop Firm & Capital Challenge Suite & Global Scope Filter
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Prop firm evaluation challenges enforce strict, firm-specific daily loss limits, trailing drawdown floors, consistency meters, news trading windows, and weekend holding rules. If breached by even a single dollar or intraday spike, accounts are permanently disqualified. Traders need data-driven multi-firm rule evaluation, live distance-to-breach gauges, and a global scope filter that isolates the entire platform to evaluation accounts.
- **Key Capabilities:**
  - **Data-Driven Firm Preset Registry (`IPropFirmRuleSet`):**
    - Fully typed presets for **The5ers** (Summer Plan $149 10/5, High Stakes 8/5, Bootcamp, Hyper Growth), **FTMO** (Standard 10/5, Aggressive), **FundedNext** (Stellar 2-Step), **Funding Pips** (2-Step), **Apex Trader Funding** (50K Evaluation trailing intraday), **Topstep** (50K Combine EOD trailing), and **Custom Prop Plan**.
    - Marked with `rulesVerifiedAt` dates and official `sourceUrl` links.
  - **Global Scope Filter (`AccountScope`):**
    - Top header selector allows switching into **Prop Mode** (`scope=PROP_FIRM&firm=...`), persisted in URL search parameters.
    - Resolves server-side across all 21 API route groups via `resolveAccountScope` with strict tenant isolation and archived filtering.
  - **Pure 30-Digit Decimal.js Rule Evaluator (`evaluatePropFirmHealth`):**
    - Supports all daily loss baselines (`START_OF_DAY_BALANCE`, `START_OF_DAY_EQUITY`, `HIGHER_OF_BALANCE_EQUITY`, `PREVIOUS_EOD_EQUITY`) with timezone reset boundaries.
    - Evaluates static, trailing intraday, trailing EOD, and breakeven lock drawdown floors.
    - Evaluates consistency rules (best-day profit percentage cap), min trading days, time limits, weekend holding, news windows, missing stop loss, and lot caps.
  - **Sticky Permanent Breach Invariant:**
    - Permanent transition to `status: 'FAILED'` with `breachedAt` and `breachedRule`. Never silently recovered by later positive P&L.
  - **Prop Mode Dedicated UI/UX:**
    - Top **Prop Challenge Panel** on Dashboard displaying phase, profit target progress bar, daily loss buffer, max loss buffer, min days, days left, consistency meter, and reset countdown.
    - Click-to-drilldown on any metric directly opens `TradeDrillDrawer` for contributory trades.
    - Multi-panel equity curves with horizontal reference lines for target, max loss floor, and daily loss floor.
    - Risk calculator position capping to `min(plannedRisk, dailyBuffer, maxLossBuffer, perTradeCap)`.
    - Trade form pre-entry advisory warnings for news window, weekend hold, missing SL, and lot cap.
    - Colorblind-safe icons, tabular numerals (`fontVariantNumeric: 'tabular-nums'`), and `aria-live="assertive"` for breach status.
- **Frontend & Backend Components:**
  - Engine: [`packages/financial-engine/src/prop-firm.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/prop-firm.ts), [`prop-firm-presets.ts`](file:///Users/komal/projects/Trading%20Vault/packages/financial-engine/src/prop-firm-presets.ts).
  - Shared: `AccountScope`, `IPropFirmRuleSet`, `IPropFirmHealthSummary`, `IPropRuleEvaluation` in [`packages/shared`](file:///Users/komal/projects/Trading%20Vault/packages/shared).
  - API Routes: `GET /api/v1/accounts/prop-presets`, `GET /api/v1/accounts/prop-overview`, `GET /:id/prop-health`, `POST /:id/prop-advance-phase` in [`account.routes.ts`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/routes/account.routes.ts).
  - Frontend Context & Components: [`AccountScopeContext.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/context/AccountScopeContext.tsx), [`PropChallengePanel.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/dashboard/PropChallengePanel.tsx), [`PropFirmAccountCard.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/accounts/PropFirmAccountCard.tsx), [`AppLayout.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/AppLayout.tsx), [`AccountsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AccountsPage.tsx).

---

### Module 21: Order Execution Slippage & Fill Latency Engine
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Traders execute orders at market or on volatile momentum breakouts and frequently suffer hidden execution slippage (the spread and latency difference between planned entry/exit prices and the actual fill price). Without objective measurement, traders cannot distinguish between bad strategy edge and broker fill drag.
- **Key Capabilities:**
  - **Directional 30-Digit Decimal Math (`calculateExecutionSlippage`):**
    - Long entry: adverse when $\text{actualEntry} > \text{plannedEntry}$; favorable (price improvement) when $\text{actualEntry} < \text{plannedEntry}$.
    - Short entry: adverse when $\text{actualEntry} < \text{plannedEntry}$; favorable when $\text{actualEntry} > \text{plannedEntry}$.
    - Exit slippage: measures actual exit against planned stop loss or target with lot size and contract multiplier weighting.
  - **Monetary Drag & Percent Impact:**
    - Computes exact monetary drag in native currency ($₹/\$$) and percentage deviation.
    - Generates human-readable summary badges (e.g. `Entry adverse (+2.50 pts drag) • Exit improved (-1.00 pts saved)`).
  - **Portfolio Aggregate Metrics (`aggregateSlippageMetrics`):**
    - Calculates total cumulative slippage drag, average drag per trade, adverse vs favorable fill counts, and entry vs exit breakdowns.
  - **Visual Integration:**
    - Trade Details: Dedicated **Execution Slippage & Fill Quality** card in [`TradeDetailPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/TradeDetailPage.tsx) comparing planned vs actual fills, point delta, and monetary drag.
    - Analytics: Order Execution Slippage & Fill Quality summary card in [`AnalyticsPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/AnalyticsPage.tsx) under the Execution Quality tab.
- **Frontend & Backend Components:**
  - Engine: `packages/financial-engine/src/slippage.ts`
  - Shared: `IExecutionSlippage`, `ISlippageAggregate` in `packages/shared/src/types.ts`
  - Backend: `apps/api/src/services/instrument.service.ts`, `apps/api/src/routes/analytics.routes.ts`
  - Frontend: `TradeDetailPage.tsx`, `AnalyticsPage.tsx`

---

### Module 22: Mobile-First Sticky Bottom Navigation & Tactile Action FAB
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Mobile traders reviewing trades on phones or tablets had to repeatedly reach up to the top header hamburger menu to navigate between views, inducing excessive touch fatigue.
- **Key Capabilities:**
  - **Ergonomic Sticky Bottom Bar:** Fixed navigation pinned to the bottom of the viewport with modern frosted glassmorphism (`backdropFilter: blur(16px)`), safe-area padding (`env(safe-area-inset-bottom)`), and border divider.
  - **5 Primary Touch Targets:**
    1. `Overview` (`/`): Performance overview and equity curve.
    2. `Trades` (`/trades`): Master trade ledger.
    3. `Floating Action FAB (+) `: Elevated 48px emerald action button floating above the bar edge with responsive haptic feedback, launching the Trade Logging Modal instantly.
    4. `Journal` (`/journal`): Monthly calendar and daily reflection review.
    5. `Menu`: Direct single-tap trigger to open the off-canvas drawer for deep modules (Weekly Review, Analytics, Strategies, Risk Calculator, Accounts, Settings).
  - **Automatic Content Clearance:** Main workspace viewport automatically adds `84px` bottom padding on mobile viewports so content and action buttons are never obscured.
- **Frontend Components:**
  - [`AppLayout.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/layout/AppLayout.tsx)

---

### Module 23: Rich Markdown & Direct Clipboard Screenshot Paste for Reflections
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** End-of-day daily reflections and weekly debriefs were limited to plain multiline textareas. Traders could not format key takeaways with bold/italics, bulleted checklists, or embed chart screenshots directly into their notes.
- **Key Capabilities:**
  - **Lightweight Zero-Dependency Markdown Renderer (`MarkdownRenderer`):**
    - Headings (`#`, `##`, `###`), bold (`**text**`), italic (`*text*`), styled blockquotes (`> `), bullet lists (`- `), interactive checklists (`- [ ]`, `- [x]`), inline code (`` `code` ``), and embedded chart screenshots.
  - **Direct Clipboard Screenshot Paste (`Cmd+V` / `Ctrl+V`):**
    - Seamlessly intercepts clipboard image data, optimizes/compresses images in-browser to lightweight WebP/JPEG data URLs, and automatically embeds `![Chart Screenshot - HH:MM](dataUrl)` directly at cursor position.
  - **Drag-and-Drop Image Dropzone:**
    - Drop screenshots directly onto the reflection editor to embed them instantly.
  - **Fullscreen Image Lightbox:**
    - Click any embedded chart thumbnail in reflection notes to open a high-resolution darkroom lightbox dialog.
  - **Dual Mode (Write vs Live Preview):**
    - Tabbed toggle switcher allowing the trader to write raw markdown or inspect the formatted reflection.
- **Frontend Components:**
  - [`RichMarkdownEditor.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/components/journal/RichMarkdownEditor.tsx)
  - [`JournalCalendarPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/JournalCalendarPage.tsx)
  - [`WeeklyReviewPage.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/pages/WeeklyReviewPage.tsx)

---

### Module 24: Centralized Voice Vault & Trade Voice Reflections (`/voice-notes`)
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Spontaneous voice reflections recorded after trades were buried inside individual trade galleries with no central index, playback reel, or quick recognition indicator on the trade ledger.
- **Key Capabilities:**
  - **Dedicated Voice Vault Hub (`/voice-notes`):** Single place to search, filter (by phase, source, linked/unlinked, pinned), play (`VoiceAudioPlayer` with speed controls `1x–2x`), pin, link/unlink trades, and retry AI transcription.
  - **In-Browser Web Mic Recorder (`VoiceRecorderButton`):** Record audio directly inside `/voice-notes`, `/trades/:id`, or `/journal` and upload straight to private Cloudflare R2 (`category: 'VOICE_NOTE'`).
  - **Trade Ledger & Review Recognition:** Voice note badges and `Has Voice Note` filter on `/trades`, dedicated Voice Reflections section on `/trades/:id`, and Weekly Voice Reel on `/review/weekly`.
- **Components:** `voice-note.routes.ts`, `voice-note.service.ts`, `ai-voice-journal.service.ts`, `VoiceNotesPage.tsx`, `VoiceAudioPlayer.tsx`, `VoiceRecorderButton.tsx`.

---

### Module 25: Daily EOD Closing Voice Brief (`EOD_BRIEF`)
- **Status:** **COMPLETE & VERIFIED**
- **Problem Solved:** Traders want to record one closing audio summary after all trades are finished for the day, automatically synthesizing their session journal without manually typing into every field.
- **Key Capabilities:**
  - **Telegram `/eod` Command & Scheduled EOD Prompt:** `/eod` (`/eodvoice`, `/eodbrief`) or the scheduled `AiSchedulerWorker` prompt sends a currency-isolated recap of today's closed trades (`byCurrency`) and invites a closing voice reply.
  - **Trade-Aware Gemini Extraction & `DailyJournal` Auto-Fill:** Replying in Telegram or clicking `🌙 Record EOD Closing Brief` in `/voice-notes` or `/journal` transcribes the audio with today's actual closed trades as context and auto-fills `marketConditions`, `marketBias`, `emotionalState`, `disciplineRating`, `mistakes`, `lessonsLearned`, and `nextDayPlan` into `DailyJournal`.
  - **Currency-Isolated EOD Summary:** `GET /api/v1/voice-notes` computes `eodSummary` (total EOD briefs, streak days, today covered, `byCurrency` P&L) respecting the zero cross-currency aggregation invariant.

---

### Module 26: Full-Stack AI Trading Suite & Multi-Provider LLM Gateway
- **Status:** **COMPLETE & VERIFIED**
- **Key Capabilities:**
  - **Multi-Provider Gateway (`AiGatewayService`):** Supports Google Gemini Flash Cloud API (per-user encrypted key or server fallback) as well as 100% private local **Ollama** and **Local OpenAI-compatible** (LM Studio / vLLM) endpoints.
  - **Conversational Copilot ("Ask SetupMint"):** Interactive assistant across Web (`AppLayout`) and Telegram (`/ask`) with dynamic personalized suggestions and live open-trade management intent.
  - **Autonomous Per-Trade & Journal Intelligence:** Multimodal trade & chart analyzer (`POST /trades/:id/ai-analysis` + 1-click form auto-fill and strategy/variant auto-assignment), Daily Morning Briefing, Daily AI Coach Debrief, Weekly Review 1-click AI autofill, Quantitative Desk Advisor (`POST /analytics/ai-audit`), Edge Mining (`GET /ai/edge-mining`), and Statement OCR (`POST /ai/parse-statement`).
  - **Real-Time AI Quota Monitor:** Tracks daily requests, estimated tokens, rate limits, and per-feature breakdown in `AiUsageDaily` (`AiQuotaMonitorCard.tsx`).

---

### Module 27: MT5 / Elefin Bridge, Armed Price Alerts & Dynamic Step-Trailing Ratchet
- **Status:** **COMPLETE & VERIFIED**
- **Key Capabilities:**
  - **MT5 / Elefin Bridge:** Bidirectional webhook (`POST /integrations/mt5/webhook`) synchronizing trades, queuing remote execution & chart capture commands (`Mt5Command`), and parsing MT5 HTML/XLSX reports (`mt5-report-parser.ts`).
  - **Armed Price Alerts (`/api/v1/price-alerts` & `/alert`):** Real-time `CROSSES_ABOVE`, `CROSSES_BELOW`, and `TOUCH_EXACT` alerts evaluated by `LiveExecutionWorker` and dispatched as Telegram messages.
  - **Dynamic Step-Trailing Ratchet & Simulation Preview:** Pure Decimal.js trailing engine in `live-watcher.ts` with interactive UI tooltips and step-simulation preview in `ExecutionSettingsTab.tsx`.

---

### Module 28: Apple CarPlay Siri Voice Briefings & Hands-Free Actions (`/api/v1/carplay`)
- **Status:** **COMPLETE & VERIFIED**
- **Key Capabilities:**
  - Dedicated per-user token endpoints (`/price`, `/trades`, `/briefing`, `/active-symbols`, `/action`) formatted for iOS Siri Shortcuts and Apple CarPlay spoken playback, configured in **Settings > Telegram & Mobile** with 1-click token rotation.





