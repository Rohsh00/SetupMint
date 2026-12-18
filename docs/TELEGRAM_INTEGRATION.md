# SetupMint — Telegram Bot & Real-Time Push Alerts Architecture

This document details the architecture, alert state machine, hysteresis rules, two-way interactive command engine, inline button callbacks, webhook security, and real-time risk alert pipeline implemented in **SetupMint** via the **Telegram Bot API**.

---

## 1. Overview & Purpose

SetupMint provides a **two-way Telegram Bot integration** engineered to give traders off-screen trade surveillance and emergency mobile execution without requiring an open browser tab:

- **Audible Off-Screen Risk Alerts:** Instant audio/haptic push alerts to the trader's mobile phone via Telegram (`disable_notification: false`) when high-risk events occur (critical stop loss threats, profit givebacks, daily loss breaches, or naked unhedged positions).
- **In-Place Live Card Telemetry:** Single persistent live message card per open trade edited in-place (throttled to 10s intervals) displaying exact floating net PnL, "If SL" loss including Indian statutory charges, price velocity, tick distance, day-loss usage, and deterministic rule hints.
- **Alert State Machine & Hysteresis:** Prevents notification spam, duplicate alerts, and rapid oscillatory flapping via distinct entry/clear hysteresis thresholds, severity escalation, persistence re-pings, snooze with escalation breaks, and re-entry gap enforcement.
- **Contextual & Guarded Inline Keyboards:** Dynamic action buttons embedded directly underneath alert messages (`🚨 Exit`, `🛡️ Lock BE`, `🎯 Book 50%`, `💤 Snooze 10m`) featuring cardVersion validation, 15-second double-tap idempotency locks, slippage protection, and true breakeven profitability checks.
- **Two-Way Chat Commands:** Direct chat commands (`/pnl`, `/trades`, `/summary`, `/panic`, `/alerts`, `/snooze`, `/mute`) returning monospace telemetry and portfolio status reports.
- **Automated Lifecycle Triggers:** Instant notifications when trades are opened, closed (marking alert states RESOLVED), or when daily market close summaries are ready.

```mermaid
flowchart TD
    subgraph Market & Engine
        Fyers[FYERS / Angel One Broker Feed] --> LiveWatcher[LiveOpenTradeWatcher]
        LiveWatcher --> RiskEngine["Risk & Threat Engine (@tradevault/financial-engine)"]
        RiskEngine --> AlertStateMachine["Alert State Machine (evaluateAlert)"]
    end

    subgraph SetupMint API
        AlertStateMachine --> TelegramService[TelegramAlertService]
        TelegramService --> MongoState[(MongoDB: alertstates & alertevents)]
        SettingsRoute[Settings & Integrations Routes]
    end

    subgraph Telegram Cloud & Mobile
        TelegramService -->|HTTPS POST sendMessage / editMessageText| TelegramAPI[Telegram Bot API]
        TelegramAPI --> MobileApp[Trader's Telegram App]
        MobileApp -->|Button Click / Chat Command| TelegramAPI
        TelegramAPI -->|HTTPS POST Webhook with Secret Token| WebhookEndpoint["/api/v1/integrations/telegram/webhook"]
        WebhookEndpoint --> TelegramUpdateAudit[(MongoDB: telegramupdateaudits)]
        TelegramUpdateAudit --> TelegramCallbackLock[(MongoDB: telegramcallbacklocks)]
        TelegramCallbackLock --> TelegramService
        TelegramService -->|Execute Broker Action| FyersService[FyersService Broker Execution]
    end
```

---

## 2. Alert State Machine & Hysteresis Architecture

All alerts pass through the pure mathematical decision engine in `@tradevault/financial-engine` (`alert-state.ts`). The API service layer persists snapshots to the `alertstates` collection and only executes broker orders or sends Telegram messages when instructed by the state machine.

### 2.1 State Lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Initial breach (SEND_NEW audible)
    ACTIVE --> ACTIVE: Flapping in hysteresis band (SKIP / EDIT_SILENT)
    ACTIVE --> ACTIVE: Escalation in severity (SEND_NEW audible)
    ACTIVE --> ACTIVE: Persistence re-ping at 2m, 5m (SEND_NEW reping)
    ACTIVE --> SNOOZED: User taps Snooze /snooze (EDIT_SILENT)
    SNOOZED --> ACTIVE: Severity escalates past snooze level
    SNOOZED --> ACTIVE: Snooze duration expires
    ACTIVE --> CLEARED: Metric recovers past clear threshold
    CLEARED --> ACTIVE: New breach after minRearmMs (SEND_NEW isRepeat=true)
    ACTIVE --> RESOLVED: Trade closed / position flattened
    CLEARED --> RESOLVED: Trade closed
    SNOOZED --> RESOLVED: Trade closed
    RESOLVED --> [*]: TTL 7 days purge
```

### 2.2 Hysteresis Thresholds & Rules

To eliminate alerting noise and notification flapping around volatile boundary prices:

1. **STOP_THREAT:**
   - **Enter CRITICAL:** Stop buffer $\le 25\%$ of initial risk corridor (or $LTP$ crosses trigger threshold). Audible `SEND_NEW`.
   - **Clear Threshold:** Stop buffer recovers $> 40\%$. State transitions to `CLEARED`.
   - **Breached:** Stop buffer $\le 0\%$. Audible `SEND_NEW`.
   - Price movement between $25\%$ and $40\%$ produces silent live-card edits (`EDIT_SILENT`) or `SKIP`, never repeat audio alerts.
2. **GIVEBACK:**
   - **Enter LEAKING:** Floating profit gives back $\ge 35\%$ from peak MFE.
   - **Clear Threshold:** Giveback falls below $25\%$.
   - **CRITICAL_REVERSAL:** Position reverses to current unrealized $R \le +0.2R$ after achieving $\ge +1.0R$ peak (canonical `RISK_AND_ALERT_THRESHOLDS` shared with `live-watcher.ts`). Clears above $+0.2R$ or upon position close.
3. **Severity Escalation:** Only upward severity escalation ($0 \to 1 \to 2 \to 3$) emits audible notifications (`SEND_NEW`). Equal or downward severity updates the existing message silently (`EDIT_SILENT`).
4. **Re-entry Enforcement (`minRearmMs`):** After a threat is `CLEARED`, a recurring breach before $180,000\text{ ms}$ (3 minutes) is suppressed (`SKIP`). Once the cooldown window passes, re-entry triggers `SEND_NEW` with `isRepeat = true` and `enterCount + 1`.
5. **Persistence Re-pings:** For unacknowledged `CRITICAL` or `BREACHED` alerts, re-pings are dispatched at 2 minutes and 5 minutes, then every 5 minutes up to a maximum of 3 re-pings (`maxRepings = 3`), then ceases.
6. **Snooze Support:** Suppresses notifications until `snoozedUntil` expires, unless severity escalates above the severity level present when snoozed.
7. **Terminal Resolution:** When a trade closes, all alert states referencing that trade transition to `RESOLVED` with a 7-day TTL index on `resolvedAt`.

---

## 3. Configuration & Webhook Security

### 3.1 Bot Credentials & Encryption at Rest
- Bot tokens are stored encrypted at rest using AES-256-GCM (`enc:v1:` envelope) via `crypto.service.ts`.
- The `User.toJSON()` serializer permanently strips `liveWatcherSettings.telegramBotToken` to prevent leakage in REST responses.
- In [`apps/api/src/server.ts`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/server.ts), bot tokens, chat IDs, and webhook secret tokens are redacted in Pino logs with `[Redacted]`.

### 3.2 Webhook Registration & Secret Verification
1. SetupMint registers the webhook with Telegram using `setWebhook`:
   - URL: `https://<api-domain>/api/v1/integrations/telegram/webhook`
   - Secret Token: SetupMint computes a deterministic secret token from `APP_SECRET` and passes `secret_token` to Telegram.
2. Every incoming webhook request is validated against the `x-telegram-bot-api-secret-token` HTTP header. Missing or invalid tokens immediately reject with `401 Unauthorized`.
3. Fastify returns `200 OK` within $<50\text{ ms}$ and asynchronously dispatches updates to prevent Telegram retry timeouts.
4. Duplicate webhook updates are discarded via a unique index on `update_id` in `TelegramUpdateAudit` with a 24-hour TTL.

---

## 4. Contextual Inline Keyboards & Execution Guards

Alert buttons are contextual and state-aware:

- **STOP_THREAT:** `🚨 Exit @~₹LTP`, `🛡️ Lock BE` (only rendered if LTP is on the profitable side of True Breakeven), `💤 Snooze 10m`, `🔄 Refresh`.
- **GIVEBACK:** `🎯 Book 50%`, `🚨 Exit @~₹LTP`, `🛡️ Trail to BE`, `💤 Snooze 10m`.
- **NAKED_POSITION:** `🚨 Exit Position`, `🔄 Refresh`.
- **CLEARED / RECOVERED:** Action buttons are stripped, leaving only `🔄 Refresh`.

### Callback Protocol & Safety Pipeline

```
Callback Data Wire Format (<= 64 bytes):
x:<tradeId>:<actionCode>:<cardVersion>:<renderLtp>
```

When a button is tapped, the following validation pipeline executes in strict sequence:

```mermaid
flowchart TD
    Tap[Trader taps button] --> ResolveUser[1. Resolve User from telegramChatId]
    ResolveUser --> CheckOpen[2. Validate Trade belongs to user and is OPEN]
    CheckOpen --> CheckVersion[3. Compare cardVersion against AlertState]
    CheckVersion -- Stale Version --> StaleMsg[answerCallbackQuery: Card outdated, refreshed]
    CheckVersion -- Valid Version --> CallbackLock[4. Acquire Idempotency Lock tradeId:action]
    CallbackLock -- Double Tap Blocked --> LockMsg[answerCallbackQuery: Action already in progress]
    CallbackLock -- Lock Acquired --> Ack[5. answerCallbackQuery: Processing on FYERS...]
    Ack --> SlippageCheck[6. Slippage Guard: |LTP - renderLtp| / renderLtp > slippageGuardPercent]
    SlippageCheck -- Exceeds Guard --> ConfirmPrompt[Edit Card with Slippage Warning & Confirm Button]
    SlippageCheck -- Within Guard --> ExecuteOrder[7. Execute Broker Action via FyersService]
    ExecuteOrder --> EditCard[8. Edit Message Text with Fill Badge & Strip Buttons]
    EditCard --> AuditLog[9. Append TELEGRAM_* to trade.auditLog and record AlertEvent]
```

1. **Card Version Verification:** If the user clicks an outdated button, SetupMint cancels execution, informs the user via `answerCallbackQuery`, and refreshes the card to the current terminal state.
2. **Double-Tap Idempotency Lock:** Double taps within 15 seconds are caught by a unique index on `TelegramCallbackLock (lockKey: ${tradeId}:${actionCode})`, ensuring exactly **one** broker order is sent.
3. **Slippage Protection:** If current market price deviates from the card's `renderLtp` by more than `slippageGuardPercent` (configurable, default `0.5%`), execution halts and prompts with a one-tap confirmation card showing the updated price.
4. **Auditability:** Every executed action updates the trade's `auditLog` with `changedBy: 'telegram'` and records execution latency in `alertevents`.

---

## 5. Institutional Monospace Alert Cards

All telemetry cards use preformatted HTML (`<pre>`) to deliver compact, aligned metrics:

```text
🔴 CRITICAL · NIFTY 24500 CE · LONG       ↩️ 2nd test in 14m
Price approaching stop loss boundary

LTP      ₹121.40   (−0.90 / 60s)
SL       ₹118.00   3.4 pts · 68 ticks
R now    −0.62R    (peak +0.40R, 11m ago)
Float    −₹2,340   net of est. fees
If SL    −₹3,610   incl. charges
Time     23m in trade · velocity −₹95/min
Day      ₹6,200 / ₹15,000 loss limit (41%)
Open risk (all trades) ₹7,100

💡 Exit now saves ₹1,270 vs stop. Downward velocity high.
```

- **Net Financial Calculations:** Floating PnL and "If SL" losses are computed using `IndianChargesCalculator` and `Decimal.js` (30 digits precision, `ROUND_HALF_UP`), reflecting true take-home amounts net of brokerage, STT, exchange turnover fees, SEBI charges, stamp duty, and GST.
- **Velocity Telemetry:** Tracks 60-second price and monetary velocity ($\Delta\text{Price}$ and $\Delta\text{₹}/\text{min}$).
- **Deterministic Rule Hints:** Derived strictly from quantitative engine indicators (ladder milestones, giveback thresholds, stagnation, tilt warnings). Zero LLM hallucinations.
- **Sound Notification Tiers:**
  - **Audible (`disable_notification: false`):** CRITICAL, BREACHED, CRITICAL_REVERSAL, DAILY_LOSS breach, NAKED_POSITION.
  - **Silent (`disable_notification: true`):** Information updates, ladder milestone notices, in-place live card telemetry edits.

---

## 6. Two-Way Interactive Commands Reference

Traders can send slash commands directly in their Telegram chat (webhook mode or `TelegramPollingService` fallback):

| Command | Category | Action & Response Card |
| :--- | :--- | :--- |
| **`/start`**, **`/help`** | Core | Displays available bot commands and the authenticated account profile. |
| **`/pnl`** | Portfolio | Monospace card with live floating gross/net P&L, unrealized R-multiple, estimated fees, realized P&L today, and overall day net P&L. |
| **`/trades`** | Portfolio | Lists all currently open positions with Entry, LTP, Floating P&L, SL distance, True Breakeven, and 1-tap inline action buttons. |
| **`/summary`** | Portfolio | Mid-session or end-of-day digest: closed trades count, win rate %, net P&L, and harvested R. |
| **`/chart [symbol]`** | Portfolio | Dispatches live chart telemetry / captures MT5 chart screenshot. |
| **`/gold`** (`/xau`), **`/eth`**, **`/btc`**, **`/us30`**, **`/nas100`** | MT5 Execution | Live quote + 1-tap execution presets (supports `buy`, `sell`, `close`, `[vol]`, `sl=...`, `tp=...`). |
| **`/trade`**, **`/cockpit`** | MT5 Execution | Multi-asset interactive cockpit with live Bid/Ask, spreads, floating P&L, and 1-tap execution buttons. |
| **`/pin`**, **`/unpin`** | MT5 Execution | Pins/unpins a live auto-refreshing Price & Position Cockpit card (`TelegramCockpitTickerWorker`). |
| **`/risk <symbol> <amt>`**, **`/prop`**, **`/drawdown`** | Risk & Prop | Computes exact lot size from risk budget or inspects live Prop Challenge buffers & drawdown floors. |
| **`/sl <price>`**, **`/tp <price>`**, **`/removetp`** | Position Defense | Modifies Stop Loss / Take Profit on active MT5/FYERS position (bare numeric price also updates SL). |
| **`/lockbe`** (`/be`, `/breakeven`), **`/close`** | Position Defense | Locks all profitable positions to True Breakeven or closes specified open positions. |
| **`/autoexecute`**, **`/ladder`**, **`/add`** (`/pyramid`), **`/limit`**, **`/stoporder`** | Execution Tools | Inspects/controls automated scaling ladders, pyramiding add-ons, and pending limit/stop orders. |
| **`/price [symbol]`** (`/quote`) | Market Data | Displays live market quote, Bid/Ask, spread, and daily range. |
| **`/alert <symbol> <price>`**, **`/alerts`** | Alerts | Arms a new `PriceAlert` or lists active, snoozed, and armed alerts (sent as standard Telegram message alerts). |
| **`/news`** (`/goldnews`), **`/newsremind <mins>`**, **`/sessions`** | Macro & Sessions | XAUUSD macro catalyst calendar, lead-time configuration, and live global trading session status. |
| **`/eod`** (`/eodvoice`, `/eodbrief`) | **Voice Vault / EOD** | Sends today's session recap card (`trades`, `W/L`, `byCurrency` P&L) and opens a prompt to reply with a **Daily EOD Closing Voice Brief** (`EOD_BRIEF`). |
| **`/coach`** (`/debrief`) | AI Coach | Generates or retrieves today's AI Coach Debrief (verdict, discipline score, strengths, leaks, tomorrow's rule). |
| **`/ask <question>`** (`/copilot`) | AI Copilot | Queries the conversational "Ask SetupMint" AI Copilot against the trader's live ledger and history. |
| **`/check`** (`/pretrade`), **`/edge`** (`/leaks`) | AI Analytics | Runs AI pre-trade guardrail checks or unsupervised Edge Mining leak analysis. |
| **`/snooze [mins]`**, **`/mute [mins]`** | Alert Control | Snoozes active position alerts (breaks on severity escalation) or mutes non-critical alerts. |
| **`/lock`**, **`/unlock`**, **`/guardrails [on\|off]`** | Discipline Lock | Restricts/enables Telegram trade placement and toggles pre-trade discipline guardrails. |
| **`/panic`**, **`/killswitch`** | Emergency | Two-step fail-safe market exit flattening ALL open positions across MT5 and FYERS. |

---

## 7. Bot Credentials & Webhook Registration Setup

### 7.1 Generating Bot Credentials
1. **Create Bot:** Message `@BotFather` on Telegram, send `/newbot`, name your bot (e.g., `MySetupMintBot`), and copy the issued **Telegram Bot Token**.
2. **Find Chat ID:** Message `@userinfobot` from your personal Telegram account and copy your numeric personal **Chat ID** *(never enter a bot's own ID, which causes Telegram `Forbidden: the bot can't send messages to the bot`)*.
3. **Save in SetupMint:**
   - Navigate to **Settings > Telegram & Mobile**.
   - Enable **Telegram Off-Screen Push Alerts**, enter your **Bot Token** and **Chat ID**, click **Test Link**, and save.

### 7.2 Registering the Two-Way Webhook
- **Webhook URL:** `https://<api-domain>/api/v1/integrations/telegram/webhook`
- **One-Click Registration:** Click **Register Webhook** in Settings. SetupMint calls `setWebhook` with `secret_token` and `allowed_updates: ['message', 'callback_query']`.
- **Polling Fallback:** When running locally without a public HTTPS tunnel, `TelegramPollingService` can poll updates directly.

---

## 8. Real-Time Alert Event Categories

Traders can selectively toggle alert event categories from **Settings > Telegram & Mobile** (all notifications are dispatched as clean Telegram messages — synthesized audio chime WAV files and soundboards have been removed):

| Event Key | Label in Settings | Description & Trigger Threshold |
| :--- | :--- | :--- |
| **`stopThreatCritical`** | Stop Threat: Critical / Breached | Fires when distance between LTP and stop loss narrows to **CRITICAL** (`bufferRatio <= 25%`) or **BREACHED** (`<= 0%`). Includes market exit and lock BE buttons. |
| **`givebackLeaking`** | Profit Giveback: Leaking Radar | Fires when an open winner gives back significant peak MFE (crossing `givebackThresholdPercent` or `CRITICAL_REVERSAL`). |
| **`ladderMilestoneReached`** | Scaling Ladder & R-Milestones | Fires when price hits multi-target scaling ladder steps (`+1.0R`, `+2.0R`, `+3.0R` runner) with inline execution buttons. |
| **`dailyLossBreached`** | Daily Loss Limit Breached | Fires at 75% warning and 100% hard breach of configured `maxDailyLoss` limit with an ASCII progress bar. |
| **`nakedPositionWarning`** | Naked Position Warning (Missing SL) | Fires when an active position has no resting stop loss order. |
| **`tokenExpiryWarning`** | Broker Daily Token Expiry Warning | Dispatched in the morning if the FYERS daily OAuth token has expired or is nearing expiration. |
| **`tradeOpened`** | Trade Opened (Execution Notification) | Dispatched immediately when a new trade is opened or synced from broker fills. |
| **`tradeClosed`** | Trade Closed (P&L & Excursion Summary) | Dispatched upon trade exit with Net P&L, Realized R-multiple, Exit Price, and Exit Reason. |
| **`eodSummaryDigest`** | End of Day Performance Digest | Automated market-close digest summarizing day's closed trades, win rate %, and net P&L. |
| **`goldNewsReminder`** | Gold (XAUUSD) Macro News Defense | Multi-stage reminders (`60m`/`15m`/custom) + release result alerts via `GoldNewsAlertWorker`. |

---

## 9. Voice Vault Reflections & Daily EOD Closing Voice Brief

SetupMint's Telegram bot connects directly to the centralized **Voice Vault (`/voice-notes`)** and **Daily Journal (`/journal`)**:

### 9.1 Trade-Linked Voice Reflections
1. **Direct Reply to Alert:** Replying with a voice note to any trade alert/execution message automatically links the recording to that exact `tradeId`.
2. **Spontaneous Fallback:** Sending a standalone voice note resolves the latest `OPEN` trade or most recently closed trade within 4 hours (or falls back to a standalone `DAILY` session note).
3. **Cloudflare R2 + AI Transcription:** Downloads the Telegram audio (`.oga`/`.ogg`), uploads to private Cloudflare R2 as `Attachment` (`category: 'VOICE_NOTE'`), transcribes via `AiVoiceJournalService`, extracts `emotionalState`, `disciplineScore`, `lessonsLearned`, and `identifiedMistakes`, links into `Trade.screenshotIds`, and logs `VOICE_REFLECTION_ATTACHED`.

### 9.2 Daily EOD Closing Voice Brief (`EOD_BRIEF`)
1. **Triggered via `/eod` or Scheduled Reminder:**
   - Send `/eod` (or `/eodvoice` / `/eodbrief`) anytime after your final trade, or receive an automated end-of-day prompt from `AiSchedulerWorker` (configurable in **Settings > Telegram & Mobile** with custom time/timezone and `onlyOnTradingDays` option).
   - The prompt displays today's trade recap (`trades`, `W/L`, currency-isolated `byCurrency` Net P&L) so you can record one closing voice summary of the entire day.
2. **Trade-Aware Transcription & `DailyJournal` Auto-Fill:**
   - Replying to the EOD prompt (or recording in `/voice-notes` / `/journal` with phase `EOD_BRIEF`) saves the audio with `recordedPhase: 'EOD_BRIEF'` and `journalDate: 'YYYY-MM-DD'`.
   - `AiVoiceJournalService` passes today's actual closed trades as context to Gemini so extracted `marketConditions`, `marketBias`, `emotionalState`, `disciplineRating`, `mistakes`, `lessonsLearned`, `nextDayPlan`, and transcript notes automatically populate that day's `DailyJournal` without overwriting existing manual reflections.
3. **Unified Voice Vault Recognition:**
   - EOD briefs appear with dedicated `🌙 EOD Brief` badges and filters in **Voice Vault (`/voice-notes`)**, **Journal Calendar (`/journal`)**, and **Weekly Review (`/review/weekly`)** with custom `VoiceAudioPlayer` playback and 1-click retry transcription.

### 9.3 Deleting the Most Recently Attached Voice Note from Telegram
- **1-Tap Inline Button (`vn_del:<id>`):** Every Telegram voice confirmation reply (Trade-attached, Pre-Trade, EOD Brief, or Daily Voice) includes a **`🗑️ Delete This Voice Note`** button.
- **Quick Command:** Send **`/deletevoice`** (or `/delvoice`, `/undovoice`) in Telegram.
- **Strict Safety Guard:** Only the user's **single most recently saved voice note (within 24 hours)** can be deleted from Telegram — removing the audio from Cloudflare R2, deleting the `Attachment`, unlinking from `Trade.screenshotIds`, and decrementing `Trade.voiceNoteCount`. Older voice notes are protected and managed exclusively inside SetupMint → Voice Vault.

---

## 10. Automated Shadow-Test Graduation, Edge-Decay & Per-Event Toggle Enforcement
- **Per-Event Notification Guards (`telegramAlertEvents`):** `TelegramAlertService.dispatchRiskAlert` and `LiveExecutionWorker` strictly enforce all per-event toggles in **Settings → Telegram & Mobile** (`givebackLeaking`, `stopThreatCritical`, `nakedPositionWarning`, `ladderMilestoneReached`, `dailyLossBreached`, `tradeOpened`, `tradeClosed`, `eodSummaryDigest`, `goldNewsReminder`, `sessionTransition`).
- **Automated Background Alerts (`ShadowAndDecaySchedulerWorker`):**
  - **Shadow-Test Graduation Alert:** Sends a one-time Telegram notification when an active Shadow-Test reaches Day 7 (`daysRemaining === 0`) or proves forward edge across 5+ live trades (`graduatedNotifiedAt` prevents duplicates).
  - **Weekly Edge-Decay Audit:** Audits armed Global / Account / Symbol rules every 7 days and alerts on Telegram only when at least one armed rule has shifted to `COOLING`, including the #1 fresh replacement rule.


