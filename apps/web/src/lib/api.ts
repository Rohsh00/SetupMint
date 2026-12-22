import type {
  DrillDescriptor,
  IDrilldownResponse,
  IEquityCurvesResponse,
  ILiveWatcherSummary,
  ILiveOpenTradeMetric,
  ICustomLadderRules,
  ILiveAlertState,
  IWeeklyReview,
  IWeeklyReviewSnapshot,
  IFocusRule,
  IFocusRuleEvaluation,
  IAiPreTradeCheckInput,
  IAiPreTradeCheckResult,
  IAiDailyBriefing,
  IBatchAiAnalyzeResult,
  IAiStrategyAudit,
  IAiWeeklySummary,
  IAiQuotaStatus,
  IPreTradeChecklistSettings,
  IPreTradeChecklistEvaluateInput,
  IPreTradeChecklistEvaluateResult,
} from '@tradevault/shared';

export function getApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) {
    return `${envUrl}/api/v1`;
  }
  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    if (hostname.endsWith('.onrender.com') || hostname.includes('setupmint')) {
      return 'https://setupmint-api.onrender.com/api/v1';
    }
  }
  return '/api/v1';
}

export const BASE_URL = getApiBaseUrl();

export class ApiError extends Error {
  code: string;
  status?: number;
  details?: any;

  constructor(message: string, code = 'API_ERROR', details?: any, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

async function request<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Dual auth token support: send Bearer token for cross-origin hosting resilience
  const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${endpoint}`, {
      ...options,
      headers,
      credentials: 'include', // sends and receives HttpOnly session cookies
    });
  } catch {
    throw new ApiError(
      'Network connection failed. Please check your internet connection or verify the server is running.',
      'NETWORK_ERROR',
      undefined,
      0
    );
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    const error = data?.error || {};
    throw new ApiError(
      error.message || 'An error occurred with your request',
      error.code || `HTTP_${response.status}`,
      error.details,
      response.status
    );
  }

  if (data.pagination !== undefined && data.data !== undefined) {
    return { data: data.data, pagination: data.pagination } as T;
  }

  return data.data !== undefined ? data.data : (data as T);
}

export const api = {
  // Auth & Session Management
  auth: {
    me: () => request<{ user: any; token?: string }>('/auth/me'),
    login: (credentials: any) =>
      request<{ user: any; token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(credentials),
      }),
    demoLogin: () =>
      request<{ user: any; token: string }>('/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    register: (details: any) =>
      request<{ user: any; token: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(details),
      }),
    requestPasswordReset: (data: { email: string }) =>
      request<{ message: string; expiresInMinutes: number }>('/auth/forgot-password/request', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    confirmPasswordReset: (data: { email: string; otp: string; newPassword: string }) =>
      request<{ success: boolean; message: string }>('/auth/forgot-password/confirm', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    forgotPassword: (data: { email: string; otp: string; newPassword: string }) =>
      request<{ success: boolean; message: string }>('/auth/forgot-password/confirm', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    logout: () => request('/auth/logout', { method: 'POST' }),
    sessions: () =>
      request<
        Array<{
          id: string;
          createdAt: string;
          lastUsedAt: string;
          userAgent?: string;
          ipAddress?: string;
          isCurrent: boolean;
        }>
      >('/auth/sessions'),
    revokeSession: (id: string) =>
      request<{ success: boolean; message: string }>(`/auth/sessions/${id}`, {
        method: 'DELETE',
      }),
    logoutAll: (includeCurrent = false) =>
      request<{ success: boolean; message: string }>('/auth/logout-all', {
        method: 'POST',
        body: JSON.stringify({ includeCurrent }),
      }),
  },

  // Accounts
  accounts: {
    list: () => request<any[]>('/accounts'),
    get: (id: string) => request<any>(`/accounts/${id}`),
    create: (account: any) =>
      request<any>('/accounts', { method: 'POST', body: JSON.stringify(account) }),
    update: (id: string, updates: any) =>
      request<any>(`/accounts/${id}`, { method: 'PUT', body: JSON.stringify(updates) }),
    deletePreview: (id: string) =>
      request<{
        accountId: string;
        accountName: string;
        status: string;
        counts: {
          trades: number;
          attachments: number;
          transactions: number;
          journals: number;
          weeklyReviews: number;
          priceAlerts: number;
          mt5Commands: number;
          fundsSnapshots: number;
        };
      }>(`/accounts/${id}/delete-preview`),
    restore: (id: string) =>
      request<{ id: string; name: string; status: string }>(`/accounts/${id}/restore`, {
        method: 'POST',
      }),
    delete: (id: string, options?: { mode?: 'archive' | 'permanent'; confirmName?: string }) => {
      const qs = new URLSearchParams();
      if (options?.mode) qs.set('mode', options.mode);
      if (options?.confirmName) qs.set('confirmName', options.confirmName);
      const query = qs.toString();
      return request<any>(`/accounts/${id}${query ? `?${query}` : ''}`, { method: 'DELETE' });
    },
    addTransaction: (id: string, tx: any) =>
      request(`/accounts/${id}/transactions`, { method: 'POST', body: JSON.stringify(tx) }),
    getTransactions: (id: string) => request<any[]>(`/accounts/${id}/transactions`),
    reconcile: (id: string) => request<any>(`/accounts/${id}/reconcile`, { method: 'POST' }),
    linkBroker: (id: string, clientId: string) =>
      request<any>(`/accounts/${id}/broker-link`, {
        method: 'POST',
        body: JSON.stringify({ clientId }),
      }),
    unlinkBroker: (id: string) =>
      request<any>(`/accounts/${id}/broker-link`, { method: 'DELETE' }),
    syncFunds: (id: string) =>
      request<any>(`/accounts/${id}/sync-funds`, { method: 'POST' }),
    pendingTransactions: (id: string) =>
      request<{ transactions: any[]; latestSnapshot: any | null }>(
        `/accounts/${id}/pending-transactions`
      ),
    confirmTransaction: (accountId: string, txId: string) =>
      request<any>(`/accounts/${accountId}/transactions/${txId}/confirm`, {
        method: 'POST',
      }),
    rejectTransaction: (accountId: string, txId: string) =>
      request<any>(`/accounts/${accountId}/transactions/${txId}/reject`, {
        method: 'POST',
      }),
    propHealth: (id: string) =>
      request<any>(`/accounts/${id}/prop-health`),
    getPropHealth: (id: string) =>
      request<any>(`/accounts/${id}/prop-health`),
    propAdvancePhase: (id: string, payload?: { targetPhase?: 'PHASE_1' | 'PHASE_2' | 'FUNDED' }) =>
      request<any>(
        `/accounts/${id}/prop-advance-phase`,
        { method: 'POST', body: JSON.stringify(payload || {}) }
      ),
    importPropTrades: (id: string, payload: { rawText: string; defaultRiskReward?: number }) =>
      request<{
        insertedCount: number;
        updatedCount: number;
        totalProcessed: number;
        trades: any[];
        balanceSummary: any;
      }>(`/accounts/${id}/prop-import-trades`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    importMt5Trades: (id: string, payload: { rawText: string; defaultRiskReward?: number }) =>
      request<{
        success?: boolean;
        insertedCount: number;
        updatedCount: number;
        totalProcessed: number;
        trades: any[];
        balanceSummary: any;
        message: string;
      }>(`/accounts/${id}/mt5-import-trades`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    fetchMt5History: (id: string) =>
      request<{
        commandId: string;
        queued: boolean;
        eaActive: boolean;
        lastActiveSecondsAgo: number | null;
        message: string;
      }>(`/accounts/${id}/mt5-fetch-history`, {
        method: 'POST',
      }),
    getMt5Status: (id: string) =>
      request<{
        eaActive: boolean;
        secondsAgo: number | null;
        accountName: string;
        broker: string;
      }>(`/accounts/${id}/mt5-status`),
    getMt5Webhook: (id: string) =>
      request<{
        accountId: string;
        hasSecret: boolean;
        secret: string | null;
        webhookUrl: string;
        screenshotUrl: string;
        updatedAt: string | null;
        eaActive?: boolean;
        secondsAgo?: number | null;
      }>(`/accounts/${id}/mt5-webhook`),
    rotateMt5Webhook: (id: string) =>
      request<{
        accountId: string;
        hasSecret: boolean;
        secret: string;
        webhookUrl: string;
        screenshotUrl: string;
        updatedAt: string;
      }>(`/accounts/${id}/mt5-webhook/rotate`, { method: 'POST' }),
    downloadMt5Ea: async (id: string): Promise<{ filename: string }> => {
      const headers = new Headers();
      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(`${BASE_URL}/accounts/${id}/mt5-ea-download`, {
        method: 'GET',
        headers,
        credentials: 'include',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new ApiError(
          errData?.error?.message || 'Failed to download MT5 Bridge EA',
          errData?.error?.code || `HTTP_${res.status}`,
          errData?.error?.details,
          res.status
        );
      }
      const disp = res.headers.get('Content-Disposition') || '';
      const match = disp.match(/filename="?([^"]+)"?/i);
      const filename = match?.[1] || 'SetupMint_MT5_Bridge.mq5';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return { filename };
    },
    updatePropLedger: (
      id: string,
      payload: {
        evaluationFeePaid?: number;
        profitSplitPct?: number;
        totalPayoutsReceived?: number;
        nextPayoutDate?: string | null;
        phase?: 'PHASE_1' | 'PHASE_2' | 'FUNDED';
      }
    ) =>
      request<any>(`/accounts/${id}/prop-ledger`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    propPresets: () =>
      request<{ success: boolean; data: any[] }>('/accounts/prop-presets'),
    propOverview: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any>(`/accounts/prop-overview${suffix}`);
    },
    propEconomicCalendar: () => request<any>('/accounts/prop-economic-calendar'),
    goldNews: () => request<any>('/accounts/gold-news'),
    propCandles: (params: {
      symbol?: string;
      resolution?: string;
      bars?: number;
      accountId?: string;
    } = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<{
        symbol: string;
        tvTicker: string;
        resolution: string;
        quote: {
          symbol: string;
          tvTicker: string;
          ltp: number;
          open: number;
          high: number;
          low: number;
          changePct: number;
          changeAbs: number;
          timestamp: string;
        } | null;
        candles: Array<{
          time: number;
          open: number;
          high: number;
          low: number;
          close: number;
          volume: number;
        }>;
        activeOverlays: Array<{
          tradeId: string;
          direction: 'LONG' | 'SHORT';
          entryPrice: number;
          stopLoss: number | null;
          target: number | null;
          quantity: number;
          entryTime?: string;
        }>;
      }>(`/accounts/prop-candles${suffix}`);
    },
  },

  // Instruments
  instruments: {
    list: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any[]>(`/instruments${suffix}`);
    },
    create: (instrument: any) =>
      request<any>('/instruments', { method: 'POST', body: JSON.stringify(instrument) }),
    previewUpdate: (id: string, updates: any) =>
      request<any>(`/instruments/${id}/preview-update`, { method: 'POST', body: JSON.stringify(updates) }),
    update: (id: string, updates: any) =>
      request<any>(`/instruments/${id}`, { method: 'PUT', body: JSON.stringify(updates) }),
    delete: (id: string) => request(`/instruments/${id}`, { method: 'DELETE' }),
  },

  // Strategies
  strategies: {
    list: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any[]>(`/strategies${suffix}`);
    },
    get: (id: string, params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any>(`/strategies/${id}${suffix}`);
    },
    create: (strategy: any) =>
      request<any>('/strategies', { method: 'POST', body: JSON.stringify(strategy) }),
    update: (id: string, updates: any) =>
      request<any>(`/strategies/${id}`, { method: 'PUT', body: JSON.stringify(updates) }),
    delete: (id: string) => request(`/strategies/${id}`, { method: 'DELETE' }),
    getAnalytics: (id: string, params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      return request<any>(`/strategies/${id}/analytics?${query.toString()}`);
    },
    aiAudit: (strategyId: string) =>
      request<IAiStrategyAudit>(`/strategies/${strategyId}/ai-audit`, { method: 'POST' }),
    seedStarters: (pack: 'GLOBAL_SMC' | 'INDIA_FNO' | 'AUTO' = 'AUTO') =>
      request<{ pack: string; createdCount: number; skippedCount: number; strategies: any[] }>(
        '/strategies/seed-starters',
        { method: 'POST', body: JSON.stringify({ pack }) }
      ),
  },

  // Trade Setup Templates
  templates: {
    list: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any[]>(`/templates${suffix}`);
    },
    get: (id: string, params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any>(`/templates/${id}${suffix}`);
    },
    create: (template: any) =>
      request<any>('/templates', { method: 'POST', body: JSON.stringify(template) }),
    update: (id: string, updates: any) =>
      request<any>(`/templates/${id}`, { method: 'PUT', body: JSON.stringify(updates) }),
    delete: (id: string) => request(`/templates/${id}`, { method: 'DELETE' }),
    toggleFavorite: (id: string) => request<any>(`/templates/${id}/favorite`, { method: 'POST' }),
    useTemplate: (id: string) => request<any>(`/templates/${id}/use`, { method: 'POST' }),
  },

  // Trades
  trades: {
    list: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      return request<{ data: any[]; pagination: any }>(`/trades?${query.toString()}`);
    },
    get: (id: string) => request<any>(`/trades/${id}`),
    create: (trade: any) =>
      request<any>('/trades', { method: 'POST', body: JSON.stringify(trade) }),
    update: (id: string, trade: any) =>
      request<any>(`/trades/${id}`, { method: 'PUT', body: JSON.stringify(trade) }),
    delete: (id: string) => request(`/trades/${id}`, { method: 'DELETE' }),
    duplicate: (id: string) =>
      request<any>(`/trades/${id}/duplicate`, { method: 'POST' }),
    markReviewed: (
      id: string,
      payload: {
        isReviewed?: boolean;
        reviewNote?: string;
        emotionBefore?: string;
        emotionAfter?: string;
        lessonsLearned?: string;
      } = { isReviewed: true }
    ) =>
      request<any>(`/trades/${id}/mark-reviewed`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    bulkTag: (tradeIds: string[], tagsToAdd: string[]) =>
      request('/trades/bulk-tag', {
        method: 'POST',
        body: JSON.stringify({ tradeIds, tagsToAdd }),
      }),
    bulkClassify: (payload: {
      tradeIds: string[];
      strategyId?: string;
      variantKey?: string;
      variantStatus?: string;
      setupAttributes?: any;
    }) =>
      request('/trades/bulk-classify', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    bulkDelete: (tradeIds: string[]) =>
      request('/trades/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ tradeIds }),
      }),
    bulkAiAnalyze: (data: { tradeIds: string[]; autoApply?: boolean; force?: boolean }) =>
      request<IBatchAiAnalyzeResult>('/trades/bulk-ai-analyze', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    getLiveWatcher: (accountIdOrParams?: string | Record<string, any>) => {
      const params = new URLSearchParams();
      if (typeof accountIdOrParams === 'string') {
        if (accountIdOrParams && accountIdOrParams !== 'ALL') params.set('accountId', accountIdOrParams);
      } else if (accountIdOrParams && typeof accountIdOrParams === 'object') {
        for (const [k, v] of Object.entries(accountIdOrParams)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<ILiveWatcherSummary>(`/trades/live/watcher${query}`);
    },
    getLiveQuotes: (symbols?: string | string[]) => {
      const symList = Array.isArray(symbols) ? symbols.join(',') : symbols;
      const query = symList ? `?symbols=${encodeURIComponent(symList)}` : '';
      return request<Record<string, {
        symbol: string;
        ltp: number;
        bid: number;
        ask: number;
        spread?: number;
        high?: number;
        low?: number;
        open?: number;
        change?: number;
        changePct?: number;
        provider: string;
        timestamp: string;
      }>>(`/trades/live/quotes${query}`);
    },
    getLiveAlerts: (paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<ILiveAlertState[]>(`/trades/live/alerts${query}`);
    },
    snoozeLiveAlert: (id: string, durationMinutes?: number) =>
      request<{ id: string; state: string; snoozedUntil: string }>(`/trades/live/alerts/${id}/snooze`, {
        method: 'POST',
        body: JSON.stringify({ durationMinutes }),
      }),
    clearLiveAlert: (id: string) =>
      request<{ id: string; state: string; clearedAt: string }>(`/trades/live/alerts/${id}/clear`, {
        method: 'POST',
      }),
    getLiveMetric: (id: string) =>
      request<ILiveOpenTradeMetric>(`/trades/${id}/live`),
    getLadderRules: (id: string) =>
      request<ICustomLadderRules | null>(`/trades/${id}/ladder-rules`),
    updateLadderRules: (id: string, rules: ICustomLadderRules) =>
      request<ICustomLadderRules>(`/trades/${id}/ladder-rules`, {
        method: 'PUT',
        body: JSON.stringify(rules),
      }),
    recordLivePulse: (id: string, emotion: string, notes?: string) =>
      request<any>(`/trades/${id}/live-pulse`, {
        method: 'POST',
        body: JSON.stringify({ emotion, notes }),
      }),
    computeExcursion: (id: string, options?: { provider?: 'AUTO' | 'ANGEL_ONE'; forceRefetch?: boolean }) =>
      request<any>(`/trades/${id}/excursion/compute`, {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }),
    generateChart: (
      id: string,
      optionsOrForce?:
        | boolean
        | {
            force?: boolean;
            provider?: 'AUTO' | 'ANGEL_ONE';
            resolutions?: string[];
            paddingBefore?: number;
            paddingAfter?: number;
          },
      legacyProvider?: 'AUTO' | 'ANGEL_ONE'
    ) => {
      let body: Record<string, any> = {};
      if (typeof optionsOrForce === 'boolean') {
        body = { force: optionsOrForce, provider: legacyProvider };
      } else if (optionsOrForce) {
        body = optionsOrForce;
      }
      return request<any>(`/trades/${id}/chart/generate`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    detectStopMoves: (id: string, manualModifications?: any[]) =>
      request<any>(`/trades/${id}/stop-moves/detect`, {
        method: 'POST',
        body: JSON.stringify({ manualModifications }),
      }),
    getStopMoves: (id: string) =>
      request<any>(`/trades/${id}/stop-moves`),
    autoClassify: (id: string) =>
      request<any>(`/trades/${id}/auto-classify`, {
        method: 'POST',
      }),
    autoClassifyBatch: (tradeIds: string[]) =>
      request<any>('/trades/auto-classify-batch', {
        method: 'POST',
        body: JSON.stringify({ tradeIds }),
      }),
    analyzeAi: (id: string, options?: { force?: boolean; autoApply?: boolean }) =>
      request<{ success: boolean; data: import('@tradevault/shared').ITradeAiAnalysis }>(`/trades/${id}/ai-analysis`, {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }),
    applyAiDetails: (id: string) =>
      request<{ success: boolean; data: any }>(`/trades/${id}/ai-apply`, {
        method: 'POST',
      }),
    getInteractiveCandles: (
      id: string,
      params?: {
        resolution?: string;
        from?: string | number;
        to?: string | number;
        preloadBefore?: number;
        preloadAfter?: number;
        force?: boolean;
      }
    ) => {
      const query = new URLSearchParams();
      if (params) {
        for (const [key, val] of Object.entries(params)) {
          if (val !== undefined && val !== null && val !== '') {
            query.set(key, String(val));
          }
        }
      }
      return request<{
        trade: any;
        candles: Array<{
          time: number;
          open: number;
          high: number;
          low: number;
          close: number;
          volume: number;
        }>;
        resolution: string;
        provider: string;
        isUnderlyingFallback: boolean;
        symbol: string;
        firstTime: number | null;
        lastTime: number | null;
      }>(`/trades/${id}/interactive-candles?${query.toString()}`);
    },
    drilldown: (payload: { descriptor: DrillDescriptor; limit?: number }) =>
      request<IDrilldownResponse>('/trades/drilldown', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    liveBrokerSl: (
      id: string,
      payload: { stopPrice: number; executeBroker?: boolean; idempotencyKey?: string }
    ) =>
      request<{
        trade: any;
        brokerResult: {
          executedOnBroker: boolean;
          action?: string;
          orderId?: string;
          message?: string;
          details?: any;
        };
      }>(`/trades/${id}/broker-sl`, {
        method: 'POST',
        headers: payload.idempotencyKey ? { 'X-Idempotency-Key': payload.idempotencyKey } : undefined,
        body: JSON.stringify(payload),
      }),
    liveBrokerExit: (
      id: string,
      payload: {
        quantity: number;
        exitPrice?: number;
        isFullClose?: boolean;
        executeBroker?: boolean;
        idempotencyKey?: string;
      }
    ) =>
      request<{
        trade: any;
        brokerResult: {
          executedOnBroker: boolean;
          action?: string;
          orderId?: string;
          message?: string;
          details?: any;
        };
        slippagePoints?: number;
      }>(`/trades/${id}/broker-exit`, {
        method: 'POST',
        headers: payload.idempotencyKey ? { 'X-Idempotency-Key': payload.idempotencyKey } : undefined,
        body: JSON.stringify(payload),
      }),
    liveBrokerLadderStep: (
      id: string,
      payload: {
        targetIndex: number;
        label: string;
        exitQty: number;
        exitPrice?: number;
        newStopLoss?: number;
        executeBroker?: boolean;
        reason?: string;
        idempotencyKey?: string;
      }
    ) =>
      request<{
        trade: any;
        brokerExitResult: {
          executedOnBroker: boolean;
          action?: string;
          orderId?: string;
          message?: string;
        };
        brokerSlResult: {
          executedOnBroker: boolean;
          action?: string;
          orderId?: string;
          message?: string;
          warning?: boolean;
        };
        slippagePoints?: number;
      }>(`/trades/${id}/broker-ladder-step`, {
        method: 'POST',
        headers: payload.idempotencyKey ? { 'X-Idempotency-Key': payload.idempotencyKey } : undefined,
        body: JSON.stringify(payload),
      }),
    captureMt5Screenshot: (id: string) =>
      request<{
        success: boolean;
        queued: boolean;
        commandId: string;
        eaActive: boolean;
        lastActiveSecondsAgo: number | null;
        message: string;
      }>(`/trades/${id}/mt5-capture-screenshot`, {
        method: 'POST',
      }),
  },

  // Dashboard
  dashboard: {
    stats: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      return request<any>(`/dashboard/stats?${query.toString()}`);
    },
    equityCurves: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      return request<IEquityCurvesResponse>(`/dashboard/equity-curves?${query.toString()}`);
    },
    aiBriefing: (paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<IAiDailyBriefing>(`/dashboard/ai-briefing${qs ? `?${qs}` : ''}`);
    },
    regenerateAiBriefing: (body?: { date?: string }) =>
      request<IAiDailyBriefing>('/dashboard/ai-briefing', { method: 'POST', body: JSON.stringify(body || {}) }),
  },

  // Journal
  journal: {
    calendar: (yearMonth?: string, accountIdOrParams?: string | Record<string, any>) => {
      const params = new URLSearchParams();
      if (yearMonth) params.set('yearMonth', yearMonth);
      if (typeof accountIdOrParams === 'string') {
        if (accountIdOrParams && accountIdOrParams !== 'ALL') params.set('accountId', accountIdOrParams);
      } else if (accountIdOrParams && typeof accountIdOrParams === 'object') {
        for (const [k, v] of Object.entries(accountIdOrParams)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<{ yearMonth: string; days: any[] }>(`/journal/calendar${query}`);
    },
    getDay: (date: string, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<any>(`/journal/${date}${query}`);
    },
    saveDay: (date: string, review: any, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<any>(`/journal/${date}${query}`, { method: 'POST', body: JSON.stringify(review) });
    },
    deleteDay: (date: string, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<any>(`/journal/${date}${query}`, { method: 'DELETE' });
    },
    aiWrite: (input: {
      text: string;
      action: import('@tradevault/shared').JournalAiWriteAction;
      context?: { date?: string; field?: string; symbol?: string };
    }) =>
      request<import('@tradevault/shared').IJournalAiWriteResult>('/journal/ai-write', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    generateAiDebrief: (date: string, force = false, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (force) params.set('force', 'true');
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<any>(`/journal/${date}/ai-debrief${query}`, { method: 'POST' });
    },
    getAiDebrief: (date: string, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<any>(`/journal/${date}/ai-debrief${query}`);
    },
  },

  // Analytics
  analytics: {
    psychology: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val) query.set(key, String(val));
      }
      return request<any>(`/analytics/psychology?${query.toString()}`);
    },
    excursion: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/excursion?${query.toString()}`);
    },
    whatIf: (params: Record<string, any> = {}) => {
      return request<any>('/analytics/what-if', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    },
    pyramiding: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/pyramiding?${query.toString()}`);
    },
    sizing: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/sizing?${query.toString()}`);
    },
    killZones: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/killzones?${query.toString()}`);
    },
    newsImpact: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/news-impact?${query.toString()}`);
    },
    summary: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') query.set(key, String(val));
      }
      return request<any>(`/analytics/summary?${query.toString()}`);
    },
    aiAudit: (body: Record<string, any> = {}) =>
      request<any>('/analytics/ai-audit', { method: 'POST', body: JSON.stringify(body) }),
  },

  // Risk Calculator & Pre-Trade Execution Checklist
  risk: {
    calculate: (params: any) =>
      request<any>('/risk/calculate', { method: 'POST', body: JSON.stringify(params) }),
    aiPreTradeCheck: (params: IAiPreTradeCheckInput) =>
      request<IAiPreTradeCheckResult>('/risk/ai-pretrade-check', { method: 'POST', body: JSON.stringify(params) }),
    getPreTradeChecklistConfig: () =>
      request<IPreTradeChecklistSettings>('/risk/pretrade-checklist/config'),
    updatePreTradeChecklistConfig: (config: Partial<IPreTradeChecklistSettings>) =>
      request<IPreTradeChecklistSettings>('/risk/pretrade-checklist/config', {
        method: 'PUT',
        body: JSON.stringify(config),
      }),
    evaluatePreTradeChecklist: (params: IPreTradeChecklistEvaluateInput) =>
      request<IPreTradeChecklistEvaluateResult>('/risk/pretrade-checklist/evaluate', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
  },

  // Attachments
  attachments: {
    upload: (
      tradeId: string,
      file: File,
      meta?: { category?: string; caption?: string; timeframe?: string; chartTimestamp?: string }
    ) => {
      const formData = new FormData();
      formData.append('file', file);
      if (meta?.category) formData.append('category', meta.category);
      if (meta?.caption) formData.append('caption', meta.caption);
      if (meta?.timeframe) formData.append('timeframe', meta.timeframe);
      if (meta?.chartTimestamp) formData.append('chartTimestamp', meta.chartTimestamp);
      return request<any>(`/attachments/trades/${tradeId}/upload`, {
        method: 'POST',
        body: formData,
      });
    },
    listForTrade: (tradeId: string) => request<any[]>(`/attachments/trades/${tradeId}`),
    update: (id: string, updates: { category?: string; caption?: string; timeframe?: string }) =>
      request<any>(`/attachments/${id}`, { method: 'PUT', body: JSON.stringify(updates) }),
    downloadUrl: (id: string) => {
      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      const url = `${BASE_URL}/attachments/${id}/download`;
      return token ? `${url}?token=${encodeURIComponent(token)}` : url;
    },
    resolveAttachmentUrl: (
      attOrUrl?: string | { id?: string; _id?: string; downloadUrl?: string; url?: string } | null
    ): string => {
      if (!attOrUrl) return '';

      let rawUrl = '';
      if (typeof attOrUrl === 'string') {
        rawUrl = attOrUrl;
      } else {
        const id = attOrUrl.id || (attOrUrl as any)._id;
        rawUrl = attOrUrl.downloadUrl || attOrUrl.url || (id ? `${BASE_URL}/attachments/${id}/download` : '');
      }

      if (!rawUrl) return '';

      // Local staged blob: or data: URIs don't need token or API prefixing
      if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) {
        return rawUrl;
      }

      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      const tokenQuery = token ? `token=${encodeURIComponent(token)}` : '';

      // Normalize relative /api/v1 paths to the configured API BASE_URL
      let finalUrl = rawUrl;
      if (finalUrl.startsWith('/api/v1')) {
        finalUrl = `${BASE_URL}${finalUrl.slice('/api/v1'.length)}`;
      } else if (finalUrl.startsWith('/') && !finalUrl.startsWith('//')) {
        finalUrl = `${BASE_URL}${finalUrl}`;
      }

      // Append auth token query param for cross-origin media rendering (<img> tags do not send Authorization headers)
      if (tokenQuery && !finalUrl.includes('token=')) {
        finalUrl += (finalUrl.includes('?') ? '&' : '?') + tokenQuery;
      }

      return finalUrl;
    },
    delete: (id: string) => request(`/attachments/${id}`, { method: 'DELETE' }),
  },

  // Export & Import
  exportImport: {
    csvUrl: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      if (token) query.set('token', token);
      for (const [key, val] of Object.entries(params)) {
        if (val) query.set(key, String(val));
      }
      return `${BASE_URL}/export/csv?${query.toString()}`;
    },
    jsonUrl: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      if (token) query.set('token', token);
      for (const [key, val] of Object.entries(params)) {
        if (val) query.set(key, String(val));
      }
      return `${BASE_URL}/export/json?${query.toString()}`;
    },
    previewCsv: (
      input: File | string,
      options: { importKind?: 'TRADES' | 'CASH_FLOWS'; accountId?: string; broker?: string } = {}
    ) => {
      const query = new URLSearchParams();
      if (options.importKind) query.set('importKind', options.importKind);
      if (options.accountId) query.set('accountId', options.accountId);
      if (options.broker) query.set('broker', options.broker);
      const suffix = query.toString() ? `?${query.toString()}` : '';

      if (typeof input === 'string') {
        return request<any>(`/export/import/preview${suffix}`, {
          method: 'POST',
          body: JSON.stringify({
            csvText: input,
            importKind: options.importKind,
            accountId: options.accountId,
            broker: options.broker,
          }),
        });
      }
      const formData = new FormData();
      formData.append('file', input);
      return request<any>(`/export/import/preview${suffix}`, {
        method: 'POST',
        body: formData,
      });
    },
    commitImport: (payload: {
      accountId: string;
      rows: any[];
      mapping: any;
      broker?: string;
      saveMapping?: boolean;
      importKind?: 'TRADES' | 'CASH_FLOWS';
    }) =>
      request<any>('/export/import/commit', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    undoImport: (batchId?: string) =>
      request<any>('/export/import/undo', {
        method: 'POST',
        body: JSON.stringify({ batchId }),
      }),
    getBatches: (params: Record<string, any> = {}) => {
      const query = new URLSearchParams();
      for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== '') {
          query.set(key, String(val));
        }
      }
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<any>(`/export/import/batches${suffix}`);
    },
    getMappings: () => request<any>('/export/mappings'),
    saveMapping: (data: { broker: string; name?: string; mapping: any }) =>
      request<any>('/export/mappings', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },

  // Settings
  settings: {
    getProfile: () => request<any>('/settings/profile'),
    updateProfile: (profile: any) =>
      request<any>('/settings/profile', { method: 'PUT', body: JSON.stringify(profile) }),
    changePassword: (data: any) =>
      request('/settings/change-password', { method: 'POST', body: JSON.stringify(data) }),
    systemStatus: () => request<any>('/settings/system-status'),
    runBackup: () => request<any>('/settings/run-backup', { method: 'POST' }),
    deleteAccount: (data: { password: string; confirmText: string }) =>
      request<{ success: boolean; message: string }>('/settings/account', {
        method: 'DELETE',
        body: JSON.stringify(data),
      }),
    testTelegram: (data: { botToken?: string; chatId?: string }) =>
      request<any>('/settings/test-telegram', { method: 'POST', body: JSON.stringify(data) }),
    detectTelegramChatId: (data?: { botToken?: string }) =>
      request<{
        chatId: string;
        chatType: string;
        username?: string;
        firstName?: string;
        botUsername?: string;
      }>('/settings/telegram/detect-chat-id', {
        method: 'POST',
        body: JSON.stringify(data || {}),
      }),
    registerTelegramWebhook: (data: { botToken: string; webhookUrl: string }) =>
      request<any>('/settings/register-telegram-webhook', { method: 'POST', body: JSON.stringify(data) }),
    sampleTelegramAlert: () =>
      request<any>('/settings/sample-alert', { method: 'POST' }),
    testGoldNewsAlert: () =>
      request<any>('/settings/test-gold-news-alert', { method: 'POST' }),
    testGoldNewsResultAlert: () =>
      request<any>('/settings/test-gold-news-result-alert', { method: 'POST' }),
    testSessionAlert: () =>
      request<any>('/settings/test-session-alert', { method: 'POST' }),
    testGemini: (data?: { apiKey?: string; model?: string }) =>
      request<any>('/settings/test-gemini', { method: 'POST', body: JSON.stringify(data || {}) }),
    getAiQuota: () =>
      request<{ success: boolean; data: IAiQuotaStatus }>('/settings/ai-quota'),
    updateAiQuotaLimits: (data: { dailyLimit?: number; minuteLimit?: number; tier?: string }) =>
      request<{ success: boolean; data: IAiQuotaStatus }>('/settings/ai-quota-limits', {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
  },

  // Onboarding
  onboarding: {
    complete: (payload: {
      account?: {
        accountId?: string;
        name: string;
        broker: string;
        accountType: string;
        baseCurrency: string;
        initialBalance: number;
        propFirmPresetKey?: string;
        propFirmCustom?: {
          firm?: string;
          planName?: string;
          dailyLossLimitPercent?: number;
          maxLossLimitPercent?: number;
          targetProfitPercent?: number;
          minTradingDays?: number;
        };
      };
      riskProfile?: 'CONSERVATIVE' | 'STANDARD' | 'AGGRESSIVE';
      checklistPreset?: import('@tradevault/shared').ChecklistPresetKey | 'NONE';
      checklistEnforcementMode?: 'OFF' | 'ADVISORY' | 'STRICT';
      seedStarterPlaybooks?: boolean;
      playbookPack?: 'GLOBAL_SMC' | 'INDIA_FNO' | 'AUTO';
    }) =>
      request<{
        onboarding: any;
        account: any;
        seededStrategiesCount: number;
        seededPack: string | null;
      }>('/onboarding/complete', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    updateState: (payload: {
      completed?: boolean;
      skipped?: boolean;
      needsWelcomeWizard?: boolean;
      quickStartDismissed?: boolean;
    }) =>
      request<{ onboarding: any }>('/onboarding/state', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
  },

  // Review Queue & Mistake Detection
  review: {
    queue: (paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<any>(`/review/queue${qs ? `?${qs}` : ''}`);
    },
    prefill: (date: string, paramsObj?: Record<string, any>) => {
      const params = new URLSearchParams();
      if (paramsObj) {
        for (const [k, v] of Object.entries(paramsObj)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<any>(`/review/prefill/${date}${qs ? `?${qs}` : ''}`);
    },
    suggestMistakes: (tradeId: string) => request<any>(`/review/suggest-mistakes/${tradeId}`),
    getWeekly: (week?: string, accountIdOrParams?: string | Record<string, any>) => {
      const params = new URLSearchParams();
      if (week) params.set('week', week);
      if (typeof accountIdOrParams === 'string') {
        if (accountIdOrParams) params.set('accountId', accountIdOrParams);
      } else if (accountIdOrParams && typeof accountIdOrParams === 'object') {
        for (const [k, v] of Object.entries(accountIdOrParams)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<{
        id?: string;
        week?: string;
        startDate?: string;
        endDate?: string;
        accountId?: string | null;
        currency?: string;
        status?: 'DRAFT' | 'FINALIZED';
        notes?: string;
        focusRule?: IFocusRule | null;
        generatedAt?: string;
        updatedAt?: string;
        voiceNotes?: any[];
        review?: IWeeklyReview | null;
        snapshot: IWeeklyReviewSnapshot;
        previousFocusRule: IFocusRule | null;
        previousFocusEvaluation: IFocusRuleEvaluation | null;
      }>(`/review/weekly${qs ? `?${qs}` : ''}`);
    },
    saveWeekly: (
      week: string,
      payload: {
        focusRule?: IFocusRule;
        notes?: string;
        status?: 'DRAFT' | 'FINALIZED';
        followedLastRule?: boolean | null;
      },
      accountIdOrParams?: string | Record<string, any>
    ) => {
      const params = new URLSearchParams();
      if (typeof accountIdOrParams === 'string') {
        if (accountIdOrParams) params.set('accountId', accountIdOrParams);
      } else if (accountIdOrParams && typeof accountIdOrParams === 'object') {
        for (const [k, v] of Object.entries(accountIdOrParams)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<IWeeklyReview>(`/review/weekly/${week}${qs ? `?${qs}` : ''}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    listWeekly: (accountIdOrParams?: string | Record<string, any>) => {
      const params = new URLSearchParams();
      if (typeof accountIdOrParams === 'string') {
        if (accountIdOrParams) params.set('accountId', accountIdOrParams);
      } else if (accountIdOrParams && typeof accountIdOrParams === 'object') {
        for (const [k, v] of Object.entries(accountIdOrParams)) {
          if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        }
      }
      const qs = params.toString();
      return request<IWeeklyReview[]>(`/review/weekly${qs ? `?${qs}` : ''}`);
    },
    getWeeklyAiSummary: (week: string, accountId?: string) => {
      const qs = accountId && accountId !== 'ALL' ? `?accountId=${accountId}` : '';
      return request<IAiWeeklySummary>(`/review/weekly/${week}/ai-summary${qs}`);
    },
    regenerateWeeklyAiSummary: (week: string, data?: { accountId?: string }) =>
      request<IAiWeeklySummary>(`/review/weekly/${week}/ai-summary`, { method: 'POST', body: JSON.stringify(data || {}) }),
  },

  // Integrations
  integrations: {
    fyersStatus: () => request<any>('/integrations/fyers/status'),
    fyersConfig: (config: any) =>
      request<any>('/integrations/fyers/config', { method: 'POST', body: JSON.stringify(config) }),
    fyersLoginUrl: () => request<any>('/integrations/fyers/login-url'),
    fyersSync: () => request<any>('/integrations/fyers/sync', { method: 'POST' }),
    fyersDisconnect: () => request<any>('/integrations/fyers/disconnect', { method: 'POST' }),
    fyersBackfillExcursion: (
      params: {
        startDate?: string;
        endDate?: string;
        limit?: number;
        provider?: 'AUTO' | 'ANGEL_ONE';
        forceRecompute?: boolean;
      } = {}
    ) =>
      request<any>('/integrations/fyers/excursion-backfill', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
  },

  // Market Data (Fallback Candle Feeds)
  marketData: {
    angelOne: {
      status: () => request<any>('/integrations/market-data/angel-one/status'),
      saveConfig: (data: { apiKey: string; clientCode: string; pin: string }) =>
        request<any>('/integrations/market-data/angel-one/config', {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      connect: (totp: string) =>
        request<any>('/integrations/market-data/angel-one/connect', {
          method: 'POST',
          body: JSON.stringify({ totp }),
        }),
      disconnect: () =>
        request<any>('/integrations/market-data/angel-one/disconnect', { method: 'POST' }),
      deleteIntegration: () =>
        request<any>('/integrations/market-data/angel-one', { method: 'DELETE' }),
      refreshInstruments: (force?: boolean) =>
        request<any>('/integrations/market-data/angel-one/refresh-instruments', {
          method: 'POST',
          body: JSON.stringify({ force }),
        }),
    },
  },

  // In-Car & Apple CarPlay Siri Voice Feeds
  carplay: {
    getSetup: () =>
      request<{
        success: boolean;
        carPlayToken: string;
        endpoints: {
          goldPriceVoice: string;
          openTradesVoice: string;
          marketBriefingVoice: string;
          activeSymbolsUrl?: string;
          lockBreakevenVoice: string;
          bookHalfProfitVoice: string;
          panicCloseVoice: string;
        };
        instructions: string[];
      }>('/carplay/setup'),
    regenerateToken: () =>
      request<{ success: boolean; carPlayToken: string }>('/carplay/regenerate-token', {
        method: 'POST',
      }),
  },

  // Conversational Trading Copilot & AI Services
  ai: {
    askCopilot: (input: {
      question: string;
      scopeKey?: string;
      accountId?: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    }) =>
      request<{
        message: import('@tradevault/shared').IAiCopilotMessage;
        latencyMs?: number;
        quotaRemaining?: number;
      }>('/ai/copilot', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getSuggestions: (scopeKey?: string) =>
      request<import('@tradevault/shared').IAiCopilotSuggestion[]>(
        `/ai/copilot/suggestions${scopeKey ? `?scopeKey=${encodeURIComponent(scopeKey)}` : ''}`
      ),
    parseStatement: (input: {
      textContent?: string;
      imageBase64?: string;
      mimeType?: string;
      brokerHint?: string;
    }) =>
      request<import('@tradevault/shared').IOcrStatementParseResult>('/ai/parse-statement', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getEdgeMining: (params: { scopeKey?: string; accountId?: string; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (params.scopeKey) q.set('scopeKey', params.scopeKey);
      if (params.accountId) q.set('accountId', params.accountId);
      if (params.limit) q.set('limit', String(params.limit));
      return request<import('@tradevault/shared').IAiEdgeMiningReport>(`/ai/edge-mining?${q.toString()}`);
    },
  },

  // Unified Voice Vault & Trade Voice Reflections
  voiceNotes: {
    list: (params: Record<string, any> = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          q.set(k, String(v));
        }
      });
      const qs = q.toString();
      return request<import('@tradevault/shared').IVoiceNotesListResponse>(`/voice-notes${qs ? `?${qs}` : ''}`);
    },
    createFromBlob: (input: {
      blob: Blob;
      filename?: string;
      durationSeconds?: number;
      tradeId?: string;
      accountId?: string;
      journalDate?: string;
      recordedPhase?: import('@tradevault/shared').VoiceNotePhase;
      title?: string;
      caption?: string;
      source?: import('@tradevault/shared').VoiceNoteSource;
      tags?: string[];
    }) => {
      const formData = new FormData();
      const fname = input.filename || `voice-note-${Date.now()}.webm`;
      formData.append('file', input.blob, fname);
      if (input.durationSeconds !== undefined) formData.append('durationSeconds', String(input.durationSeconds));
      if (input.tradeId) formData.append('tradeId', input.tradeId);
      if (input.accountId) formData.append('accountId', input.accountId);
      if (input.journalDate) formData.append('journalDate', input.journalDate);
      if (input.recordedPhase) formData.append('recordedPhase', input.recordedPhase);
      if (input.title) formData.append('title', input.title);
      if (input.caption) formData.append('caption', input.caption);
      if (input.source) formData.append('source', input.source);
      if (input.tags && input.tags.length > 0) formData.append('tags', JSON.stringify(input.tags));
      return request<import('@tradevault/shared').IVoiceNote>('/voice-notes', {
        method: 'POST',
        body: formData,
      });
    },
    createFromText: (input: {
      textContent: string;
      convertToVoice?: boolean;
      tradeId?: string;
      accountId?: string;
      journalDate?: string;
      recordedPhase?: import('@tradevault/shared').VoiceNotePhase;
      title?: string;
      tags?: string[];
    }) =>
      request<import('@tradevault/shared').IVoiceNote>('/voice-notes/text', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    synthesizeVoice: (id: string) =>
      request<import('@tradevault/shared').IVoiceNote>(`/voice-notes/${id}/synthesize-voice`, {
        method: 'POST',
      }),
    update: (
      id: string,
      patch: {
        title?: string;
        transcript?: string;
        lessonsLearned?: string;
        nextDayPlan?: string;
        marketConditions?: string;
        marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
        emotionalState?: string;
        disciplineScore?: number;
        identifiedMistakes?: string[];
        recordedPhase?: import('@tradevault/shared').VoiceNotePhase;
        isPinned?: boolean;
        tags?: string[];
        tradeId?: string | null;
        autoRephrase?: boolean;
      }
    ) =>
      request<import('@tradevault/shared').IVoiceNote>(`/voice-notes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    rephrase: (id: string) =>
      request<import('@tradevault/shared').IVoiceNote>(`/voice-notes/${id}/rephrase`, {
        method: 'POST',
      }),
    summarize: (input: {
      mode: import('@tradevault/shared').VoiceSynthesisMode;
      date?: string;
      startDate?: string;
      endDate?: string;
      accountId?: string;
      symbol?: string;
      phase?: string;
      emotion?: string;
      search?: string;
      tradeId?: string;
      applyToJournal?: boolean;
      applyToTrade?: boolean;
      limit?: number;
    }) =>
      request<any>('/voice-notes/summarize', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    promoteRule: (input: {
      label: string;
      category?: import('@tradevault/shared').ChecklistRuleCategory;
      required?: boolean;
    }) =>
      request<import('@tradevault/shared').IPromoteChecklistRuleResult>('/voice-notes/promote-rule', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    retryTranscribe: (id: string) =>
      request<import('@tradevault/shared').IVoiceNote>(`/voice-notes/${id}/retry-transcribe`, {
        method: 'POST',
      }),
    delete: (id: string) =>
      request<{ message?: string }>(`/voice-notes/${id}`, {
        method: 'DELETE',
      }),
    streamUrl: (id: string) => `${BASE_URL}/attachments/${id}/stream`,
    downloadUrl: (id: string) => `${BASE_URL}/attachments/${id}/download`,
  },

  // Customizable Multi-Account Discipline Challenge & Analytics
  disciplineChallenges: {
    list: (params?: { accountId?: string; includeArchived?: boolean }) => {
      const q = new URLSearchParams();
      if (params?.accountId) q.set('accountId', params.accountId);
      if (params?.includeArchived) q.set('includeArchived', 'true');
      const qs = q.toString();
      return request<import('@tradevault/shared').IDisciplineChallengeListItem[]>(
        `/discipline-challenges${qs ? `?${qs}` : ''}`
      );
    },
    cycleAnalytics: () =>
      request<
        Array<{
          id: string;
          cycleNumber: number;
          label: string;
          title: string;
          status: string;
          accountName?: string;
          completedTradesCount: number;
          targetTrades: number | null;
          overallDisciplineScore: number;
          cleanExecutionRate: number;
          totalR: number;
        }>
      >('/discipline-challenges/analytics/cycles'),
    active: (params?: { accountId?: string; filterAccountId?: string } | string) => {
      const q = new URLSearchParams();
      if (typeof params === 'string') {
        if (params) q.set('accountId', params);
      } else if (params) {
        if (params.accountId) q.set('accountId', params.accountId);
        if (params.filterAccountId) q.set('filterAccountId', params.filterAccountId);
      }
      const qs = q.toString();
      return request<import('@tradevault/shared').IDisciplineChallenge | null>(
        `/discipline-challenges/active${qs ? `?${qs}` : ''}`
      );
    },
    get: (id: string, filterAccountId?: string) => {
      const qs = filterAccountId ? `?filterAccountId=${encodeURIComponent(filterAccountId)}` : '';
      return request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}${qs}`
      );
    },
    availableTrades: (
      id: string,
      params?: { accountId?: string; search?: string; limit?: number }
    ) => {
      const q = new URLSearchParams();
      if (params?.accountId) q.set('accountId', params.accountId);
      if (params?.search) q.set('search', params.search);
      if (params?.limit) q.set('limit', String(params.limit));
      const qs = q.toString();
      return request<
        Array<{
          id: string;
          symbol: string;
          direction: 'LONG' | 'SHORT';
          status: string;
          entryTime: string;
          accountId: string;
          accountName: string;
          broker?: string;
          currency: string;
          netPnL: number;
          outcome: string;
          realizedRMultiple?: number;
          isPinned: boolean;
          isExcluded: boolean;
        }>
      >(`/discipline-challenges/${id}/available-trades${qs ? `?${qs}` : ''}`);
    },
    create: (payload: {
      title?: string;
      templateKey?: import('@tradevault/shared').DisciplineChallengeTemplateKey;
      targetTrades?: number | null;
      accountMode?: import('@tradevault/shared').DisciplineAccountMode;
      accountId?: string | null;
      accountIds?: string[];
      accountScope?: string;
      excludeDemoAccounts?: boolean;
      filters?: Partial<import('@tradevault/shared').IDisciplineChallengeScopeFilters>;
      rules?: import('@tradevault/shared').IDisciplineCustomRule[];
      prepChecklist?: import('@tradevault/shared').IDisciplinePrepItem[];
      includedTradeIds?: string[];
      startedAt?: string | null;
      startImmediately?: boolean;
      config?: Partial<import('@tradevault/shared').IDisciplineChallengeConfig>;
      archiveExistingActive?: boolean;
    }) =>
      request<import('@tradevault/shared').IDisciplineChallenge>('/discipline-challenges', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    updateScope: (
      id: string,
      payload: {
        title?: string;
        targetTrades?: number | null;
        accountMode?: import('@tradevault/shared').DisciplineAccountMode;
        accountIds?: string[];
        excludeDemoAccounts?: boolean;
        filters?: Partial<import('@tradevault/shared').IDisciplineChallengeScopeFilters>;
        startedAt?: string | null;
        includedTradeIds?: string[];
        excludedTradeIds?: string[];
      }
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/scope`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    updateRules: (id: string, rules: import('@tradevault/shared').IDisciplineCustomRule[]) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/rules`,
        {
          method: 'PUT',
          body: JSON.stringify({ rules }),
        }
      ),
    updatePrepList: (id: string, prepChecklist: import('@tradevault/shared').IDisciplinePrepItem[]) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/prep-list`,
        {
          method: 'PUT',
          body: JSON.stringify({ prepChecklist }),
        }
      ),
    togglePrep: (
      id: string,
      payload: {
        id?: string;
        key?: string;
        checked: boolean;
        all?: boolean;
      }
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/prep`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    updateLinkedTrades: (
      id: string,
      payload: {
        addTradeIds?: string[];
        removeTradeIds?: string[];
        excludeTradeIds?: string[];
        unexcludeTradeIds?: string[];
      }
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/trades`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    start: (
      id: string,
      payload: {
        startedAt?: string;
        syncChecklistGuards?: boolean;
      } = {}
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/start`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    updateConfig: (
      id: string,
      payload: Partial<import('@tradevault/shared').IDisciplineChallengeConfig> & {
        title?: string;
        targetTrades?: number | null;
      }
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/config`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      ),
    setOverride: (
      id: string,
      payload: {
        tradeId: string;
        ruleKey: string;
        status: 'PASS' | 'FAIL' | null;
        note?: string;
      }
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/override`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    complete: (
      id: string,
      payload: {
        completionNotes?: string;
        nextCycleFocusRule?: string;
      } = {}
    ) =>
      request<import('@tradevault/shared').IDisciplineChallenge>(
        `/discipline-challenges/${id}/complete`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    archive: (id: string) =>
      request<{ archived: boolean }>(`/discipline-challenges/${id}`, {
        method: 'DELETE',
      }),
  },

  autoExecution: {
    getAccountProfile: (accountId: string) =>
      request<{
        accountId: string;
        accountName: string;
        baseCurrency: string;
        profile: import('@tradevault/shared').IAccountAutoExecutionProfile;
      }>(`/auto-execution/account-profile/${accountId}`),
    saveAccountProfile: (
      accountId: string,
      profile: import('@tradevault/shared').IAccountAutoExecutionProfile
    ) =>
      request<{
        accountId: string;
        accountName: string;
        baseCurrency: string;
        profile: import('@tradevault/shared').IAccountAutoExecutionProfile;
      }>(`/auto-execution/account-profile/${accountId}`, {
        method: 'PUT',
        body: JSON.stringify(profile),
      }),
    listSymbolProfiles: (accountId?: string) => {
      const qs = accountId && accountId !== 'ALL' && accountId !== 'GLOBAL' ? `?accountId=${encodeURIComponent(accountId)}` : '';
      return request<{
        scope: string;
        profiles: Record<string, import('@tradevault/shared').ISymbolAutoExecutionProfile>;
      }>(`/auto-execution/symbol-profiles${qs}`);
    },
    saveSymbolProfile: (
      symbol: string,
      profile: Partial<import('@tradevault/shared').ISymbolAutoExecutionProfile>,
      accountId?: string
    ) =>
      request<{
        scope: string;
        symbol: string;
        profile: import('@tradevault/shared').ISymbolAutoExecutionProfile;
        profiles: Record<string, import('@tradevault/shared').ISymbolAutoExecutionProfile>;
      }>(`/auto-execution/symbol-profiles/${encodeURIComponent(symbol)}`, {
        method: 'PUT',
        body: JSON.stringify({
          accountId: accountId && accountId !== 'ALL' && accountId !== 'GLOBAL' ? accountId : undefined,
          profile,
        }),
      }),
    deleteSymbolProfile: (symbol: string, accountId?: string) => {
      const qs = accountId && accountId !== 'ALL' && accountId !== 'GLOBAL' ? `?accountId=${encodeURIComponent(accountId)}` : '';
      return request<{
        scope: string;
        symbol: string;
        profiles: Record<string, import('@tradevault/shared').ISymbolAutoExecutionProfile>;
      }>(`/auto-execution/symbol-profiles/${encodeURIComponent(symbol)}${qs}`, {
        method: 'DELETE',
      });
    },
    getAdaptiveSlPreview: (params: {
      symbol: string;
      accountId?: string;
      mode?: string;
      atrMultiplier?: number;
      atrTimeframe?: string;
      maePercentile?: number;
      riskPercent?: number;
      defaultPoints?: number;
      minPoints?: number;
      maxPoints?: number;
    }) => {
      const q = new URLSearchParams();
      q.set('symbol', params.symbol);
      if (params.accountId && params.accountId !== 'ALL' && params.accountId !== 'GLOBAL') {
        q.set('accountId', params.accountId);
      }
      if (params.mode) q.set('mode', params.mode);
      if (params.atrMultiplier !== undefined) q.set('atrMultiplier', String(params.atrMultiplier));
      if (params.atrTimeframe) q.set('atrTimeframe', params.atrTimeframe);
      if (params.maePercentile !== undefined) q.set('maePercentile', String(params.maePercentile));
      if (params.riskPercent !== undefined) q.set('riskPercent', String(params.riskPercent));
      if (params.defaultPoints !== undefined) q.set('defaultPoints', String(params.defaultPoints));
      if (params.minPoints !== undefined && params.minPoints > 0) q.set('minPoints', String(params.minPoints));
      if (params.maxPoints !== undefined && params.maxPoints > 0) q.set('maxPoints', String(params.maxPoints));
      return request<import('@tradevault/shared').IAdaptiveSlPreview>(`/auto-execution/adaptive-sl-preview?${q.toString()}`);
    },
    listAuditLogs: (params: Record<string, any> = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
      });
      const qs = q.toString();
      return request<{
        logs: import('@tradevault/shared').IAutoExecutionAuditLog[];
        summary: { executed: number; blocked: number; pending: number; failed: number; retriedMarket: number };
        pagination: { page: number; limit: number; totalCount: number; totalPages: number };
      }>(`/auto-execution/audit-logs${qs ? `?${qs}` : ''}`);
    },
    listPendingApprovals: () =>
      request<{ approvals: import('@tradevault/shared').IPendingExecutionApproval[] }>(
        '/auto-execution/pending-approvals'
      ),
    resolveApproval: (id: string, decision: 'APPROVE' | 'SKIP' | 'CANCEL') =>
      request<{ approval: import('@tradevault/shared').IPendingExecutionApproval; executed: boolean; message: string }>(
        `/auto-execution/pending-approvals/${id}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ decision }),
        }
      ),
    listSymbols: (params: { accountId?: string; startDate?: string; endDate?: string } = {}) => {
      const q = new URLSearchParams();
      if (params.accountId && params.accountId !== 'ALL') q.set('accountId', params.accountId);
      if (params.startDate) q.set('startDate', params.startDate);
      if (params.endDate) q.set('endDate', params.endDate);
      const qs = q.toString();
      return request<{ symbols: Array<{ symbol: string; count: number; currencies: string[] }> }>(
        `/auto-execution/symbols${qs ? `?${qs}` : ''}`
      );
    },
    getOhlcCoverage: (params: { accountId?: string; symbol?: string; startDate?: string; endDate?: string } = {}) => {
      const q = new URLSearchParams();
      if (params.accountId && params.accountId !== 'ALL') q.set('accountId', params.accountId);
      if (params.symbol && params.symbol !== 'ALL') q.set('symbol', params.symbol);
      if (params.startDate) q.set('startDate', params.startDate);
      if (params.endDate) q.set('endDate', params.endDate);
      const qs = q.toString();
      return request<{
        totalTrades: number;
        exact1mCount: number;
        exact5mCount: number;
        otherExactCount: number;
        coveredCount: number;
        missingCount: number;
        coveragePercent: number;
        vaultDaysCount: number;
        missingTradeIds: string[];
      }>(`/auto-execution/ohlc-coverage${qs ? `?${qs}` : ''}`);
    },
    backfillOhlc: (params: { accountId?: string; symbol?: string; startDate?: string; endDate?: string; maxFetch?: number } = {}) =>
      request<{
        migratedSnapshots: number;
        vaultDaysUpdated: number;
        fetchedCount: number;
        failedCount: number;
        rateLimited?: boolean;
        rateLimitMessage?: string;
        coverage: {
          totalTrades: number;
          exact1mCount: number;
          exact5mCount: number;
          otherExactCount: number;
          coveredCount: number;
          missingCount: number;
          coveragePercent: number;
          vaultDaysCount: number;
          missingTradeIds: string[];
        };
      }>('/auto-execution/ohlc-backfill', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
    listShadowTests: (handsOff = true) =>
      request<{ scorecards: import('@tradevault/shared').IShadowTestScorecard[]; handsOffMode?: boolean }>(
        `/auto-execution/shadow-tests?handsOff=${handsOff ? 'true' : 'false'}`
      ),
    getShadowTestDrilldown: (id: string, handsOff = true) =>
      request<{
        config: import('@tradevault/shared').IShadowTestConfig;
        handsOffMode: boolean;
        simulation: import('@tradevault/shared').IAutoExecutionSimulationResult;
      }>(`/auto-execution/shadow-tests/${encodeURIComponent(id)}/drilldown?handsOff=${handsOff ? 'true' : 'false'}`),
    startShadowTest: (payload: {
      name: string;
      ruleSummary: string;
      rules: import('@tradevault/shared').IAutoExecutionSimulationInput;
      accountId?: string;
      accountName?: string;
      symbol?: string;
      direction?: 'ALL' | 'LONG' | 'SHORT';
      session?: string;
      durationDays?: number;
    }) =>
      request<{ config: import('@tradevault/shared').IShadowTestConfig }>(
        '/auto-execution/shadow-tests',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    deleteShadowTest: (id: string) =>
      request<{ deleted: boolean }>(`/auto-execution/shadow-tests/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    addShadowManualTrade: (payload: {
      shadowTestId?: string;
      applyToAllInSymbol?: boolean;
      symbol: string;
      direction: 'LONG' | 'SHORT';
      entryTime: string;
      exitTime?: string;
      entryPrice: number;
      stopLoss: number;
      exitPrice?: number;
      riskAmount?: number;
      currency?: string;
      peakMfeR?: number;
      notes?: string;
    }) =>
      request<{
        manualTrade: import('@tradevault/shared').IShadowManualTrade;
        updatedShadowCount: number;
      }>('/auto-execution/shadow-tests/manual-trades', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deleteShadowManualTrade: (manualTradeId: string) =>
      request<{ removedFrom: number }>(
        `/auto-execution/shadow-tests/manual-trades/${encodeURIComponent(manualTradeId)}`,
        { method: 'DELETE' }
      ),
    listShadowCandidateTrades: (params: { symbol?: string; accountId?: string; limit?: number } = {}) => {
      const qs = new URLSearchParams();
      if (params.symbol && params.symbol !== 'ALL' && params.symbol !== '__ALL_SYMBOLS__') {
        qs.set('symbol', params.symbol);
      }
      if (params.accountId && params.accountId !== 'ALL') {
        qs.set('accountId', params.accountId);
      }
      if (params.limit) qs.set('limit', String(params.limit));
      return request<{
        trades: Array<{
          id: string;
          symbol: string;
          direction: 'LONG' | 'SHORT';
          date: string;
          entryTime: string;
          exitTime: string;
          entryPrice: number;
          exitPrice: number;
          stopLoss: number | null;
          netPnL: number;
          realizedR: number | null;
          currency: string;
          hasSl: boolean;
        }>;
      }>(`/auto-execution/shadow-tests/candidate-trades${qs.toString() ? `?${qs.toString()}` : ''}`);
    },
    attachShadowClosedTrades: (payload: {
      tradeIds: string[];
      symbol?: string;
      shadowTestId?: string;
      applyToAllInSymbol?: boolean;
    }) =>
      request<{ attachedCount: number; updatedShadowCount: number }>(
        '/auto-execution/shadow-tests/attach-trades',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    detachShadowClosedTrade: (tradeId: string) =>
      request<{ removedFrom: number }>(
        `/auto-execution/shadow-tests/attach-trades/${encodeURIComponent(tradeId)}`,
        { method: 'DELETE' }
      ),
    promoteShadowTest: (id: string) =>
      request<{ message: string }>(`/auto-execution/shadow-tests/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    checkEdgeDecay: (payload: { lookbackDays?: number; sendTelegram?: boolean } = {}) =>
      request<import('@tradevault/shared').IEdgeDecayReport>('/auto-execution/edge-decay/check', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    runRiskLab: (input: import('@tradevault/shared').IAutoExecutionSimulationInput) =>
      request<import('@tradevault/shared').IRiskLabResult>('/auto-execution/risk-lab', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    simulatePortfolio: (input: {
      accountId?: string;
      startDate?: string;
      endDate?: string;
      allowPostExitCandles?: boolean;
      onlyCandleReplayed?: boolean;
    }) =>
      request<import('@tradevault/shared').IPortfolioLiveSimResult>('/auto-execution/simulate-portfolio', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getTradeReplayCandles: (tradeId: string, handsOff = true) =>
      request<{
        tradeId: string;
        symbol: string;
        direction: 'LONG' | 'SHORT';
        resolution: string;
        entryPrice: number;
        exitPrice: number;
        initialStopLoss: number | null;
        entryTime: string | null;
        exitTime: string | null;
        candles: Array<{ t: number; o: number; h: number; l: number; c: number }>;
      }>(`/auto-execution/trade-replay/${encodeURIComponent(tradeId)}?handsOff=${handsOff ? 'true' : 'false'}`),
    simulate: (input: import('@tradevault/shared').IAutoExecutionSimulationInput) =>
      request<import('@tradevault/shared').IAutoExecutionSimulationResult>(
        '/auto-execution/simulate',
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
    startSimulation: (input: import('@tradevault/shared').IAutoExecutionSimulationInput) =>
      request<import('@tradevault/shared').IAutoExecutionSimulationJobStatus>(
        '/auto-execution/simulate/start',
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
    getSimulationJob: (jobId: string) =>
      request<import('@tradevault/shared').IAutoExecutionSimulationJobStatus>(
        `/auto-execution/simulate/jobs/${jobId}`
      ),
    startOptimization: (input: import('@tradevault/shared').IAutoExecutionOptimizerInput) =>
      request<import('@tradevault/shared').IAutoExecutionOptimizerJobStatus>(
        '/auto-execution/optimize/start',
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
    getOptimizationJob: (jobId: string) =>
      request<import('@tradevault/shared').IAutoExecutionOptimizerJobStatus>(
        `/auto-execution/optimize/jobs/${jobId}`
      ),
    aiAdvisor: (payload: {
      optimizerInput?: import('@tradevault/shared').IAutoExecutionOptimizerInput;
      optimizerResult?: import('@tradevault/shared').IAutoExecutionOptimizerResult;
    }) =>
      request<import('@tradevault/shared').IAutoExecutionAiAdvisorReport>(
        '/auto-execution/ai-advisor',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    rotateWebhookSecret: () =>
      request<{ secret: string; enabled: boolean; webhookUrl: string }>(
        '/auto-execution/webhook-secret/rotate',
        { method: 'POST' }
      ),
  },
};

