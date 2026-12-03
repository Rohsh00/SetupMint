# SetupMint — Application Architecture Document

## 1. Executive Architecture Summary

SetupMint is architected as a **cloud-only, privacy-focused, TypeScript monorepo**. It is engineered to persist trading records in the user's dedicated MongoDB Atlas cluster and chart screenshots in a private Cloudflare R2 bucket with zero local fallbacks.

```mermaid
graph TB
    subgraph Client["Browser UI Layer (apps/web)"]
        React["React 19 + TypeScript + Vite 6"]
        MUI["MUI v9 + Emotion + Tailwind CSS v3"]
        RQ["TanStack React Query v5 (Caching & State)"]
        RHF["React Hook Form + Zod Validation"]
        Charts["Recharts Visualizations"]
    end

    subgraph API["Backend API Layer (apps/api)"]
        Fastify["Fastify v5 Server (Port 4000)"]
        AuthMiddleware["Cookie Auth & Rate Limiting"]
        StorageProvider["Storage Provider (@aws-sdk/client-s3)"]
        Swagger["OpenAPI Swagger Documentation"]
        PinoLogger["Pino Structured Redacting Logger"]
    end

    subgraph CoreEngine["Pure Mathematical Engines (packages/)"]
        FE["@tradevault/financial-engine\n(Decimal.js 30-digit precision)"]
        Shared["@tradevault/shared\n(Types, Zod Schemas, Presets)"]
    end

    subgraph Data["Cloud Persistence & Object Storage Layer"]
        Mongoose["Mongoose ODM v8"]
        MongoDB[("MongoDB Atlas Cloud Cluster\n(mongodb+srv://)")]
        R2Storage[("Cloudflare R2 Private Bucket\n(S3-Compatible)")]
    end

    Client -->|REST API v1 / HttpOnly Session Cookie| Fastify
    Fastify --> AuthMiddleware
    Fastify --> FE
    Fastify --> Shared
    Fastify --> Mongoose
    Mongoose --> MongoDB
    Fastify --> StorageProvider
    StorageProvider --> R2Storage
    Client -.->|Bundled Client Calculations| FE
```

---

## 2. Technology Stack Breakdown

| Layer | Technologies Selected | Rationale in Codebase |
| :--- | :--- | :--- |
| **Monorepo** | npm workspaces (`apps/*`, `packages/*`) | Zero overhead, native Node.js workspace protocol without heavy monorepo build tools. |
| **Frontend Framework** | React 19 (`@types/react` 19.0.10), Vite 6, TypeScript 5.7 | Modern concurrent React features, ultra-fast HMR, sub-second cold starts. |
| **UI Design System** | Material UI (MUI v9 / `@mui/material` 9.5.0), Emotion, Tailwind CSS v3 | Polished dark/light component library combined with flexible utility classes. |
| **Client State & Cache** | TanStack Query (`@tanstack/react-query` v5.66.7) | Declarative server-state caching, automatic background refetching, and query invalidation. |
| **Form Handling** | React Hook Form (`react-hook-form` 7.54.2), `@hookform/resolvers` | Performant uncontrolled inputs with zero unnecessary re-renders. |
| **Validation** | Zod (`zod` 3.24.2) | Shared runtime schema validation across frontend and backend. |
| **Charting** | Recharts (`recharts` 2.15.1) | Declarative SVG financial charts (equity curve, P&L distributions, weekday bars). |
| **Backend Server** | Fastify v5 (`fastify` 5.2.1), TypeScript, Node.js LTS (>=20.0.0) | High-performance asynchronous HTTP server with native schema compilation. |
| **Security & Headers** | `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, `bcryptjs` | Defense-in-depth, brute-force mitigation, HttpOnly SameSite cookie handling. |
| **File Uploads** | `@fastify/multipart` (10MB limit) + `@aws-sdk/client-s3` | In-memory magic-bytes verification with direct upload to private Cloudflare R2 bucket. |
| **Database & ODM** | MongoDB Atlas, Mongoose ODM v8 | Flexible document modeling, compound indexes, and Decimal128 exact monetary storage. |
| **Financial Engine** | `decimal.js` v10.5.0 | 30-digit precision arithmetic, eliminating IEEE-754 binary floating-point round-off errors. |
| **Testing** | Vitest (`vitest` 3.0.6) | Lightning-fast test runner sharing Vite configuration, with in-memory test mocks. |

---

## 3. Frontend Architecture (`apps/web`)

### Architecture Pattern: Feature-Driven Layout with Context Providers
The frontend application bootstrap is located at [`src/main.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/main.tsx) and [`src/App.tsx`](file:///Users/komal/projects/Trading%20Vault/apps/web/src/App.tsx).

```mermaid
graph TD
    Main["main.tsx"] --> QueryProvider["QueryClientProvider"]
    QueryProvider --> AuthProvider["AuthProvider (AuthContext)"]
    AuthProvider --> ThemeProvider["CustomThemeProvider (ThemeContext + MUI ThemeProvider)"]
    ThemeProvider --> ToastProvider["ToastProvider (ToastContext)"]
    ToastProvider --> Router["BrowserRouter"]
    Router --> ProtectedRoute{"ProtectedRoute"}
    ProtectedRoute -->|Authenticated| AppLayout["AppLayout (Persistent Nav & Global Account Bar)"]
    ProtectedRoute -->|Unauthenticated| AuthPages["LoginPage / RegisterPage"]
    AppLayout --> ChildPages["Dashboard / Trades / Journal / Analytics / Strategies / Risk / Accounts / Instruments / Reports / Settings"]
```

### State Management Hierarchy
1. **Server State (TanStack Query):** Handles all asynchronous server data (`accounts`, `trades`, `dashboard-stats`, `journal-calendar`, `strategies`, `instruments`). All mutations trigger targeted query invalidation.
2. **Authentication State (`AuthContext`):** Verifies current session on mount via `api.auth.me()`. Exposes `user`, `loading`, `login()`, `register()`, and `logout()`.
3. **Theme State (`ThemeContext`):** Manages `dark`, `light`, or `system` modes. Synchronizes with MUI `createTheme` palette and persists to `localStorage`.
4. **Toast Notifications (`ToastContext`):** High-reliability custom toast notification system rendering animated notifications at the top-right of the viewport.
5. **Form State (`React Hook Form`):** Local state within forms (`TradeFormModal`, account modals, daily reviews), validated against shared Zod schemas.

---

## 4. Backend Architecture (`apps/api`)

### Fastify Architecture & Plugin System
The Fastify server is built using factory function `buildApp()` in [`src/server.ts`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/server.ts):
- **CORS Configuration:** Binds to configured origins (`config.corsOrigin`, `http://localhost:5173`, `http://127.0.0.1:5173`) with `credentials: true`.
- **Cookie Support:** Secret-signed cookie session handling using `@fastify/cookie`.
- **Global Rate Limiting:** 1,200 requests per minute globally, with tighter limits (15 requests/minute) applied to sensitive authentication routes (`/register`, `/login`).
- **Multipart Uploads:** Max file size enforced at 10MB per attachment.
- **Empty JSON Body Parser:** Custom content type parser gracefully handling empty JSON bodies for POST/DELETE requests.
- **Centralized Error Handler:** Intercepts all errors, formats structured JSON responses, logs via Pino, and sanitizes 500 errors to prevent leaking stack traces.

### Routing Hierarchy
All routes are prefixed under `/api/v1/` across **21 route groups**:
- `/api/v1/auth` -> User registration, login, logout, profile, device sessions
- `/api/v1/accounts` -> Account ledgers, capabilities, prop firm health/presets, cash flows, reconciliation
- `/api/v1/instruments` -> User-owned traded instruments and cascading contract spec updates
- `/api/v1/strategies` -> Strategy playbooks, child setup variants, and variant performance analytics
- `/api/v1/trades` -> Core trade CRUD, FIFO calculations, live watcher/SSE stream, broker execution (`FYERS`/`MT5`), auto-charts, excursion compute, AI trade analysis, bulk operations
- `/api/v1/dashboard` -> Aggregated statistics, multi-panel equity curves, and Daily AI Briefing
- `/api/v1/journal` -> Scoped monthly calendar heatmaps, daily reflections, and Daily AI Coach Debrief
- `/api/v1/voice-notes` -> Centralized Voice Vault (`/voice-notes`) for trade voice reflections and `EOD_BRIEF` closing briefs
- `/api/v1/analytics` -> Psychology, excursion, What-If simulation, pyramiding, sizing, killzones, news impact, summary, and AI Quantitative Advisor audit
- `/api/v1/risk` -> Position sizing calculator endpoint
- `/api/v1/attachments` -> Private chart screenshots (`AUTO_CHART`, uploads) and voice note (`VOICE_NOTE`) streaming
- `/api/v1/export` -> CSV/JSON exports, smart broker tradebook & cash-ledger CSV imports, saved mappings, batch undo
- `/api/v1/settings` -> Profile, risk/execution/Telegram/AI settings, Gemini connection & quota telemetry, backup runner, system status
- `/api/v1/integrations` -> FYERS OAuth/sync, Telegram two-way webhook, MT5/Elefin webhook & screenshot ingestion
- `/api/v1/integrations/market-data` -> Angel One SmartAPI historical candle fallback integration
- `/api/v1/review` -> Daily review queue, session prefill, mistake suggestions, Weekly Reviews & AI autofill
- `/api/v1/templates` -> Rule-driven trade setup templates and edge ranking
- `/api/v1/holidays` -> Exchange holiday calendars (NSE/BSE/MCX) and sync endpoints
- `/api/v1/carplay` -> Apple CarPlay / Siri Shortcuts voice briefings, active symbols, and hands-free actions
- `/api/v1/price-alerts` -> Armed price alert CRUD and real-time trigger evaluation
- `/api/v1/ai` -> Conversational "Ask SetupMint" Copilot, dynamic suggestions, Statement OCR, Edge Mining, and AI Voice Journal

### Server Background Workers & Multi-Provider AI Gateway
On startup (`apps/api/src/server.ts`), SetupMint launches **7 background workers** (with graceful `SIGINT`/`SIGTERM` shutdown):
1. `LiveExecutionWorker` — Monitors open positions, evaluates stop-threat/giveback states, armed price alerts, dynamic step-trailing ratchets, and R-milestone alerts.
2. `BrokerAutoSyncWorker` — Periodic trade/funds synchronization for connected brokers.
3. `TelegramPollingService` — Long-polling fallback for Telegram bot commands when webhook mode is inactive.
4. `TelegramCockpitTickerWorker` — Live refresh loop for pinned Telegram `/cockpit` telemetry cards.
5. `GoldNewsAlertWorker` — 24/7 XAUUSD macro catalyst calendar scanner and lead-time reminder dispatcher.
6. `AiSchedulerWorker` — Dispatches scheduled morning briefings, EOD debriefs, and **Daily EOD Closing Voice Brief** prompts.
7. `ExcursionReconciliationWorker` — Asynchronous post-exit MFE/MAE and R-left-on-table reconciliation.

All AI features route through **`AiGatewayService`** (`apps/api/src/services/ai-gateway.service.ts`), supporting:
- **Google Gemini Flash Cloud API** (per-user encrypted API key or server fallback, with daily quota & rate-limit tracking in `AiUsageDaily`).
- **Local Ollama** (`http://localhost:11434`, 100% offline/private).
- **Local OpenAI-Compatible APIs** (LM Studio, vLLM, LocalAI).

---

## 5. Database Architecture & Fail-Fast Atlas Connection

SetupMint connects exclusively to **MongoDB Atlas** using Mongoose ODM v8 in [`apps/api/src/db/connection.ts`](file:///Users/komal/projects/Trading%20Vault/apps/api/src/db/connection.ts):

```mermaid
graph TD
    Start["connectDatabase()"] --> IsTest{"Is Vitest Test?"}
    IsTest -->|Yes| TestMem["Connect to In-Memory Test Server"]
    IsTest -->|No| CheckAtlas{"Verify MONGODB_URI is Atlas (mongodb+srv:// or *.mongodb.net)"}
    
    CheckAtlas -->|Valid Atlas URI| ConnectAtlas["Single Connection Attempt (10s timeout)"]
    CheckAtlas -->|Missing or Non-Atlas| ThrowErr["Fail Fast: Throw Clear Configuration Error"]
    
    ConnectAtlas -->|Connected| ReturnURI["Connected: DB: Atlas (<host>) | Storage: R2 (<bucket>)"]
    ConnectAtlas -->|Unreachable / Timeout| ExitFatal["Log Host Only (Mask Credentials) & Exit Non-Zero"]
```

All legacy multi-stage fallback mechanisms (embedded `mongodb-memory-server`, `current_uri.txt`, process inspection, `mongod.lock`) have been completely removed from production runtime paths.

### Exact Monetary Persistence
All balances and cumulative ledger numbers in `TradingAccount` and `AccountTransaction` are stored using `mongoose.Schema.Types.Decimal128`. This guarantees that monetary amounts are persisted as exact 128-bit decimal floating points rather than IEEE-754 double floats.

---

## 6. Standalone Financial Engine (`@tradevault/financial-engine`)

The financial engine is an **independent, zero-dependency package** (apart from `decimal.js` and `@tradevault/shared`). It contains no DOM, React, or Fastify dependencies and runs identically in Node.js and the browser.

### Key Calculation Modules
1. **`pnl.ts`:** Deterministic linear gross and net P&L calculations.
2. **`fifo.ts`:** Strict FIFO queue matching for multi-fill executions (scale-ins and partial exits).
3. **`risk.ts`:** Risk budget sizing, stop-loss distance, loss per unit, lot size rounding, planned R:R, and realized R-multiples.
4. **`metrics.ts`:** Quantitative dashboard statistics: win rate, profit factor, expectancy, peak-to-trough drawdowns, consecutive streaks, and equity curves.
5. **`currency.ts`:** Strict currency conversion that refuses silent 1:1 conversions when exchange rates are unavailable.

---

## 7. Security Architecture & Threat Model

1. **HttpOnly SameSite Session Cookies:** Session tokens are stored in HttpOnly, SameSite `Lax` cookies, shielding authentication tokens from JavaScript XSS exfiltration.
2. **Strict Tenant Ownership Enforcement:** Every database query in every API route enforces `{ userId: req.user.id }`. A user can never read, modify, or delete another user's accounts, trades, or attachments.
3. **Magic-Bytes File Verification:** Attachment uploads are verified against their true binary file signatures (PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF...WEBP`), preventing malicious disguised executables from being stored.
4. **Path Traversal Protection:** Uploaded files are renamed using server-generated UUIDs (`crypto.randomUUID() + ext`). The user-provided filename is never used on the filesystem.
5. **Structured Log Redaction:** Pino logger redacts `req.headers.cookie`, `req.headers.authorization`, `req.body.password`, and `req.body.token` in all environments.
