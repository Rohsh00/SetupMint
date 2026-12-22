/**
 * SetupMint - Unified Voice Notes Service
 *
 * Single source of truth for storing, querying, linking, re-transcribing,
 * and managing voice notes (both individual Trade notes and EOD_BRIEF closing journals)
 * across Trades, Daily Journals, Weekly Reviews, Telegram, and Voice Vault (/voice-notes).
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { addByCurrency, byCurrencyToNumbers } from '@tradevault/financial-engine';
import type {
  IVoiceNote,
  IVoiceNoteEodDaySummary,
  IVoiceNotesListResponse,
  IVoiceNotesSummary,
  VoiceNotePhase,
  VoiceNoteSource,
  VoiceTranscriptionStatus,
} from '@tradevault/shared';
import { Attachment, Trade, TradingAccount, IAttachmentDoc } from '../db/models/index.js';
import { getStorage } from '../storage/index.js';
import { AiVoiceJournalService } from './ai-voice-journal.service.js';
import { AiVoiceSynthesisService } from './ai-voice-synthesis.service.js';
import { TextToSpeechService } from './text-to-speech.service.js';
import { QuotaService } from './quota.service.js';

const PLACEHOLDER_TRANSCRIPT = 'Voice reflection recorded.';

export function isVoiceAttachmentDoc(att: any): boolean {
  if (!att) return false;
  if (att.category === 'VOICE_NOTE') return true;
  if (typeof att.mimeType === 'string' && att.mimeType.toLowerCase().startsWith('audio/')) return true;
  if (typeof att.originalName === 'string' && /\.(oga|ogg|mp3|wav|m4a|aac|webm)$/i.test(att.originalName)) {
    return true;
  }
  return false;
}

export function getVoiceAttachmentMongoCondition() {
  return {
    $or: [
      { category: 'VOICE_NOTE' },
      { mimeType: { $regex: /^audio\//i } },
      { originalName: { $regex: /\.(oga|ogg|opus|webm|mp3|wav|m4a|aac)$/i } },
    ],
  };
}

function parseDurationFromDescription(desc?: string): number {
  if (!desc) return 0;
  const match = desc.match(/\((\d+)\s*s\)/i);
  return match ? Number(match[1]) || 0 : 0;
}

function extFromMime(mimeType: string, fallback = '.webm'): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/ogg' || base === 'audio/oga' || base === 'audio/opus') return '.oga';
  if (base === 'audio/mpeg' || base === 'audio/mp3') return '.mp3';
  if (base === 'audio/mp4' || base === 'audio/m4a' || base === 'audio/x-m4a') return '.m4a';
  if (base === 'audio/wav' || base === 'audio/x-wav') return '.wav';
  if (base === 'audio/aac') return '.aac';
  if (base === 'audio/webm' || base === 'video/webm') return '.webm';
  return fallback;
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export class VoiceNoteService {
  /**
   * Recomputes and persists the exact voiceNoteCount on a Trade document.
   */
  static async syncTradeVoiceNoteCount(tradeId: string | mongoose.Types.ObjectId): Promise<number> {
    if (!tradeId || !mongoose.Types.ObjectId.isValid(tradeId)) return 0;
    const tOid = typeof tradeId === 'string' ? new mongoose.Types.ObjectId(tradeId) : tradeId;
    const count = await Attachment.countDocuments({
      tradeId: tOid,
      ...getVoiceAttachmentMongoCondition(),
    });
    await Trade.updateOne({ _id: tOid }, { $set: { voiceNoteCount: count } }).catch(() => {});
    return count;
  }

  /**
   * Formats a raw Attachment document + optional linked Trade, Account & EOD Day Summary into an IVoiceNote.
   */
  static formatVoiceNote(
    att: any,
    tradeMap: Map<string, any>,
    accountMap: Map<string, any>,
    eodSummaryMap?: Map<string, IVoiceNoteEodDaySummary>
  ): IVoiceNote {
    const id = att._id.toString();
    const tradeIdStr = att.tradeId ? att.tradeId.toString() : undefined;
    const trade = tradeIdStr ? tradeMap.get(tradeIdStr) : undefined;

    const resolvedAccountId =
      att.accountId?.toString() ||
      (trade?.accountId?._id ? trade.accountId._id.toString() : trade?.accountId?.toString()) ||
      undefined;
    const account = resolvedAccountId ? accountMap.get(resolvedAccountId) : undefined;
    const accountName = account?.name || trade?.accountId?.name || undefined;

    const vm = att.voiceMeta || {};
    const durationSeconds =
      typeof vm.durationSeconds === 'number' && vm.durationSeconds > 0
        ? vm.durationSeconds
        : parseDurationFromDescription(att.description);

    const source: VoiceNoteSource =
      vm.source ||
      (typeof att.description === 'string' && att.description.toLowerCase().includes('telegram')
        ? 'TELEGRAM'
        : 'WEB_MIC');

    const recordedPhase: VoiceNotePhase =
      vm.recordedPhase || (trade ? (trade.status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE') : 'DAILY');

    const transcript = (vm.transcript || '').trim();
    const hasRealTranscript = Boolean(transcript && transcript !== PLACEHOLDER_TRANSCRIPT);
    const transcriptionStatus: VoiceTranscriptionStatus =
      vm.transcriptionStatus || (hasRealTranscript ? 'COMPLETED' : 'FAILED');

    const createdAtIso = att.createdAt ? new Date(att.createdAt).toISOString() : new Date().toISOString();
    const updatedAtIso = att.updatedAt ? new Date(att.updatedAt).toISOString() : createdAtIso;
    const journalDate =
      vm.journalDate ||
      (trade?.tradeDate ? new Date(trade.tradeDate).toISOString().slice(0, 10) : createdAtIso.slice(0, 10));

    const eodKey = `${journalDate}:${resolvedAccountId || 'ALL'}`;
    const eodSummary =
      recordedPhase === 'EOD_BRIEF'
        ? eodSummaryMap?.get(eodKey) || eodSummaryMap?.get(`${journalDate}:ALL`) || null
        : null;

    const resolvedEmotion = vm.emotionalState || trade?.psychology?.emotionAfter || undefined;
    const resolvedMistakes = Array.isArray(vm.identifiedMistakes) ? vm.identifiedMistakes : [];
    const mindsetWarning = AiVoiceSynthesisService.detectPreTradeMindsetWarning({
      recordedPhase,
      emotionalState: resolvedEmotion,
      identifiedMistakes: resolvedMistakes,
    });

    return {
      id,
      userId: att.userId.toString(),
      accountId: resolvedAccountId,
      accountName,
      tradeId: tradeIdStr,
      trade: trade
        ? {
            id: trade._id.toString(),
            symbol: trade.symbol,
            direction: trade.direction,
            status: trade.status,
            outcome: trade.calculated?.outcome,
            netPnL: trade.calculated?.netPnL,
            realizedRMultiple: trade.calculated?.realizedRMultiple,
            currency: trade.currency || account?.baseCurrency,
            tradeDate: trade.tradeDate ? new Date(trade.tradeDate).toISOString().slice(0, 10) : undefined,
            entryTime: trade.entryTime ? new Date(trade.entryTime).toISOString() : undefined,
            strategyName: trade.strategyId?.name || trade.strategyName,
            accountId: resolvedAccountId,
            accountName,
          }
        : null,
      originalName: att.originalName,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      streamUrl: `/api/v1/attachments/${id}/stream`,
      downloadUrl: `/api/v1/attachments/${id}/download`,
      description: att.description,
      durationSeconds,
      source,
      recordedPhase,
      transcript: transcript || PLACEHOLDER_TRANSCRIPT,
      transcriptionStatus,
      transcriptionError: vm.transcriptionError,
      emotionalState: resolvedEmotion,
      disciplineScore:
        typeof vm.disciplineScore === 'number'
          ? vm.disciplineScore
          : typeof trade?.psychology?.disciplineScore === 'number'
          ? trade.psychology.disciplineScore
          : undefined,
      lessonsLearned: vm.lessonsLearned || undefined,
      nextDayPlan: vm.nextDayPlan || undefined,
      marketConditions: vm.marketConditions || undefined,
      marketBias: vm.marketBias || undefined,
      identifiedMistakes: resolvedMistakes,
      isPinned: Boolean(vm.isPinned),
      title: vm.title || undefined,
      tags: Array.isArray(vm.tags) ? vm.tags : [],
      journalDate,
      eodSummary,
      mindsetWarning,
      modelUsed: vm.modelUsed,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
    };
  }

  /**
   * Computes currency-isolated daily session summaries for EOD_BRIEF voice notes.
   * Respects the Zero Cross-Currency Aggregation Invariant.
   */
  private static async buildEodSummaryMap(
    uId: mongoose.Types.ObjectId,
    docs: any[],
    accountMap: Map<string, any>
  ): Promise<Map<string, IVoiceNoteEodDaySummary>> {
    const result = new Map<string, IVoiceNoteEodDaySummary>();
    const eodDocs = docs.filter((d) => d.voiceMeta?.recordedPhase === 'EOD_BRIEF');
    if (eodDocs.length === 0) return result;

    const dates = Array.from(
      new Set(
        eodDocs.map((d) => {
          const createdStr = d.createdAt ? new Date(d.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
          return d.voiceMeta?.journalDate || createdStr;
        })
      )
    ).sort();

    if (dates.length === 0) return result;
    const minStart = new Date(`${dates[0]}T00:00:00.000Z`);
    const maxEnd = new Date(`${dates[dates.length - 1]}T23:59:59.999Z`);
    const dateSet = new Set(dates);

    const dayTrades = await Trade.find({
      userId: uId,
      tradeDate: { $gte: minStart, $lte: maxEnd },
    })
      .select('tradeDate accountId currency calculated.netPnL calculated.realizedRMultiple calculated.outcome')
      .lean();

    // Group trades by `${date}:ALL` and `${date}:${accountId}`
    const buckets = new Map<
      string,
      {
        date: string;
        tradesCount: number;
        winCount: number;
        lossCount: number;
        breakevenCount: number;
        totalR: number;
        byCurrency: Record<string, Decimal>;
      }
    >();

    const addTradeToBucket = (key: string, date: string, t: any) => {
      const rec = buckets.get(key) || {
        date,
        tradesCount: 0,
        winCount: 0,
        lossCount: 0,
        breakevenCount: 0,
        totalR: 0,
        byCurrency: {},
      };
      const pnl = Number(t.calculated?.netPnL ?? 0);
      const r = Number(t.calculated?.realizedRMultiple ?? 0);
      const acc = t.accountId ? accountMap.get(t.accountId.toString()) : undefined;
      const curr = String(t.currency || acc?.baseCurrency || 'USD').toUpperCase();

      rec.tradesCount++;
      if (pnl > 0) rec.winCount++;
      else if (pnl < 0) rec.lossCount++;
      else rec.breakevenCount++;
      rec.totalR += r;
      addByCurrency(rec.byCurrency, pnl, curr);
      buckets.set(key, rec);
    };

    for (const t of dayTrades) {
      const dStr = t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '';
      if (!dateSet.has(dStr)) continue;
      addTradeToBucket(`${dStr}:ALL`, dStr, t);
      if (t.accountId) {
        addTradeToBucket(`${dStr}:${t.accountId.toString()}`, dStr, t);
      }
    }

    for (const [key, b] of buckets.entries()) {
      result.set(key, {
        date: b.date,
        tradesCount: b.tradesCount,
        winCount: b.winCount,
        lossCount: b.lossCount,
        breakevenCount: b.breakevenCount,
        totalR: Number(b.totalR.toFixed(2)),
        byCurrency: byCurrencyToNumbers(b.byCurrency),
      });
    }

    // Ensure every EOD date has a valid zero-trade summary if no trades were taken that day
    for (const d of dates) {
      if (!result.has(`${d}:ALL`)) {
        result.set(`${d}:ALL`, {
          date: d,
          tradesCount: 0,
          winCount: 0,
          lossCount: 0,
          breakevenCount: 0,
          totalR: 0,
          byCurrency: {},
        });
      }
    }

    return result;
  }

  /**
   * Hydrates an array of Attachment docs with their linked Trades, Accounts, and EOD Day Summaries.
   */
  static async hydrateVoiceNotes(userId: string | mongoose.Types.ObjectId, docs: any[]): Promise<IVoiceNote[]> {
    if (!docs || docs.length === 0) return [];
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    const tradeIds = Array.from(
      new Set(docs.map((d) => (d.tradeId ? d.tradeId.toString() : null)).filter(Boolean))
    ).map((id) => new mongoose.Types.ObjectId(id!));

    const [trades, accounts] = await Promise.all([
      tradeIds.length > 0
        ? Trade.find({ _id: { $in: tradeIds }, userId: uId })
            .select(
              'symbol direction status calculated.outcome calculated.netPnL calculated.realizedRMultiple currency tradeDate entryTime strategyId strategyName accountId psychology.emotionAfter psychology.disciplineScore'
            )
            .populate('strategyId', 'name')
            .lean()
        : Promise.resolve([]),
      TradingAccount.find({ userId: uId }).select('name baseCurrency broker').lean(),
    ]);

    const tradeMap = new Map<string, any>();
    for (const t of trades) tradeMap.set(t._id.toString(), t);

    const accountMap = new Map<string, any>();
    for (const a of accounts) accountMap.set(a._id.toString(), a);

    const eodSummaryMap = await this.buildEodSummaryMap(uId, docs, accountMap);

    return docs.map((d) => this.formatVoiceNote(d, tradeMap, accountMap, eodSummaryMap));
  }

  /**
   * Lists voice notes for the Voice Vault hub with account-scope isolation,
   * full-text search, multi-facet filtering, summary stats, and pagination.
   */
  static async listVoiceNotes(params: {
    userId: string | mongoose.Types.ObjectId;
    accountIds?: mongoose.Types.ObjectId[];
    isAllAccountsScope?: boolean;
    tradeId?: string;
    symbol?: string;
    emotion?: string;
    source?: string;
    phase?: string;
    outcome?: string;
    pinnedOnly?: boolean;
    eodOnly?: boolean;
    needsReviewOnly?: boolean;
    search?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }): Promise<IVoiceNotesListResponse> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const baseFilter: any = {
      userId: uId,
      ...getVoiceAttachmentMongoCondition(),
    };

    if (params.tradeId && mongoose.Types.ObjectId.isValid(params.tradeId)) {
      baseFilter.tradeId = new mongoose.Types.ObjectId(params.tradeId);
    }

    if (params.startDate || params.endDate) {
      const dateCond: any = {};
      if (params.startDate) dateCond.$gte = new Date(`${params.startDate}T00:00:00.000Z`);
      if (params.endDate) dateCond.$lte = new Date(`${params.endDate}T23:59:59.999Z`);
      baseFilter.createdAt = dateCond;
    }

    const rawDocs = await Attachment.find(baseFilter).sort({ createdAt: -1 }).lean();
    let hydrated = await this.hydrateVoiceNotes(uId, rawDocs);

    if (Array.isArray(params.accountIds) && params.accountIds.length > 0 && !params.isAllAccountsScope) {
      const allowedSet = new Set(params.accountIds.map((id) => id.toString()));
      hydrated = hydrated.filter((vn) => {
        if (vn.accountId) return allowedSet.has(vn.accountId);
        return !vn.tradeId;
      });
    }

    const emotionCounts = new Map<string, number>();
    let eodBriefCount = 0;
    let pinnedCount = 0;
    let unlinkedCount = 0;
    let failedTranscriptionCount = 0;
    let winCount = 0;
    let lossCount = 0;
    let openCount = 0;
    let dailyCount = 0;

    for (const vn of hydrated) {
      if (vn.recordedPhase === 'EOD_BRIEF') eodBriefCount++;
      if (vn.isPinned) pinnedCount++;
      if (!vn.tradeId) {
        if (vn.recordedPhase !== 'EOD_BRIEF') unlinkedCount++;
        dailyCount++;
      } else if (vn.trade) {
        if (vn.trade.status === 'OPEN') openCount++;
        else if (vn.trade.outcome === 'WIN') winCount++;
        else if (vn.trade.outcome === 'LOSS') lossCount++;
      }
      if (vn.transcriptionStatus === 'FAILED') failedTranscriptionCount++;
      if (vn.emotionalState) {
        const key = vn.emotionalState.toUpperCase();
        emotionCounts.set(key, (emotionCounts.get(key) || 0) + 1);
      }
    }

    const emotionBreakdown = Array.from(emotionCounts.entries())
      .map(([emotion, count]) => ({ emotion, count }))
      .sort((a, b) => b.count - a.count);

    const summary: IVoiceNotesSummary = {
      totalCount: hydrated.length,
      eodBriefCount,
      pinnedCount,
      unlinkedCount,
      failedTranscriptionCount,
      topEmotion: emotionBreakdown.length > 0 ? emotionBreakdown[0].emotion : null,
      winCount,
      lossCount,
      openCount,
      dailyCount,
      emotionBreakdown,
    };

    let filtered = hydrated;

    if (params.symbol) {
      const symLower = params.symbol.trim().toLowerCase();
      filtered = filtered.filter((vn) => vn.trade?.symbol?.toLowerCase().includes(symLower));
    }

    if (params.emotion) {
      const emo = params.emotion.trim().toUpperCase();
      filtered = filtered.filter((vn) => (vn.emotionalState || '').toUpperCase() === emo);
    }

    if (params.source) {
      const src = params.source.trim().toUpperCase();
      filtered = filtered.filter((vn) => vn.source === src);
    }

    if (params.phase) {
      const ph = params.phase.trim().toUpperCase();
      filtered = filtered.filter((vn) => vn.recordedPhase === ph);
    }

    if (params.eodOnly) {
      filtered = filtered.filter((vn) => vn.recordedPhase === 'EOD_BRIEF');
    }

    if (params.outcome) {
      const out = params.outcome.trim().toUpperCase();
      if (out === 'EOD_BRIEF') {
        filtered = filtered.filter((vn) => vn.recordedPhase === 'EOD_BRIEF');
      } else if (out === 'UNLINKED' || out === 'DAILY') {
        filtered = filtered.filter((vn) => !vn.tradeId);
      } else if (out === 'OPEN') {
        filtered = filtered.filter((vn) => vn.trade?.status === 'OPEN');
      } else {
        filtered = filtered.filter((vn) => vn.trade?.outcome === out);
      }
    }

    if (params.pinnedOnly) {
      filtered = filtered.filter((vn) => vn.isPinned);
    }

    if (params.needsReviewOnly) {
      filtered = filtered.filter(
        (vn) => vn.transcriptionStatus === 'FAILED' || (!vn.tradeId && vn.recordedPhase !== 'EOD_BRIEF')
      );
    }

    if (params.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
      filtered = filtered.filter((vn) => {
        const hay = [
          vn.title,
          vn.transcript,
          vn.lessonsLearned,
          vn.nextDayPlan,
          vn.marketConditions,
          vn.description,
          vn.emotionalState,
          vn.trade?.symbol,
          vn.trade?.strategyName,
          ...(vn.identifiedMistakes || []),
          ...(vn.tags || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 30));
    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const startIdx = (page - 1) * limit;
    const paginated = filtered.slice(startIdx, startIdx + limit);

    return {
      voiceNotes: paginated,
      summary,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
      },
    };
  }

  /**
   * Returns all voice notes for a specific calendar date (YYYY-MM-DD) within account scope,
   * sorting EOD_BRIEF recordings first so they feature prominently at the top of the Day Drawer.
   */
  static async getVoiceNotesForDate(params: {
    userId: string | mongoose.Types.ObjectId;
    date: string;
    accountIds?: mongoose.Types.ObjectId[];
    isAllAccountsScope?: boolean;
  }): Promise<IVoiceNote[]> {
    const res = await this.listVoiceNotes({
      userId: params.userId,
      accountIds: params.accountIds,
      isAllAccountsScope: params.isAllAccountsScope,
      limit: 100,
    });
    const matched = res.voiceNotes.filter(
      (vn) => vn.journalDate === params.date || vn.createdAt.slice(0, 10) === params.date
    );
    return matched.sort((a, b) => {
      const aEod = a.recordedPhase === 'EOD_BRIEF' ? 0 : 1;
      const bEod = b.recordedPhase === 'EOD_BRIEF' ? 0 : 1;
      return aEod - bEod;
    });
  }

  /**
   * Returns voice note counts AND EOD brief presence grouped by YYYY-MM-DD (for Journal Calendar tiles).
   */
  static async getVoiceNoteDayMetaByDate(params: {
    userId: string | mongoose.Types.ObjectId;
    startDate: string;
    endDate: string;
    accountIds?: mongoose.Types.ObjectId[];
    isAllAccountsScope?: boolean;
  }): Promise<Map<string, { count: number; hasEodBrief: boolean }>> {
    const res = await this.listVoiceNotes({
      userId: params.userId,
      accountIds: params.accountIds,
      isAllAccountsScope: params.isAllAccountsScope,
      limit: 100,
    });
    const meta = new Map<string, { count: number; hasEodBrief: boolean }>();
    for (const vn of res.voiceNotes) {
      const d = vn.journalDate || vn.createdAt.slice(0, 10);
      if (d >= params.startDate && d <= params.endDate) {
        const cur = meta.get(d) || { count: 0, hasEodBrief: false };
        cur.count += 1;
        if (vn.recordedPhase === 'EOD_BRIEF') cur.hasEodBrief = true;
        meta.set(d, cur);
      }
    }
    return meta;
  }

  /**
   * Backward-compatible count-only helper.
   */
  static async getVoiceNoteCountsByDate(params: {
    userId: string | mongoose.Types.ObjectId;
    startDate: string;
    endDate: string;
    accountIds?: mongoose.Types.ObjectId[];
    isAllAccountsScope?: boolean;
  }): Promise<Map<string, number>> {
    const meta = await this.getVoiceNoteDayMetaByDate(params);
    const counts = new Map<string, number>();
    for (const [d, v] of meta.entries()) counts.set(d, v.count);
    return counts;
  }

  /**
   * Returns voice notes within an inclusive YYYY-MM-DD range (for Weekly Review),
   * sorting EOD_BRIEF notes first so Mon-Fri EOD wrap-ups appear together at the top.
   */
  static async getVoiceNotesForDateRange(params: {
    userId: string | mongoose.Types.ObjectId;
    startDate: string;
    endDate: string;
    accountIds?: mongoose.Types.ObjectId[];
    isAllAccountsScope?: boolean;
  }): Promise<IVoiceNote[]> {
    const res = await this.listVoiceNotes({
      userId: params.userId,
      accountIds: params.accountIds,
      isAllAccountsScope: params.isAllAccountsScope,
      limit: 100,
    });
    const matched = res.voiceNotes.filter((vn) => {
      const d = vn.journalDate || vn.createdAt.slice(0, 10);
      return d >= params.startDate && d <= params.endDate;
    });
    return matched.sort((a, b) => {
      const aEod = a.recordedPhase === 'EOD_BRIEF' ? 0 : 1;
      const bEod = b.recordedPhase === 'EOD_BRIEF' ? 0 : 1;
      if (aEod !== bEod) return aEod - bEod;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  /**
   * Creates a new voice note (Trade note or EOD_BRIEF): stores audio in Cloudflare R2,
   * creates Attachment(category='VOICE_NOTE'), links to Trade if not EOD_BRIEF, runs AI
   * transcription + DailyJournal auto-fill, and returns the hydrated IVoiceNote.
   */
  static async createVoiceNote(params: {
    userId: string | mongoose.Types.ObjectId;
    audioBuffer: Buffer;
    mimeType: string;
    originalName?: string;
    durationSeconds?: number;
    source: VoiceNoteSource;
    recordedPhase?: VoiceNotePhase;
    tradeId?: string | mongoose.Types.ObjectId;
    accountId?: string | mongoose.Types.ObjectId;
    journalDate?: string;
    title?: string;
    caption?: string;
    tags?: string[];
    skipAi?: boolean;
  }): Promise<IVoiceNote> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    await QuotaService.assertStorageQuota(uId, params.audioBuffer.length);
    await QuotaService.assertVoiceNoteDailyQuota(uId);
    const isEodBrief = params.recordedPhase === 'EOD_BRIEF';

    let linkedTrade: any = null;
    if (!isEodBrief && params.tradeId && mongoose.Types.ObjectId.isValid(params.tradeId)) {
      linkedTrade = await Trade.findOne({ _id: params.tradeId, userId: uId });
    }

    const resolvedAccountId =
      linkedTrade?.accountId ||
      (params.accountId && mongoose.Types.ObjectId.isValid(params.accountId)
        ? new mongoose.Types.ObjectId(params.accountId)
        : undefined);

    const ext = extFromMime(params.mimeType);
    const prefix = isEodBrief ? 'eod_brief' : 'voice';
    const safeFilename = `${prefix}_${linkedTrade ? linkedTrade._id.toString() : uId.toString()}_${Date.now()}_${crypto
      .randomBytes(4)
      .toString('hex')}${ext}`;

    const storage = getStorage();
    await storage.save(safeFilename, params.audioBuffer, params.mimeType);

    const durationSeconds = Math.max(0, Math.round(Number(params.durationSeconds) || 0));
    const durationText = durationSeconds > 0 ? `${durationSeconds}s` : 'Audio';
    const sourceLabel =
      params.source === 'TELEGRAM'
        ? 'Telegram'
        : params.source === 'UPLOAD'
        ? 'Upload'
        : params.source === 'TEXT_TO_VOICE'
        ? 'Text-to-Voice'
        : params.source === 'TEXT_NOTE'
        ? 'Written Note'
        : 'Web Mic';

    const recordedPhase: VoiceNotePhase =
      params.recordedPhase || (linkedTrade ? (linkedTrade.status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE') : 'DAILY');

    const journalDate =
      (params.journalDate && /^\d{4}-\d{2}-\d{2}$/.test(params.journalDate) ? params.journalDate : undefined) ||
      (linkedTrade?.tradeDate ? new Date(linkedTrade.tradeDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));

    const phaseDisplay =
      recordedPhase === 'EOD_BRIEF'
        ? '🌙 EOD Voice Brief'
        : recordedPhase === 'PRE_TRADE'
        ? '🎯 Pre-Trade Voice Reflection'
        : recordedPhase === 'IN_TRADE'
        ? '⚡ In-Trade Voice Reflection'
        : recordedPhase === 'POST_TRADE'
        ? '✅ Post-Trade Voice Reflection'
        : '🎙️ Voice Reflection';

    let attachment: IAttachmentDoc;
    try {
      attachment = await Attachment.create({
        userId: uId,
        accountId: resolvedAccountId,
        tradeId: linkedTrade?._id,
        originalName: params.originalName || `${isEodBrief ? 'eod-voice-brief' : 'voice-reflection'}-${Date.now()}${ext}`,
        storedFilename: safeFilename,
        mimeType: params.mimeType,
        sizeBytes: params.audioBuffer.length,
        category: 'VOICE_NOTE',
        description: `${phaseDisplay} (${durationText}) recorded via ${sourceLabel}`,
        voiceMeta: {
          durationSeconds,
          source: params.source,
          recordedPhase,
          transcript: params.caption?.trim() || '',
          transcriptionStatus: params.skipAi ? 'COMPLETED' : 'PENDING',
          title: params.title?.trim() || (isEodBrief ? `EOD Closing Brief — ${journalDate}` : undefined),
          tags: Array.isArray(params.tags) ? params.tags : isEodBrief ? ['EOD_BRIEF'] : [],
          journalDate,
          isPinned: false,
        },
      });
    } catch (dbErr) {
      await storage.delete(safeFilename).catch(() => {});
      throw dbErr;
    }

    if (linkedTrade) {
      if (!linkedTrade.screenshotIds.some((id: any) => id.toString() === attachment._id.toString())) {
        linkedTrade.screenshotIds.push(attachment._id as any);
      }
      const timeIST = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      });
      const notePrefix =
        recordedPhase === 'PRE_TRADE'
          ? '🎯 Pre-Trade'
          : recordedPhase === 'IN_TRADE'
          ? '⚡ In-Trade'
          : recordedPhase === 'POST_TRADE'
          ? '✅ Post-Trade'
          : '🎙️';
      const noteText = `[${timeIST} IST] ${notePrefix} Voice Note (${durationText}) recorded via ${sourceLabel}.`;
      if (!linkedTrade.psychology) linkedTrade.psychology = {} as any;
      const existingNotes = linkedTrade.psychology.notes || '';
      linkedTrade.psychology.notes = existingNotes ? `${existingNotes}\n${noteText}` : noteText;

      linkedTrade.auditLog.push({
        action: 'VOICE_REFLECTION_ATTACHED',
        timestamp: new Date(),
        details: {
          attachmentId: attachment._id.toString(),
          recordedPhase,
          duration: durationSeconds,
          sizeBytes: params.audioBuffer.length,
          source: params.source,
        },
        changedBy: params.source === 'TELEGRAM' ? 'telegram' : 'user',
      });
      await linkedTrade.save();
      await this.syncTradeVoiceNoteCount(linkedTrade._id);
    }

    if (!params.skipAi) {
      try {
        const aiResult = await AiVoiceJournalService.processVoiceMessage({
          userId: uId,
          audioBuffer: params.audioBuffer,
          mimeType: params.mimeType,
          caption: params.caption,
          tradeId: linkedTrade?._id,
          recordedPhase,
          journalDate,
          accountId: resolvedAccountId,
        });

        attachment.voiceMeta = {
          ...(attachment.voiceMeta || {}),
          durationSeconds,
          source: params.source,
          recordedPhase,
          transcript: aiResult.transcription,
          transcriptionStatus: aiResult.transcriptionStatus,
          transcriptionError: aiResult.transcriptionError,
          emotionalState: aiResult.emotionalState,
          disciplineScore: aiResult.disciplineScore,
          lessonsLearned: aiResult.lessonsLearned,
          nextDayPlan: aiResult.nextDayPlan,
          marketConditions: aiResult.marketConditions,
          marketBias: aiResult.marketBias,
          identifiedMistakes: aiResult.identifiedMistakes,
          journalDate,
          modelUsed: aiResult.modelUsed,
          title: params.title?.trim() || attachment.voiceMeta?.title,
          tags: Array.isArray(params.tags) ? params.tags : attachment.voiceMeta?.tags || [],
          isPinned: Boolean(attachment.voiceMeta?.isPinned),
        };
        attachment.markModified('voiceMeta');
        await attachment.save();
      } catch (aiErr: any) {
        attachment.voiceMeta = {
          ...(attachment.voiceMeta || {}),
          transcriptionStatus: 'FAILED',
          transcriptionError: aiErr?.message || 'AI transcription error',
        };
        attachment.markModified('voiceMeta');
        await attachment.save();
      }
    }

    const hydrated = await this.hydrateVoiceNotes(uId, [attachment.toObject()]);
    return hydrated[0];
  }

  /**
   * Creates a Pre-Trade / In-Trade / Post-Trade / EOD / Daily reflection directly from written text,
   * optionally converting the written text into playable MP3 voice audio (Text-to-Voice),
   * and running AI psychology/lesson extraction on the written transcript.
   */
  static async createTextReflection(params: {
    userId: string | mongoose.Types.ObjectId;
    textContent: string;
    convertToVoice?: boolean;
    recordedPhase?: VoiceNotePhase;
    tradeId?: string | mongoose.Types.ObjectId;
    accountId?: string | mongoose.Types.ObjectId;
    journalDate?: string;
    title?: string;
    tags?: string[];
  }): Promise<IVoiceNote> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const cleanText = String(params.textContent || '').trim();
    if (!cleanText) {
      throw new Error('Reflection text cannot be empty.');
    }

    const wantVoice = params.convertToVoice !== false;
    let fileBuffer: Buffer = Buffer.from(cleanText, 'utf-8');
    let mimeType = 'text/plain';
    let ext = '.txt';
    let durationSeconds = 0;
    let source: VoiceNoteSource = 'TEXT_NOTE';

    if (wantVoice) {
      try {
        const tts = await TextToSpeechService.synthesizeToMp3(cleanText);
        fileBuffer = tts.buffer;
        mimeType = tts.mimeType;
        ext = '.mp3';
        durationSeconds = tts.durationSeconds;
        source = 'TEXT_TO_VOICE';
      } catch (ttsErr: any) {
        console.warn('[VoiceNoteService] TTS synthesis failed, saving as written text note:', ttsErr?.message || ttsErr);
      }
    }

    await QuotaService.assertStorageQuota(uId, fileBuffer.length);
    await QuotaService.assertVoiceNoteDailyQuota(uId);

    const isEodBrief = params.recordedPhase === 'EOD_BRIEF';
    let linkedTrade: any = null;
    if (!isEodBrief && params.tradeId && mongoose.Types.ObjectId.isValid(params.tradeId)) {
      linkedTrade = await Trade.findOne({ _id: params.tradeId, userId: uId });
    }

    const resolvedAccountId =
      linkedTrade?.accountId ||
      (params.accountId && mongoose.Types.ObjectId.isValid(params.accountId)
        ? new mongoose.Types.ObjectId(params.accountId)
        : undefined);

    const prefix = isEodBrief ? 'eod_brief' : source === 'TEXT_TO_VOICE' ? 'tts_voice' : 'text_reflection';
    const safeFilename = `${prefix}_${linkedTrade ? linkedTrade._id.toString() : uId.toString()}_${Date.now()}_${crypto
      .randomBytes(4)
      .toString('hex')}${ext}`;

    const storage = getStorage();
    await storage.save(safeFilename, fileBuffer, mimeType);

    const recordedPhase: VoiceNotePhase =
      params.recordedPhase || (linkedTrade ? (linkedTrade.status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE') : 'DAILY');

    const journalDate =
      (params.journalDate && /^\d{4}-\d{2}-\d{2}$/.test(params.journalDate) ? params.journalDate : undefined) ||
      (linkedTrade?.tradeDate ? new Date(linkedTrade.tradeDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));

    const phaseDisplay =
      recordedPhase === 'EOD_BRIEF'
        ? '🌙 EOD Closing Brief'
        : recordedPhase === 'PRE_TRADE'
        ? '🎯 Pre-Trade Reflection'
        : recordedPhase === 'IN_TRADE'
        ? '⚡ In-Trade Reflection'
        : recordedPhase === 'POST_TRADE'
        ? '✅ Post-Trade Reflection'
        : '✍️ Session Reflection';
    const sourceLabel = source === 'TEXT_TO_VOICE' ? 'Text-to-Voice' : 'Written Note';
    const durationText = durationSeconds > 0 ? `${durationSeconds}s` : 'Text';

    let attachment: IAttachmentDoc;
    try {
      attachment = await Attachment.create({
        userId: uId,
        accountId: resolvedAccountId,
        tradeId: linkedTrade?._id,
        originalName: `${isEodBrief ? 'eod-brief' : 'reflection'}-${Date.now()}${ext}`,
        storedFilename: safeFilename,
        mimeType,
        sizeBytes: fileBuffer.length,
        category: 'VOICE_NOTE',
        description: `${phaseDisplay} (${durationText}) created via ${sourceLabel}`,
        voiceMeta: {
          durationSeconds,
          source,
          recordedPhase,
          transcript: cleanText,
          transcriptionStatus: 'COMPLETED',
          title: params.title?.trim() || (isEodBrief ? `EOD Closing Brief — ${journalDate}` : undefined),
          tags: Array.isArray(params.tags) ? params.tags : isEodBrief ? ['EOD_BRIEF'] : [],
          journalDate,
          isPinned: false,
        },
      });
    } catch (dbErr) {
      await storage.delete(safeFilename).catch(() => {});
      throw dbErr;
    }

    // Run AI lesson/plan enrichment on the written transcript (non-fatal if AI unavailable)
    try {
      const rephrase = await AiVoiceJournalService.rephraseTranscript({
        userId: uId,
        transcript: cleanText,
        recordedPhase,
        symbol: linkedTrade?.symbol,
      });

      attachment.voiceMeta = {
        ...(attachment.voiceMeta || {}),
        // Preserve the user's exact written words as transcript while enriching with AI insights
        transcript: cleanText,
        transcriptionStatus: 'COMPLETED',
        lessonsLearned: rephrase.lessonsLearned || attachment.voiceMeta?.lessonsLearned,
        nextDayPlan: rephrase.nextDayPlan || attachment.voiceMeta?.nextDayPlan,
        modelUsed: rephrase.modelUsed || attachment.voiceMeta?.modelUsed,
      };
      attachment.markModified('voiceMeta');
      await attachment.save();
    } catch {
      // Keep the saved written reflection cleanly even if AI quota/key is unavailable
    }

    if (linkedTrade) {
      if (!linkedTrade.screenshotIds.some((id: any) => id.toString() === attachment._id.toString())) {
        linkedTrade.screenshotIds.push(attachment._id as any);
      }
      const timeIST = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      });
      const notePrefix =
        recordedPhase === 'PRE_TRADE'
          ? '🎯 Pre-Trade'
          : recordedPhase === 'IN_TRADE'
          ? '⚡ In-Trade'
          : recordedPhase === 'POST_TRADE'
          ? '✅ Post-Trade'
          : '✍️';
      const noteText = `[${timeIST} IST] ${notePrefix} Reflection (${sourceLabel}): ${cleanText.slice(0, 220)}`;
      if (!linkedTrade.psychology) linkedTrade.psychology = {} as any;
      const existingNotes = linkedTrade.psychology.notes || '';
      linkedTrade.psychology.notes = existingNotes ? `${existingNotes}\n${noteText}` : noteText;
      if (attachment.voiceMeta?.lessonsLearned && !linkedTrade.psychology.lessonsLearned) {
        linkedTrade.psychology.lessonsLearned = attachment.voiceMeta.lessonsLearned;
      }
      if (attachment.voiceMeta?.emotionalState && !linkedTrade.psychology.emotionAfter) {
        linkedTrade.psychology.emotionAfter = attachment.voiceMeta.emotionalState;
      }

      linkedTrade.auditLog.push({
        action: 'VOICE_REFLECTION_ATTACHED',
        timestamp: new Date(),
        details: {
          attachmentId: attachment._id.toString(),
          recordedPhase,
          duration: durationSeconds,
          sizeBytes: fileBuffer.length,
          source,
        },
        changedBy: 'user',
      });
      await linkedTrade.save();
      await this.syncTradeVoiceNoteCount(linkedTrade._id);
    }

    const hydrated = await this.hydrateVoiceNotes(uId, [attachment.toObject()]);
    return hydrated[0];
  }

  /**
   * Converts an existing written reflection (or updated transcript) into playable MP3 voice audio
   * and attaches it to the Attachment record in storage.
   */
  static async convertTextNoteToVoice(params: {
    userId: string | mongoose.Types.ObjectId;
    id: string;
  }): Promise<IVoiceNote | null> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const att = await Attachment.findOne({ _id: params.id, userId: uId });
    if (!att) return null;

    const textToSpeak = String(att.voiceMeta?.transcript || '').trim();
    if (!textToSpeak || textToSpeak === PLACEHOLDER_TRANSCRIPT) {
      throw new Error('No written transcript available to convert to voice.');
    }

    const tts = await TextToSpeechService.synthesizeToMp3(textToSpeak);
    await QuotaService.assertStorageQuota(uId, tts.buffer.length);

    const storage = getStorage();
    const oldFilename = att.storedFilename;
    const newFilename = `tts_voice_${att.tradeId ? att.tradeId.toString() : uId.toString()}_${Date.now()}_${crypto
      .randomBytes(4)
      .toString('hex')}.mp3`;

    await storage.save(newFilename, tts.buffer, tts.mimeType);

    att.storedFilename = newFilename;
    att.originalName = `${(att.voiceMeta?.title || 'voice-reflection').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'voice-reflection'}.mp3`;
    att.mimeType = tts.mimeType;
    att.sizeBytes = tts.buffer.length;
    att.category = 'VOICE_NOTE';
    att.voiceMeta = {
      ...(att.voiceMeta || {}),
      durationSeconds: tts.durationSeconds,
      source: 'TEXT_TO_VOICE',
    };
    att.markModified('voiceMeta');
    await att.save();

    if (oldFilename && oldFilename !== newFilename) {
      await storage.delete(oldFilename).catch(() => {});
    }

    const hydrated = await this.hydrateVoiceNotes(uId, [att.toObject()]);
    return hydrated[0];
  }

  /**
   * Updates voice note metadata (title, transcript, lessons, nextDayPlan, marketConditions,
   * emotion, discipline, pin, tags, phase) and cleanly supports linking / re-linking / unlinking a Trade.
   */
  static async updateVoiceNote(params: {
    userId: string | mongoose.Types.ObjectId;
    id: string;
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
      recordedPhase?: VoiceNotePhase;
      isPinned?: boolean;
      tags?: string[];
      tradeId?: string | null;
      autoRephrase?: boolean;
    };
  }): Promise<IVoiceNote | null> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const att = await Attachment.findOne({ _id: params.id, userId: uId });
    if (!att) return null;

    const oldTradeId = att.tradeId ? att.tradeId.toString() : null;
    let newTradeId = oldTradeId;

    // Switching to EOD_BRIEF unlinks single trade automatically unless explicitly passed
    const effectiveTradeId =
      params.patch.tradeId !== undefined
        ? params.patch.tradeId
        : params.patch.recordedPhase === 'EOD_BRIEF'
        ? null
        : undefined;

    if (effectiveTradeId !== undefined) {
      if (effectiveTradeId === null || effectiveTradeId === '') {
        newTradeId = null;
        att.tradeId = undefined;
      } else if (mongoose.Types.ObjectId.isValid(effectiveTradeId)) {
        const targetTrade = await Trade.findOne({ _id: effectiveTradeId, userId: uId });
        if (!targetTrade) {
          throw new Error('TARGET_TRADE_NOT_FOUND');
        }
        newTradeId = targetTrade._id.toString();
        att.tradeId = targetTrade._id as any;
        att.accountId = targetTrade.accountId as any;
      }
    }

    att.category = 'VOICE_NOTE';
    const prevVm = { ...(att.voiceMeta || {}) };
    const vm = { ...(att.voiceMeta || {}) };

    if (params.patch.title !== undefined) vm.title = params.patch.title.trim() || undefined;
    if (params.patch.transcript !== undefined) {
      vm.transcript = params.patch.transcript.trim();
      if (vm.transcript && vm.transcript !== PLACEHOLDER_TRANSCRIPT) {
        vm.transcriptionStatus = 'COMPLETED';
        vm.transcriptionError = undefined;
      }
    }
    if (params.patch.lessonsLearned !== undefined) vm.lessonsLearned = params.patch.lessonsLearned.trim();
    if (params.patch.nextDayPlan !== undefined) vm.nextDayPlan = params.patch.nextDayPlan.trim() || undefined;
    if (params.patch.marketConditions !== undefined) vm.marketConditions = params.patch.marketConditions.trim() || undefined;
    if (params.patch.marketBias !== undefined) vm.marketBias = params.patch.marketBias;
    if (params.patch.emotionalState !== undefined) vm.emotionalState = params.patch.emotionalState.toUpperCase().trim();
    if (params.patch.disciplineScore !== undefined) {
      const s = Number(params.patch.disciplineScore);
      if (Number.isFinite(s)) vm.disciplineScore = Math.min(5, Math.max(1, Math.round(s)));
    }
    if (params.patch.identifiedMistakes !== undefined) vm.identifiedMistakes = params.patch.identifiedMistakes;
    if (params.patch.recordedPhase !== undefined) vm.recordedPhase = params.patch.recordedPhase;
    if (params.patch.isPinned !== undefined) vm.isPinned = Boolean(params.patch.isPinned);
    if (params.patch.tags !== undefined) vm.tags = params.patch.tags;

    // Optional automatic AI English polishing on save/edit (graceful fallback if AI unavailable)
    const shouldRephrase =
      params.patch.autoRephrase === true &&
      (Boolean(vm.transcript && vm.transcript !== PLACEHOLDER_TRANSCRIPT) ||
        Boolean(vm.lessonsLearned) ||
        Boolean(vm.nextDayPlan));

    if (shouldRephrase) {
      let tradeSymbol: string | undefined;
      if (att.tradeId) {
        const linked = await Trade.findById(att.tradeId).select('symbol').lean();
        tradeSymbol = linked?.symbol;
      }
      const polished = await AiVoiceJournalService.rephraseTranscript({
        userId: uId,
        transcript: params.patch.transcript !== undefined ? vm.transcript : undefined,
        lessonsLearned: params.patch.lessonsLearned !== undefined ? vm.lessonsLearned : undefined,
        nextDayPlan: params.patch.nextDayPlan !== undefined ? vm.nextDayPlan : undefined,
        recordedPhase: vm.recordedPhase,
        symbol: tradeSymbol,
      });
      if (polished.rephrased) {
        if (params.patch.transcript !== undefined && polished.transcript) {
          vm.transcript = polished.transcript;
        }
        if (params.patch.lessonsLearned !== undefined && polished.lessonsLearned) {
          vm.lessonsLearned = polished.lessonsLearned;
        }
        if (params.patch.nextDayPlan !== undefined && polished.nextDayPlan) {
          vm.nextDayPlan = polished.nextDayPlan;
        }
        if (polished.modelUsed) {
          vm.modelUsed = polished.modelUsed;
        }
      }
    }

    att.voiceMeta = vm as any;
    att.markModified('voiceMeta');
    await att.save();

    if (oldTradeId !== newTradeId) {
      if (oldTradeId) {
        await Trade.updateOne({ _id: oldTradeId, userId: uId }, { $pull: { screenshotIds: att._id } });
        await this.syncTradeVoiceNoteCount(oldTradeId);
      }
      if (newTradeId) {
        await Trade.updateOne({ _id: newTradeId, userId: uId }, { $addToSet: { screenshotIds: att._id } });
        await this.syncTradeVoiceNoteCount(newTradeId);
      }
    }

    // Re-sync edited voice fields (emotionBefore/During/After, disciplineScore, mistakes, lesson, thesis) back to linked Trade
    if (att.tradeId) {
      await this.syncVoiceNoteEditsToLinkedTrade({
        userId: uId,
        tradeId: att.tradeId,
        prevVm,
        nextVm: vm,
        changedFields: {
          transcript: params.patch.transcript !== undefined,
          lessonsLearned: params.patch.lessonsLearned !== undefined,
          emotionalState: params.patch.emotionalState !== undefined || params.patch.recordedPhase !== undefined || oldTradeId !== newTradeId,
          disciplineScore: params.patch.disciplineScore !== undefined,
          identifiedMistakes: params.patch.identifiedMistakes !== undefined,
          recordedPhase: params.patch.recordedPhase !== undefined,
        },
      });
    }

    const hydrated = await this.hydrateVoiceNotes(uId, [att.toObject()]);
    return hydrated[0];
  }

  /**
   * Re-syncs edited or AI-polished voice note fields back to its linked Trade document atomically
   * so Trade psychology & thesis never go stale after correcting a voice note.
   */
  private static async syncVoiceNoteEditsToLinkedTrade(params: {
    userId: mongoose.Types.ObjectId;
    tradeId: mongoose.Types.ObjectId;
    prevVm: Record<string, any>;
    nextVm: Record<string, any>;
    changedFields: {
      transcript?: boolean;
      lessonsLearned?: boolean;
      emotionalState?: boolean;
      disciplineScore?: boolean;
      identifiedMistakes?: boolean;
      recordedPhase?: boolean;
    };
  }): Promise<void> {
    try {
      const { userId, tradeId, prevVm, nextVm, changedFields } = params;
      const trade = await Trade.findOne({ _id: tradeId, userId }).lean();
      if (!trade) return;

      const phaseUpper = String(nextVm.recordedPhase || 'POST_TRADE').toUpperCase();
      const setFields: Record<string, any> = {};

      if (changedFields.emotionalState && nextVm.emotionalState) {
        if (phaseUpper === 'PRE_TRADE') {
          setFields['psychology.emotionBefore'] = nextVm.emotionalState;
        } else if (phaseUpper === 'IN_TRADE') {
          setFields['psychology.emotionDuring'] = nextVm.emotionalState;
        } else if (phaseUpper === 'POST_TRADE') {
          setFields['psychology.emotionAfter'] = nextVm.emotionalState;
        }
      }

      if (changedFields.disciplineScore && typeof nextVm.disciplineScore === 'number') {
        setFields['psychology.disciplineScore'] = nextVm.disciplineScore;
      }

      if (changedFields.lessonsLearned && nextVm.lessonsLearned !== undefined) {
        const oldLesson = String(prevVm.lessonsLearned || '').trim();
        const currentTradeLesson = String((trade.psychology as any)?.lessonsLearned || '').trim();
        if (phaseUpper === 'POST_TRADE' || !currentTradeLesson || (oldLesson && currentTradeLesson === oldLesson)) {
          setFields['psychology.lessonsLearned'] = nextVm.lessonsLearned;
        }
      }

      if (changedFields.transcript && nextVm.transcript) {
        const oldTr = String(prevVm.transcript || '').trim();
        const newTr = String(nextVm.transcript || '').trim();
        if (phaseUpper === 'PRE_TRADE') {
          const curRationale = String((trade.thesis as any)?.entryRationale || '').trim();
          if (!curRationale || (oldTr && curRationale === oldTr)) {
            setFields['thesis.entryRationale'] = newTr;
          }
        }
        const curNotes = String((trade.psychology as any)?.notes || '');
        if (oldTr && oldTr !== newTr && curNotes.includes(oldTr)) {
          setFields['psychology.notes'] = curNotes.split(oldTr).join(newTr);
        }
      }

      if (changedFields.identifiedMistakes && Array.isArray(nextVm.identifiedMistakes)) {
        const oldSet = new Set<string>(Array.isArray(prevVm.identifiedMistakes) ? prevVm.identifiedMistakes : []);
        const newList: string[] = nextVm.identifiedMistakes
          .map((m: any) => String(m || '').trim())
          .filter(Boolean);
        const newSet = new Set<string>(newList);
        const existingTradeMistakes: string[] = Array.isArray((trade.psychology as any)?.mistakes)
          ? (trade.psychology as any).mistakes
          : [];
        const kept = existingTradeMistakes.filter((m) => !(oldSet.has(m) && !newSet.has(m)));
        const merged = Array.from(new Set([...kept, ...newList]));
        setFields['psychology.mistakes'] = merged;
      }

      if (Object.keys(setFields).length > 0) {
        await Trade.updateOne({ _id: tradeId, userId }, { $set: setFields });
      }
    } catch (err: any) {
      console.warn('[VoiceNoteService] syncVoiceNoteEditsToLinkedTrade failed:', err?.message || err);
    }
  }

  /**
   * One-click AI English polishing for an existing voice note (rephrases transcript, lesson & plan
   * into clear, fluent English while preserving exact trading details).
   */
  static async rephraseVoiceNote(params: {
    userId: string | mongoose.Types.ObjectId;
    id: string;
  }): Promise<IVoiceNote | null> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const att = await Attachment.findOne({ _id: params.id, userId: uId });
    if (!att) return null;

    const prevVm = { ...(att.voiceMeta || {}) };
    const vm = { ...(att.voiceMeta || {}) };
    const currentTranscript = vm.transcript && vm.transcript !== PLACEHOLDER_TRANSCRIPT ? vm.transcript : undefined;
    if (!currentTranscript && !vm.lessonsLearned && !vm.nextDayPlan) {
      const hydrated = await this.hydrateVoiceNotes(uId, [att.toObject()]);
      return hydrated[0];
    }

    let tradeSymbol: string | undefined;
    if (att.tradeId) {
      const linked = await Trade.findById(att.tradeId).select('symbol').lean();
      tradeSymbol = linked?.symbol;
    }

    const polished = await AiVoiceJournalService.rephraseTranscript({
      userId: uId,
      transcript: currentTranscript,
      lessonsLearned: vm.lessonsLearned,
      nextDayPlan: vm.nextDayPlan,
      recordedPhase: vm.recordedPhase,
      symbol: tradeSymbol,
    });

    if (polished.rephrased) {
      if (polished.transcript) vm.transcript = polished.transcript;
      if (polished.lessonsLearned) vm.lessonsLearned = polished.lessonsLearned;
      if (polished.nextDayPlan) vm.nextDayPlan = polished.nextDayPlan;
      if (polished.modelUsed) vm.modelUsed = polished.modelUsed;
      att.voiceMeta = vm as any;
      att.markModified('voiceMeta');
      await att.save();

      if (att.tradeId) {
        await this.syncVoiceNoteEditsToLinkedTrade({
          userId: uId,
          tradeId: att.tradeId,
          prevVm,
          nextVm: vm,
          changedFields: {
            transcript: Boolean(polished.transcript),
            lessonsLearned: Boolean(polished.lessonsLearned),
          },
        });
      }
    }

    const hydrated = await this.hydrateVoiceNotes(uId, [att.toObject()]);
    return hydrated[0];
  }

  /**
   * Streams the stored audio back from Cloudflare R2 and re-runs Gemini AI transcription.
   */
  static async retryTranscribe(params: {
    userId: string | mongoose.Types.ObjectId;
    id: string;
  }): Promise<IVoiceNote | null> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const att = await Attachment.findOne({ _id: params.id, userId: uId });
    if (!att) return null;

    const storage = getStorage();
    const stream = await storage.read(att.storedFilename);
    const audioBuffer = await streamToBuffer(stream);

    const isEod = att.voiceMeta?.recordedPhase === 'EOD_BRIEF';
    const journalDate =
      att.voiceMeta?.journalDate ||
      (att.createdAt ? new Date(att.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));

    const aiResult = await AiVoiceJournalService.processVoiceMessage({
      userId: uId,
      audioBuffer,
      mimeType: att.mimeType,
      tradeId: isEod ? undefined : att.tradeId,
      recordedPhase: att.voiceMeta?.recordedPhase || (isEod ? 'EOD_BRIEF' : 'POST_TRADE'),
      journalDate,
      accountId: att.accountId,
    });

    att.category = 'VOICE_NOTE';
    att.voiceMeta = {
      ...(att.voiceMeta || {}),
      transcript: aiResult.transcription,
      transcriptionStatus: aiResult.transcriptionStatus,
      transcriptionError: aiResult.transcriptionError,
      emotionalState: aiResult.emotionalState,
      disciplineScore: aiResult.disciplineScore,
      lessonsLearned: aiResult.lessonsLearned,
      nextDayPlan: aiResult.nextDayPlan || att.voiceMeta?.nextDayPlan,
      marketConditions: aiResult.marketConditions || att.voiceMeta?.marketConditions,
      marketBias: aiResult.marketBias || att.voiceMeta?.marketBias,
      identifiedMistakes: aiResult.identifiedMistakes,
      modelUsed: aiResult.modelUsed,
    };
    att.markModified('voiceMeta');
    await att.save();

    const hydrated = await this.hydrateVoiceNotes(uId, [att.toObject()]);
    return hydrated[0];
  }

  /**
   * Deletes a voice note cleanly from Cloudflare R2, Trade.screenshotIds, voiceNoteCount, and MongoDB.
   */
  static async deleteVoiceNote(params: {
    userId: string | mongoose.Types.ObjectId;
    id: string;
  }): Promise<boolean> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const att = await Attachment.findOne({ _id: params.id, userId: uId });
    if (!att) return false;

    const storage = getStorage();
    try {
      await storage.delete(att.storedFilename);
    } catch {
      // Ignore missing object in R2 during cleanup
    }

    const linkedTradeId = att.tradeId;
    await Attachment.deleteOne({ _id: att._id });

    if (linkedTradeId) {
      await Trade.updateOne({ _id: linkedTradeId, userId: uId }, { $pull: { screenshotIds: att._id } });
      await this.syncTradeVoiceNoteCount(linkedTradeId);
    }

    return true;
  }

  /**
   * Auto-attaches any recent unlinked PRE_TRADE voice notes (recorded before trade execution
   * via Pre-Trade Checklist, Trade Form, Voice Vault, or Telegram `/pre`) to a newly created trade.
   * Matches explicitly passed `explicitVoiceNoteIds` and/or unlinked PRE_TRADE notes recorded
   * within `windowMinutes` (default 180m) before the trade's entryTime for the same account/symbol.
   */
  static async attachPreTradeVoiceNotesToTrade(
    trade: {
      _id: mongoose.Types.ObjectId | string;
      userId: mongoose.Types.ObjectId | string;
      accountId?: mongoose.Types.ObjectId | string;
      symbol?: string;
      underlying?: string;
      entryTime?: Date | string;
    },
    options?: {
      explicitVoiceNoteIds?: string[];
      windowMinutes?: number;
    }
  ): Promise<number> {
    try {
      const uId = typeof trade.userId === 'string' ? new mongoose.Types.ObjectId(trade.userId) : trade.userId;
      const tId = typeof trade._id === 'string' ? new mongoose.Types.ObjectId(trade._id) : trade._id;
      const accId = trade.accountId
        ? typeof trade.accountId === 'string'
          ? new mongoose.Types.ObjectId(trade.accountId)
          : trade.accountId
        : undefined;

      const explicitIds = (options?.explicitVoiceNoteIds || [])
        .filter((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

      const entryTs = trade.entryTime ? new Date(trade.entryTime).getTime() : Date.now();
      const windowMs = (options?.windowMinutes ?? 180) * 60 * 1000;
      const windowStart = new Date(entryTs - windowMs);
      const windowEnd = new Date(Math.max(entryTs, Date.now()) + 5 * 60 * 1000);

      const orConditions: any[] = [
        {
          'voiceMeta.recordedPhase': 'PRE_TRADE',
          $or: [{ tradeId: { $exists: false } }, { tradeId: null }],
          createdAt: { $gte: windowStart, $lte: windowEnd },
        },
      ];
      if (explicitIds.length > 0) {
        orConditions.push({ _id: { $in: explicitIds } });
      }

      const candidates = await Attachment.find({
        userId: uId,
        category: 'VOICE_NOTE',
        $or: orConditions,
      })
        .sort({ createdAt: 1 })
        .lean();

      if (candidates.length === 0) return 0;

      const normSym = (s?: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const tradeSyms = new Set([normSym(trade.symbol), normSym(trade.underlying)].filter(Boolean));
      const explicitSet = new Set(explicitIds.map((id) => id.toString()));

      const matched = candidates.filter((att: any) => {
        // Explicit IDs from Pre-Trade Checklist / Trade Form always attach
        if (explicitSet.has(att._id.toString())) return true;

        // Already linked to another trade? Skip.
        if (att.tradeId) return false;

        // If note was scoped to a specific account, require matching account
        if (att.accountId && accId && att.accountId.toString() !== accId.toString()) {
          return false;
        }

        // If note carries a PRE_SYMBOL:<SYM> tag, require symbol match
        const tags: string[] = Array.isArray(att.voiceMeta?.tags) ? att.voiceMeta.tags : [];
        const preSymTag = tags.find((tg) => String(tg).toUpperCase().startsWith('PRE_SYMBOL:'));
        if (preSymTag && tradeSyms.size > 0) {
          const taggedSym = normSym(preSymTag.slice('PRE_SYMBOL:'.length));
          if (taggedSym) {
            const symMatches = Array.from(tradeSyms).some(
              (ts) => ts === taggedSym || ts.includes(taggedSym) || taggedSym.includes(ts)
            );
            if (!symMatches) return false;
          }
        }
        return true;
      });

      if (matched.length === 0) return 0;

      const matchedIds = matched.map((m: any) => m._id);
      await Attachment.updateMany(
        { _id: { $in: matchedIds }, userId: uId },
        {
          $set: {
            tradeId: tId,
            ...(accId ? { accountId: accId } : {}),
          },
        }
      );

      // Enrich the newly created trade with emotionBefore, entryRationale (if empty), and screenshotIds
      const liveTrade = await Trade.findOne({ _id: tId, userId: uId });
      if (liveTrade) {
        const latestPre: any = matched[matched.length - 1];
        const vm = latestPre?.voiceMeta || {};
        const setFields: Record<string, any> = {};
        if (vm.emotionalState && !liveTrade.psychology?.emotionBefore) {
          setFields['psychology.emotionBefore'] = vm.emotionalState;
        }
        if (vm.transcript && !liveTrade.thesis?.entryRationale) {
          setFields['thesis.entryRationale'] = vm.transcript;
        }
        const preNotesLines = matched
          .map((m: any) => {
            const tr = m.voiceMeta?.transcript;
            const em = m.voiceMeta?.emotionalState || 'CALM';
            return tr ? `🎯 **Pre-Trade Voice (Auto-Linked):** "${tr}" (Mindset: ${em})` : null;
          })
          .filter(Boolean);
        if (preNotesLines.length > 0) {
          const existing = liveTrade.psychology?.notes || '';
          setFields['psychology.notes'] = existing
            ? `${existing}\n\n${preNotesLines.join('\n')}`
            : preNotesLines.join('\n');
        }

        await Trade.updateOne(
          { _id: tId, userId: uId },
          {
            ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {}),
            $addToSet: { screenshotIds: { $each: matchedIds } },
            $push: {
              auditLog: {
                action: 'PRE_TRADE_VOICE_AUTO_ATTACHED',
                timestamp: new Date(),
                details: {
                  attachmentIds: matchedIds.map((id: any) => id.toString()),
                  count: matchedIds.length,
                },
                changedBy: 'system',
              },
            },
          }
        );
        await this.syncTradeVoiceNoteCount(tId);
      }

      return matched.length;
    } catch (err) {
      console.warn('[VoiceNoteService] attachPreTradeVoiceNotesToTrade failed:', (err as any)?.message || err);
      return 0;
    }
  }
}
