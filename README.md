# SetupMint — Professional Discretionary Trading Journal

A cloud-native, privacy-respecting trading journal application engineered for serious discretionary traders. Built with **React 19**, **Vite**, **MUI v9 + Tailwind CSS**, **Fastify v5**, **TypeScript**, **MongoDB Atlas**, and **Cloudflare R2**.

---

## 🌟 Key Features

- **Multi-Asset & Account-Driven Architecture:**
  - Indian Equities (NSE/BSE), Indian Futures & Options (NIFTY, BANKNIFTY, SENSEX, Stock F&O), MCX Commodities (Crude Oil, Natural Gas, Gold, Copper), Forex & Metals (XAUUSD, FX pairs), and Crypto.
  - Strict account-driven capabilities (`TradingAccount.profile`) with zero cross-currency aggregation (`byCurrency` breakdowns) and full **Funded Prop Firm Challenge Suite** (The5ers, FTMO, FundedNext, Funding Pips, Apex, Topstep, Custom).
- **Deterministic Financial Calculation Engine (`@tradevault/financial-engine`):**
  - Exact 30-digit decimal arithmetic via `decimal.js` (zero binary floating-point round-off errors).
  - First-In-First-Out (FIFO) multi-fill execution matching, Indian statutory fee breakdowns, MAE/MFE excursion analytics, MFE Reach Funnel, Dynamic Step-Trailing Ratchet, Multi-Target Scaling Ladders, What-If candle replay, and Mulberry32 Monte Carlo expectancy cones.
- **Voice Vault & Daily EOD Closing Voice Brief (`/voice-notes`):**
  - Centralized Voice Vault for trade-linked voice reflections and **End-of-Day Closing Voice Briefs** (`EOD_BRIEF`), captured via Browser Web Mic or Telegram voice notes (`/eod` command or scheduled EOD prompt).
  - Trade-aware AI transcription & extraction (emotional state, discipline score, market bias, mistakes, lessons, next-day plan) that auto-fills the `DailyJournal` and surfaces across `/trades`, `/journal`, and `/review/weekly`.
- **Full-Stack AI Trading Suite & Multi-Provider LLM Gateway:**
  - Conversational **"Ask SetupMint" Copilot** (Web + Telegram `/ask`), per-trade multimodal chart & thesis analyzer, Daily Morning Briefing & EOD Coach Debrief, Weekly Review 1-click AI autofill, Quantitative Desk Advisor, Edge Mining, and Statement OCR.
  - Supports **Google Gemini** (with real-time quota telemetry) as well as 100% private local **Ollama** and **OpenAI-compatible (LM Studio / vLLM)** endpoints.
- **Live Trade Surveillance, Two-Way Telegram Bot & Broker Execution:**
  - Live Open Trade Watcher (`LiveOpenTradeWatcher`) with SSE streaming, multi-target scaling ladders, Profit Giveback Radar, Armed Price Alerts, Gold (XAUUSD) Macro News Defense, and 1-click Emergency Kill Switch.
  - Two-way Telegram bot with inline tactical execution (`Exit`, `Lock BE`, `Book 50%`, `Snooze`), MT5/Elefin bridge commands (`/gold`, `/eth`, `/cockpit`, `/risk`, `/sl`, `/tp`), FYERS live API v3 sync & execution, and **Apple CarPlay Siri Voice Briefings**.
- **Visual Monthly Journal Calendar, Weekly Reviews & Automated Multi-Timeframe Charts:**
  - Scoped daily P&L heat maps, rich Markdown reflection editor with clipboard screenshot paste, synthesized Weekly Reviews with focus rule evaluation, and automated multi-timeframe SVG execution charts (`4h`, `1h`, `15m`, `5m`, `1m`) stored in private Cloudflare R2.
- **Data Portability & Automated Encrypted Cloud Backups:**
  - Full CSV/JSON export, smart broker CSV tradebook & FYERS cash-ledger import with batch undo, and unattended AES-256-GCM encrypted nightly off-site backups (`npm run backup:scheduled`).

---

## 🛠 Technology Stack

- **Monorepo:** npm workspaces (`apps/web`, `apps/api`, `packages/shared`, `packages/financial-engine`)
- **Frontend:** React 19, TypeScript, Vite, Material UI (MUI v9), Tailwind CSS, TanStack Query, React Hook Form, Zod, Recharts
- **Backend:** Node.js LTS, Fastify v5, TypeScript, Mongoose ODM, Zod, Pino structured logging
- **Database:** MongoDB Atlas cloud cluster (`mongodb+srv://`)
- **Storage:** Cloudflare R2 private bucket via S3 API (`@aws-sdk/client-s3`)
- **Testing:** Vitest, Fastify injection integration testing with isolated in-memory test mocks

---

## 🚀 Quick Start Guide

### 1. Prerequisites
- **Node.js:** v20.0.0 or higher (`node -v`)
- **npm:** v10.0.0 or higher (`npm -v`)
- **Internet Access:** Required for connecting to MongoDB Atlas and Cloudflare R2
- **MongoDB Atlas Cluster:** Dedicated free (M0) or paid Atlas cluster URI
- **Cloudflare R2 Bucket:** Private R2 bucket and S3 API credentials

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your Atlas and Cloudflare R2 credentials:

```bash
cp .env.example .env
```

Ensure the following variables are set in `.env`:
- `MONGODB_URI` — Your Atlas connection string (URL-encode special characters in password)
- `S3_ENDPOINT` — `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
- `S3_REGION` — `auto`
- `S3_BUCKET` — `setupmint`
- `S3_ACCESS_KEY_ID` — Your R2 API Token Access Key ID
- `S3_SECRET_ACCESS_KEY` — Your R2 API Token Secret Access Key

### 3. Install Dependencies
```bash
npm install
```

### 4. Seed Demo Trading Records (Optional)
Populate your Atlas journal and R2 bucket with realistic demo Indian stock, F&O, and MCX commodity trades:

```bash
npm run db:seed
```

**Demo Account Credentials:**
- **Email:** `trader@tradevault.local`
- **Password:** `TradeVault@123`

### 5. Start Development Server
Launch both the Fastify backend API (port 4000) and the Vite frontend (port 5173) concurrently:

```bash
npm run dev
```

Open your browser at **[http://localhost:5173](http://localhost:5173)** to start using SetupMint.

---

## 🧪 Testing

Execute comprehensive unit and integration test suites:

```bash
# Run standalone financial engine calculation tests (515 unit tests across 44 suites)
npm run test:engine

# Run Fastify API integration tests (64 endpoint, AI, voice, Telegram, MT5, broker, backup, and regression suites)
npm run test:api

# Run all test suites across the monorepo (108 suites)
npm run test
```

---

## 📦 Production Build

```bash
npm run build
```

This compiles:
1. `@tradevault/shared` TypeScript definitions
2. `@tradevault/financial-engine` decimal calculation library
3. `@tradevault/api` Fastify backend to `./apps/api/dist/`
4. `@tradevault/web` optimized production bundle to `./apps/web/dist/`

---

## 💾 Cloud Backups and Restoration

```bash
# Create a full backup of Atlas database collections and Cloudflare R2 screenshots
npm run db:backup

# Restore your journal from a backup archive (requires explicit confirmation)
npm run db:restore -- --yes-i-am-sure
```

---

## 📄 Licensing & Privacy

- Core application code is licensed under the **MIT License**.
- Trading data is maintained strictly within your personal MongoDB Atlas database and Cloudflare R2 bucket.
- No third-party behavioral trackers or external telemetry are present.
- For complete dependency license details, see [`docs/LICENSE_INVENTORY.md`](docs/LICENSE_INVENTORY.md).
