/**
 * SetupMint - AI Voice Synthesis & Journal Writing Assistant Service
 *
 * Bridges recorded voice scripts (PRE_TRADE, IN_TRADE, POST_TRADE, DAILY, EOD_BRIEF)
 * across the entire SetupMint AI Suite:
 * 1. Daily Journal Synthesis from all of a day's voice scripts
 * 2. 3-Stage Trade Story Synthesis ("Before vs. During vs. After" Drift Audit)
 * 3. Voice Vault Multi-Note AI Digest
 * 4. Compact Voice Context Builders for AI Coach, Weekly Review, Trade AI, and Copilot
 * 5. Interactive Journal Writing Assistant (Polish English, Expand Bullets, Extract Rule)
 * 6. 1-Click Rule Promoter to User.preTradeChecklistSettings.globalRules
 * 7. Spoken Pre-Trade Mindset Warning detector
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { addByCurrency, byCurrencyToNumbers } from '@tradevault/financial-engine';
import {
  DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
  type ChecklistRuleCategory,
  type IDailyVoiceJournalSynthesis,
  type IJournalAiWriteResult,
  type IPromoteChecklistRuleResult,
  type ITradeVoiceStorySynthesis,
  type IVoiceDigestSummary,
  type IVoiceSuggestedRule,
  type JournalAiWriteAction,
  type VoiceNotePhase,
} from '@tradevault/shared';
import { Attachment, DailyJournal, Trade, TradingAccount, User } from '../db/models/index.js';
import { AiGatewayService } from './ai-gateway.service.js';

const PLACEHOLDER_TRANSCRIPT = 'Voice reflection recorded.';

const RISK_EMOTIONS = new Set([
  'FRUSTRATED',
  'TILTED',
  'GREEDY',
  'FEARFUL',
  'ANXIOUS',
  'OVERCONFIDENT',
]);

const RISK_MISTAKES = new Set([
  'FOMO_ENTRY',
  'REVENGE_TRADE',
  'OVERSIZED',
  'CHASED_ENTRY',
  'OVERTRADING',
  'IGNORING_STOP_LOSS',
]);

const VALID_RULE_CATEGORIES = new Set<ChecklistRuleCategory>([
  'STRUCTURE',
  'RISK',
  'PSYCHOLOGY',
  'EXECUTION',
]);

function voiceAttachmentCondition() {
  return {
    $or: [
      { category: 'VOICE_NOTE' },
      { mimeType: { $regex: /^audio\//i } },
      { originalName: { $regex: /\.(oga|ogg|opus|webm|mp3|wav|m4a|aac)$/i } },
    ],
  };
}

function cleanTranscript(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === PLACEHOLDER_TRANSCRIPT) return '';
  return trimmed;
}

function humanizeMistake(code: string): string {
  return code
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function normalizeRuleCategory(raw?: string): ChecklistRuleCategory {
  const upper = String(raw || '').trim().toUpperCase() as ChecklistRuleCategory;
  if (VALID_RULE_CATEGORIES.has(upper)) return upper;
  return 'EXECUTION';
}

function inferCategoryFromMistake(mistake: string): ChecklistRuleCategory {
  const upper = mistake.toUpperCase();
  if (
    upper.includes('FOMO') ||
    upper.includes('REVENGE') ||
    upper.includes('OVERTRADING') ||
    upper.includes('TILT')
  ) {
    return 'PSYCHOLOGY';
  }
  if (
    upper.includes('OVERSIZED') ||
    upper.includes('STOP_LOSS') ||
    upper.includes('SL') ||
    upper.includes('RISK')
  ) {
    return 'RISK';
  }
  if (upper.includes('STRUCTURE') || upper.includes('TREND') || upper.includes('HTF')) {
    return 'STRUCTURE';
  }
  return 'EXECUTION';
}

function defaultRuleForMistake(mistake: string): IVoiceSuggestedRule {
  const upper = mistake.toUpperCase();
  const map: Record<string, { label: string; category: ChecklistRuleCategory }> = {
    DID_NOT_BOOK_PROFIT: {
      label: 'Lock partial profits or trail stop to breakeven once trade hits +1.5R',
      category: 'EXECUTION',
    },
    ROUND_TRIP_GIVEBACK: {
      label: 'Never allow a +1R green trade to turn into a full stop-out — move stop to breakeven',
      category: 'RISK',
    },
    FAILED_TO_TRAIL_SL: {
      label: 'Trail stop-loss systematically behind each new market structure swing',
      category: 'RISK',
    },
    HELD_TOO_LONG: {
      label: 'Take planned profit at pre-defined key level instead of hoping for extra extension',
      category: 'EXECUTION',
    },
    EXITED_EARLY: {
      label: 'Do not cut a valid winner before first target unless structure breaks',
      category: 'EXECUTION',
    },
    FOMO_ENTRY: {
      label: 'Wait for candle close confirmation at my planned level — zero FOMO chasing',
      category: 'PSYCHOLOGY',
    },
    CHASED_ENTRY: {
      label: 'Skip entries that have already moved beyond my planned entry zone',
      category: 'EXECUTION',
    },
    REVENGE_TRADE: {
      label: 'Take a mandatory 15-minute cooldown after any losing trade before re-entering',
      category: 'PSYCHOLOGY',
    },
    OVERTRADING: {
      label: 'Stop trading immediately once my daily trade count limit is reached',
      category: 'PSYCHOLOGY',
    },
    OVERSIZED: {
      label: 'Verify position size strictly matches max risk-per-trade before clicking enter',
      category: 'RISK',
    },
    MOVED_STOP_LOSS: {
      label: 'Never widen a stop-loss once the trade is live',
      category: 'RISK',
    },
    IGNORING_STOP_LOSS: {
      label: 'Place a hard stop-loss immediately on entry and respect it without exception',
      category: 'RISK',
    },
  };
  const found = map[upper];
  if (found) {
    return {
      label: found.label,
      category: found.category,
      reason: `Recurring pattern: ${humanizeMistake(upper)}`,
    };
  }
  return {
    label: `Avoid ${humanizeMistake(upper).toLowerCase()} by verifying setup rules before entry`,
    category: inferCategoryFromMistake(upper),
    reason: `Identified in voice reflection`,
  };
}

function sanitizeSuggestedRules(raw: any): IVoiceSuggestedRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: IVoiceSuggestedRule[] = [];
  for (const item of raw) {
    const label =
      typeof item === 'string'
        ? item.trim()
        : typeof item?.label === 'string'
          ? item.label.trim()
          : '';
    if (!label || label.length < 6) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      label: label.slice(0, 180),
      category: normalizeRuleCategory(typeof item === 'object' ? item?.category : undefined),
      reason: typeof item?.reason === 'string' ? item.reason.trim().slice(0, 160) : undefined,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export interface IVoiceContextItem {
  id: string;
  journalDate: string;
  recordedPhase: VoiceNotePhase;
  symbol?: string;
  direction?: string;
  outcome?: string;
  netPnL?: number;
  currency?: string;
  emotionalState?: string;
  disciplineScore?: number;
  identifiedMistakes: string[];
  lessonsLearned?: string;
  nextDayPlan?: string;
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  transcript: string;
  createdAt: string;
}

export class AiVoiceSynthesisService {
  /**
   * Feature #8: Deterministic Spoken Pre-Trade Mindset Warning detector.
   * Returns a calm, actionable warning when a PRE_TRADE voice note signals
   * tilted/anxious/greedy emotion or high-risk mistakes.
   */
  static detectPreTradeMindsetWarning(params: {
    recordedPhase?: string;
    emotionalState?: string;
    identifiedMistakes?: string[];
  }): string | undefined {
    if (params.recordedPhase !== 'PRE_TRADE') return undefined;

    const emotion = (params.emotionalState || '').trim().toUpperCase();
    const mistakes = (params.identifiedMistakes || []).map((m) => String(m).trim().toUpperCase());

    const hasRiskEmotion = Boolean(emotion && RISK_EMOTIONS.has(emotion));
    const riskyMistakes = mistakes.filter((m) => RISK_MISTAKES.has(m));

    if (!hasRiskEmotion && riskyMistakes.length === 0) {
      return undefined;
    }

    const signals: string[] = [];
    if (hasRiskEmotion) {
      signals.push(`state sounds ${emotion}`);
    }
    if (riskyMistakes.length > 0) {
      signals.push(`flagged ${riskyMistakes.map(humanizeMistake).join(', ')}`);
    }

    return `Pre-trade mindset alert (${signals.join(' · ')}): pause 60 seconds, verify every checklist rule is green, and cut size or stand aside if this isn't an A+ setup.`;
  }

  /**
   * Fetches hydrated voice notes for a date range (inclusive YYYY-MM-DD) and optional accountId,
   * formatted as both structured items and a compact prompt string for AI Coach, Weekly Review, and Copilot.
   */
  static async buildVoiceContextForRange(params: {
    userId: string;
    startDate?: string;
    endDate?: string;
    accountId?: string;
    symbol?: string;
    phase?: string;
    emotion?: string;
    search?: string;
    limit?: number;
  }): Promise<{ count: number; notes: IVoiceContextItem[]; promptText: string; byCurrency: Record<string, number> }> {
    const uId = new mongoose.Types.ObjectId(params.userId);
    const limit = Math.min(Math.max(params.limit ?? 25, 1), 80);

    const mongoFilter: any = {
      userId: uId,
      ...voiceAttachmentCondition(),
    };

    if (params.startDate || params.endDate) {
      const dateCond: any = {};
      if (params.startDate) dateCond.$gte = params.startDate;
      if (params.endDate) dateCond.$lte = params.endDate;
      mongoFilter['voiceMeta.journalDate'] = dateCond;
    }

    if (params.phase && params.phase !== 'ALL') {
      mongoFilter['voiceMeta.recordedPhase'] = params.phase;
    }

    if (params.emotion && params.emotion !== 'ALL') {
      mongoFilter['voiceMeta.emotionalState'] = params.emotion;
    }

    // Pull a wider pool if post-filtering by accountId/symbol/search is needed
    const rawDocs = await Attachment.find(mongoFilter)
      .sort({ createdAt: -1 })
      .limit(limit * 3)
      .lean();

    if (rawDocs.length === 0) {
      return { count: 0, notes: [], promptText: '', byCurrency: {} };
    }

    const tradeIds = Array.from(
      new Set(
        rawDocs
          .map((d: any) => d.tradeId?.toString())
          .filter((id): id is string => Boolean(id && mongoose.Types.ObjectId.isValid(id)))
      )
    );

    const trades = tradeIds.length
      ? await Trade.find({ _id: { $in: tradeIds }, userId: uId })
          .select('symbol direction status accountId currency tradeDate calculated')
          .lean()
      : [];
    const tradeMap = new Map<string, any>(trades.map((t: any) => [t._id.toString(), t]));

    const accounts = await TradingAccount.find({ userId: uId }).select('name baseCurrency').lean();
    const accountMap = new Map<string, any>(accounts.map((a: any) => [a._id.toString(), a]));

    const searchLower = params.search?.trim().toLowerCase();
    const symbolUpper = params.symbol?.trim().toUpperCase();

    const filtered: IVoiceContextItem[] = [];
    const seenTradeIds = new Set<string>();
    const currencyTotals: Record<string, Decimal> = {};

    for (const att of rawDocs as any[]) {
      const vm = att.voiceMeta || {};
      const trade = att.tradeId ? tradeMap.get(att.tradeId.toString()) : undefined;
      const resolvedAccountId =
        att.accountId?.toString() || trade?.accountId?.toString() || undefined;

      if (params.accountId && params.accountId !== 'ALL' && resolvedAccountId !== params.accountId) {
        continue;
      }

      if (symbolUpper && trade?.symbol?.toUpperCase() !== symbolUpper) {
        // Also allow matching symbol inside transcript/tags if unlinked
        const tagMatch = Array.isArray(vm.tags) && vm.tags.some((tg: string) => tg.toUpperCase() === symbolUpper);
        const textMatch = String(vm.transcript || '').toUpperCase().includes(symbolUpper);
        if (!tagMatch && !textMatch) continue;
      }

      const transcript = cleanTranscript(vm.transcript);
      const lessonsLearned = (vm.lessonsLearned || '').trim() || undefined;
      const mistakes: string[] = Array.isArray(vm.identifiedMistakes) ? vm.identifiedMistakes : [];

      if (searchLower) {
        const haystack = [
          transcript,
          lessonsLearned || '',
          vm.nextDayPlan || '',
          vm.marketConditions || '',
          trade?.symbol || '',
          vm.emotionalState || '',
          ...mistakes,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchLower)) continue;
      }

      // Skip totally empty/failed audio stubs with no transcript or lesson
      if (!transcript && !lessonsLearned && mistakes.length === 0) continue;

      const createdIso = att.createdAt ? new Date(att.createdAt).toISOString() : new Date().toISOString();
      const journalDate =
        vm.journalDate ||
        (trade?.tradeDate ? new Date(trade.tradeDate).toISOString().slice(0, 10) : createdIso.slice(0, 10));

      const account = resolvedAccountId ? accountMap.get(resolvedAccountId) : undefined;
      const currency = trade?.currency || account?.baseCurrency || undefined;

      if (trade && !seenTradeIds.has(trade._id.toString()) && typeof trade.calculated?.netPnL === 'number') {
        seenTradeIds.add(trade._id.toString());
        if (currency) {
          addByCurrency(currencyTotals, trade.calculated.netPnL, currency);
        }
      }

      filtered.push({
        id: att._id.toString(),
        journalDate,
        recordedPhase: (vm.recordedPhase || (trade ? (trade.status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE') : 'DAILY')) as VoiceNotePhase,
        symbol: trade?.symbol,
        direction: trade?.direction,
        outcome: trade?.calculated?.outcome,
        netPnL: trade?.calculated?.netPnL,
        currency,
        emotionalState: vm.emotionalState || undefined,
        disciplineScore: typeof vm.disciplineScore === 'number' ? vm.disciplineScore : undefined,
        identifiedMistakes: mistakes,
        lessonsLearned,
        nextDayPlan: (vm.nextDayPlan || '').trim() || undefined,
        marketConditions: (vm.marketConditions || '').trim() || undefined,
        marketBias: vm.marketBias || undefined,
        transcript: transcript || lessonsLearned || '',
        createdAt: createdIso,
      });

      if (filtered.length >= limit) break;
    }

    // Reverse to chronological order for coherent storytelling
    filtered.reverse();

    const promptLines = filtered.map((n, idx) => {
      const head = [
        `${idx + 1}. [${n.journalDate} · ${n.recordedPhase}]`,
        n.symbol ? `${n.symbol} ${n.direction || ''}`.trim() : 'Session/General',
        n.outcome ? `(${n.outcome}${typeof n.netPnL === 'number' && n.currency ? ` ${n.netPnL >= 0 ? '+' : ''}${n.netPnL.toFixed(2)} ${n.currency}` : ''})` : '',
        n.emotionalState ? `Emotion=${n.emotionalState}` : '',
        n.disciplineScore ? `Disc=${n.disciplineScore}/5` : '',
        n.identifiedMistakes.length ? `Mistakes=[${n.identifiedMistakes.join(',')}]` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      const snippet = n.transcript.slice(0, 320);
      const lessonPart = n.lessonsLearned ? ` | Lesson: ${n.lessonsLearned.slice(0, 140)}` : '';
      return `${head}\n   "${snippet}"${lessonPart}`;
    });

    return {
      count: filtered.length,
      notes: filtered,
      promptText: promptLines.join('\n'),
      byCurrency: byCurrencyToNumbers(currencyTotals),
    };
  }

  /**
   * Fetches all Before/During/After voice notes for a specific trade in chronological order.
   */
  static async buildVoiceContextForTrade(
    userId: string,
    tradeId: string
  ): Promise<{ count: number; notes: IVoiceContextItem[]; promptText: string }> {
    if (!mongoose.Types.ObjectId.isValid(tradeId)) {
      return { count: 0, notes: [], promptText: '' };
    }
    const uId = new mongoose.Types.ObjectId(userId);
    const tId = new mongoose.Types.ObjectId(tradeId);

    const rawDocs = await Attachment.find({
      userId: uId,
      tradeId: tId,
      ...voiceAttachmentCondition(),
    })
      .sort({ createdAt: 1 })
      .lean();

    if (rawDocs.length === 0) {
      return { count: 0, notes: [], promptText: '' };
    }

    const phaseOrder: Record<string, number> = {
      PRE_TRADE: 1,
      IN_TRADE: 2,
      POST_TRADE: 3,
      DAILY: 4,
      EOD_BRIEF: 5,
    };

    const notes: IVoiceContextItem[] = [];
    for (const att of rawDocs as any[]) {
      const vm = att.voiceMeta || {};
      const transcript = cleanTranscript(vm.transcript);
      const lessonsLearned = (vm.lessonsLearned || '').trim() || undefined;
      const mistakes: string[] = Array.isArray(vm.identifiedMistakes) ? vm.identifiedMistakes : [];
      if (!transcript && !lessonsLearned && mistakes.length === 0) continue;

      const createdIso = att.createdAt ? new Date(att.createdAt).toISOString() : new Date().toISOString();
      notes.push({
        id: att._id.toString(),
        journalDate: vm.journalDate || createdIso.slice(0, 10),
        recordedPhase: (vm.recordedPhase || 'POST_TRADE') as VoiceNotePhase,
        emotionalState: vm.emotionalState || undefined,
        disciplineScore: typeof vm.disciplineScore === 'number' ? vm.disciplineScore : undefined,
        identifiedMistakes: mistakes,
        lessonsLearned,
        nextDayPlan: (vm.nextDayPlan || '').trim() || undefined,
        transcript: transcript || lessonsLearned || '',
        createdAt: createdIso,
      });
    }

    notes.sort((a, b) => {
      const pa = phaseOrder[a.recordedPhase] ?? 9;
      const pb = phaseOrder[b.recordedPhase] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.createdAt.localeCompare(b.createdAt);
    });

    const promptLines = notes.map((n, idx) => {
      const stageLabel =
        n.recordedPhase === 'PRE_TRADE'
          ? 'BEFORE TRADE (Plan)'
          : n.recordedPhase === 'IN_TRADE'
            ? 'DURING TRADE (Live)'
            : 'AFTER TRADE (Review)';
      const meta = [
        n.emotionalState ? `Emotion=${n.emotionalState}` : '',
        n.disciplineScore ? `Disc=${n.disciplineScore}/5` : '',
        n.identifiedMistakes.length ? `Mistakes=[${n.identifiedMistakes.join(',')}]` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      return `${idx + 1}. [${stageLabel}]${meta ? ` ${meta}` : ''}\n   "${n.transcript.slice(0, 420)}"${n.lessonsLearned ? `\n   Lesson: ${n.lessonsLearned}` : ''}`;
    });

    return {
      count: notes.length,
      notes,
      promptText: promptLines.join('\n'),
    };
  }

  /**
   * Feature #1: Synthesize a full Daily Journal entry from all voice scripts & trades on a given date.
   */
  static async synthesizeDailyJournal(params: {
    userId: string;
    date: string;
    accountId?: string;
    applyToJournal?: boolean;
  }): Promise<IDailyVoiceJournalSynthesis> {
    const uId = new mongoose.Types.ObjectId(params.userId);
    const user = await User.findById(uId).lean();
    if (!user) {
      throw new Error('User not found');
    }

    const voiceCtx = await this.buildVoiceContextForRange({
      userId: params.userId,
      startDate: params.date,
      endDate: params.date,
      accountId: params.accountId,
      limit: 40,
    });

    // Fetch day's trades for factual per-currency grounding
    const dayStart = new Date(`${params.date}T00:00:00.000Z`);
    const dayEnd = new Date(`${params.date}T23:59:59.999Z`);
    const tradeQuery: any = {
      userId: uId,
      tradeDate: { $gte: dayStart, $lte: dayEnd },
    };
    if (params.accountId && params.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(params.accountId)) {
      tradeQuery.accountId = new mongoose.Types.ObjectId(params.accountId);
    }

    const dayTrades = await Trade.find(tradeQuery)
      .select('symbol direction status currency accountId calculated psychology')
      .lean();
    const accounts = await TradingAccount.find({ userId: uId }).select('baseCurrency').lean();
    const accountCurrencyMap = new Map<string, string>(
      accounts.map((a: any) => [a._id.toString(), a.baseCurrency || 'USD'])
    );

    const currencyTotals: Record<string, Decimal> = {};
    let wins = 0;
    let losses = 0;
    for (const t of dayTrades as any[]) {
      const outcome = t.calculated?.outcome;
      if (outcome === 'WIN') wins++;
      else if (outcome === 'LOSS') losses++;
      if (typeof t.calculated?.netPnL === 'number') {
        const cur = t.currency || accountCurrencyMap.get(t.accountId?.toString()) || 'USD';
        addByCurrency(currencyTotals, t.calculated.netPnL, cur);
      }
    }
    const byCurrency = byCurrencyToNumbers(currencyTotals);

    if (voiceCtx.count === 0 && dayTrades.length === 0) {
      throw new Error(`No voice notes or trades found for ${params.date} to synthesize.`);
    }

    // Build deterministic baseline (also used if AI gateway fails or no key is set)
    const emotionCounts = new Map<string, number>();
    const mistakeCounts = new Map<string, number>();
    const lessons: string[] = [];
    const plans: string[] = [];
    const marketNotes: string[] = [];
    const discScores: number[] = [];
    let biasVote: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';

    for (const n of voiceCtx.notes) {
      if (n.emotionalState) emotionCounts.set(n.emotionalState, (emotionCounts.get(n.emotionalState) || 0) + 1);
      for (const m of n.identifiedMistakes) {
        mistakeCounts.set(m, (mistakeCounts.get(m) || 0) + 1);
      }
      if (n.lessonsLearned) lessons.push(n.lessonsLearned);
      if (n.nextDayPlan) plans.push(n.nextDayPlan);
      if (n.marketConditions) marketNotes.push(n.marketConditions);
      if (n.marketBias) biasVote = n.marketBias;
      if (typeof n.disciplineScore === 'number') discScores.push(n.disciplineScore);
    }

    const sortedEmotions = Array.from(emotionCounts.entries()).sort((a, b) => b[1] - a[1]);
    const sortedMistakes = Array.from(mistakeCounts.entries()).sort((a, b) => b[1] - a[1]);
    const topEmotion = sortedEmotions[0]?.[0] || (wins >= losses ? 'CALM' : 'FRUSTRATED');
    const avgDisc = discScores.length
      ? Math.max(1, Math.min(5, Math.round(discScores.reduce((a, b) => a + b, 0) / discScores.length)))
      : sortedMistakes.length === 0
        ? 4
        : 3;

    const pnlSummaryStr = Object.entries(byCurrency)
      .map(([c, v]) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} ${c}`)
      .join(', ');

    const emotionSequence = voiceCtx.notes
      .map((n) => n.emotionalState)
      .filter((e): e is string => Boolean(e));
    const uniqueArc = emotionSequence.filter((e, i) => i === 0 || e !== emotionSequence[i - 1]);

    let result: IDailyVoiceJournalSynthesis = {
      date: params.date,
      voiceCount: voiceCtx.count,
      tradesCount: dayTrades.length,
      byCurrency,
      sessionStory:
        voiceCtx.count > 0
          ? `Session ${params.date} (${dayTrades.length} trade${dayTrades.length === 1 ? '' : 's'}${pnlSummaryStr ? ` · ${pnlSummaryStr}` : ''}): ${voiceCtx.notes
              .map((n) => n.transcript)
              .join(' ')
              .slice(0, 650)}`
          : `Completed ${dayTrades.length} trade(s) on ${params.date}${pnlSummaryStr ? ` (${pnlSummaryStr})` : ''} with ${wins}W/${losses}L.`,
      emotionalArc:
        uniqueArc.length > 0 ? uniqueArc.join(' → ') : topEmotion,
      whatWorked:
        wins > 0
          ? [`Captured ${wins} winning trade(s) with structured execution.`]
          : voiceCtx.count > 0
            ? [`Documented ${voiceCtx.count} live voice reflection(s) to preserve honest self-awareness.`]
            : ['Logged full trade execution data for post-session review.'],
      whatLeaked:
        sortedMistakes.length > 0
          ? sortedMistakes.slice(0, 4).map(([m, c]) => `${humanizeMistake(m)} (${c}x in voice notes)`)
          : losses > 0
            ? [`Took ${losses} losing trade(s) — review entry quality and exit management.`]
            : ['No major behavioral leaks detected in today’s voice notes.'],
      marketConditions: marketNotes[0] || 'Mixed intraday session conditions.',
      marketBias: biasVote,
      recommendedEmotion: topEmotion,
      recommendedDisciplineRating: avgDisc,
      lessonsLearned:
        lessons.slice(0, 3).join(' ') ||
        (sortedMistakes[0]
          ? `Focus on eliminating ${humanizeMistake(sortedMistakes[0][0]).toLowerCase()} in the next session.`
          : 'Stay patient, protect profits systematically, and stick to A+ setups.'),
      nextDayPlan:
        plans[0] ||
        (sortedMistakes[0]
          ? `Before taking any setup tomorrow, actively guard against ${humanizeMistake(sortedMistakes[0][0]).toLowerCase()}.`
          : 'Follow pre-trade checklist strictly and protect green trades with structured profit taking.'),
      mistakes: sortedMistakes.map(([m]) => m),
      actionableRules:
        sortedMistakes.length > 0
          ? sortedMistakes.slice(0, 3).map(([m]) => defaultRuleForMistake(m))
          : [
              {
                label: 'Review daily voice journal lessons before the opening bell',
                category: 'PSYCHOLOGY',
                reason: 'Reinforces consistent execution habits',
              },
            ],
      appliedToJournal: false,
      isAiGenerated: false,
      generatedAt: new Date().toISOString(),
    };

    // Attempt LLM synthesis via unified AiGatewayService (Gemini or Local Ollama)
    if (user?.aiSettings?.enabled !== false) {
      const tradesBrief = (dayTrades as any[])
        .slice(0, 20)
        .map((t) => {
          const cur = t.currency || accountCurrencyMap.get(t.accountId?.toString()) || 'USD';
          const pnl = typeof t.calculated?.netPnL === 'number' ? `${t.calculated.netPnL >= 0 ? '+' : ''}${t.calculated.netPnL.toFixed(2)} ${cur}` : 'OPEN';
          return `- ${t.symbol} ${t.direction} | ${t.calculated?.outcome || t.status} | ${pnl}`;
        })
        .join('\n');

      const systemPrompt = `You are SetupMint's elite Trading Performance Coach and Journal Editor.
Synthesize the trader's spoken voice scripts and executed trades for ${params.date} into a crisp, honest, fluent English Daily Trading Journal.
STRICT RULES:
1. Never mix or sum different currencies (keep currency figures exact).
2. Ground every point in the trader's actual voice scripts and trades. Do not invent symbols or trades.
3. Return ONLY valid JSON with these exact keys:
{
  "sessionStory": "2-4 fluent first-person sentences capturing the full arc of the trading day",
  "emotionalArc": "Short progression like 'CALM → HESITANT → FRUSTRATED'",
  "whatWorked": ["1 to 3 specific strengths"],
  "whatLeaked": ["1 to 3 specific leaks or execution errors"],
  "marketConditions": "1 short sentence describing market behavior",
  "marketBias": "BULLISH" | "BEARISH" | "NEUTRAL",
  "recommendedEmotion": "CALM" | "CONFIDENT" | "ANXIOUS" | "FRUSTRATED" | "FEARFUL" | "GREEDY" | "TILTED" | "NEUTRAL",
  "recommendedDisciplineRating": 1..5,
  "lessonsLearned": "1-2 crisp sentences capturing the day's core lesson",
  "nextDayPlan": "1-2 concrete sentences for tomorrow's session plan",
  "mistakes": ["UPPER_SNAKE_CASE mistake tags"],
  "actionableRules": [
    { "label": "Short enforceable pre-trade checklist rule", "category": "STRUCTURE"|"RISK"|"PSYCHOLOGY"|"EXECUTION", "reason": "Why from today's voice notes" }
  ]
}`;

      const userPrompt = `DATE: ${params.date}
TRADES (${dayTrades.length} total, ${wins}W/${losses}L, P&L by currency: ${pnlSummaryStr || 'N/A'}):
${tradesBrief || 'No trades logged.'}

VOICE SCRIPTS (${voiceCtx.count} recordings, chronological):
${voiceCtx.promptText || 'No voice transcripts recorded.'}`;

      try {
        const aiRes = await AiGatewayService.execute({
          user,
          systemPrompt,
          prompt: userPrompt,
          feature: 'voice_daily_journal_synthesis',
          timeoutMs: 25000,
        });
        const parsed = aiRes.json;
        if (parsed && typeof parsed === 'object') {
          const validBias = ['BULLISH', 'BEARISH', 'NEUTRAL'].includes(parsed.marketBias)
            ? parsed.marketBias
            : result.marketBias;
          const rating = Number(parsed.recommendedDisciplineRating);
          result = {
            ...result,
            sessionStory: typeof parsed.sessionStory === 'string' && parsed.sessionStory.trim() ? parsed.sessionStory.trim() : result.sessionStory,
            emotionalArc: typeof parsed.emotionalArc === 'string' && parsed.emotionalArc.trim() ? parsed.emotionalArc.trim() : result.emotionalArc,
            whatWorked: Array.isArray(parsed.whatWorked) && parsed.whatWorked.length ? parsed.whatWorked.map(String).slice(0, 4) : result.whatWorked,
            whatLeaked: Array.isArray(parsed.whatLeaked) && parsed.whatLeaked.length ? parsed.whatLeaked.map(String).slice(0, 4) : result.whatLeaked,
            marketConditions: typeof parsed.marketConditions === 'string' && parsed.marketConditions.trim() ? parsed.marketConditions.trim() : result.marketConditions,
            marketBias: validBias,
            recommendedEmotion: typeof parsed.recommendedEmotion === 'string' && parsed.recommendedEmotion.trim() ? parsed.recommendedEmotion.trim().toUpperCase() : result.recommendedEmotion,
            recommendedDisciplineRating: Number.isFinite(rating) ? Math.max(1, Math.min(5, Math.round(rating))) : result.recommendedDisciplineRating,
            lessonsLearned: typeof parsed.lessonsLearned === 'string' && parsed.lessonsLearned.trim() ? parsed.lessonsLearned.trim() : result.lessonsLearned,
            nextDayPlan: typeof parsed.nextDayPlan === 'string' && parsed.nextDayPlan.trim() ? parsed.nextDayPlan.trim() : result.nextDayPlan,
            mistakes: Array.isArray(parsed.mistakes)
              ? Array.from(new Set(parsed.mistakes.map((m: any) => String(m).trim().toUpperCase()).filter(Boolean)))
              : result.mistakes,
            actionableRules: sanitizeSuggestedRules(parsed.actionableRules).length
              ? sanitizeSuggestedRules(parsed.actionableRules)
              : result.actionableRules,
            isAiGenerated: true,
            modelUsed: aiRes.modelUsed,
          };
        }
      } catch (err: any) {
        console.warn('[AiVoiceSynthesis] Daily journal AI fallback used:', err?.message);
      }
    }

    if (params.applyToJournal) {
      const scopeKey =
        params.accountId && params.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(params.accountId)
          ? params.accountId
          : 'ALL';
      const setPayload: any = {
        notes: result.sessionStory,
        marketConditions: result.marketConditions,
        marketBias: result.marketBias,
        emotionalState: result.recommendedEmotion,
        disciplineRating: result.recommendedDisciplineRating,
        lessonsLearned: result.lessonsLearned,
        nextDayPlan: result.nextDayPlan,
        mistakes: result.mistakes,
        scopeKey,
      };
      if (scopeKey !== 'ALL') {
        setPayload.accountId = new mongoose.Types.ObjectId(scopeKey);
      }

      await DailyJournal.findOneAndUpdate(
        { userId: uId, date: params.date, scopeKey },
        { $set: setPayload },
        { upsert: true, new: true }
      );
      result.appliedToJournal = true;
    }

    return result;
  }

  /**
   * Feature #3 (Part B): Multi-Voice Vault Digest across filtered voice notes.
   */
  static async synthesizeVoiceDigest(params: {
    userId: string;
    startDate?: string;
    endDate?: string;
    accountId?: string;
    symbol?: string;
    phase?: string;
    emotion?: string;
    search?: string;
    limit?: number;
  }): Promise<IVoiceDigestSummary> {
    const uId = new mongoose.Types.ObjectId(params.userId);
    const user = await User.findById(uId).lean();
    if (!user) throw new Error('User not found');

    const voiceCtx = await this.buildVoiceContextForRange({
      ...params,
      limit: Math.min(params.limit ?? 50, 60),
    });

    if (voiceCtx.count === 0) {
      throw new Error('No transcribed voice notes match the current filters.');
    }

    const emotionCounts = new Map<string, number>();
    const mistakeCounts = new Map<string, number>();
    const lessons: string[] = [];
    const phaseCounts = new Map<string, number>();

    for (const n of voiceCtx.notes) {
      phaseCounts.set(n.recordedPhase, (phaseCounts.get(n.recordedPhase) || 0) + 1);
      if (n.emotionalState) emotionCounts.set(n.emotionalState, (emotionCounts.get(n.emotionalState) || 0) + 1);
      for (const m of n.identifiedMistakes) {
        mistakeCounts.set(m, (mistakeCounts.get(m) || 0) + 1);
      }
      if (n.lessonsLearned && !lessons.includes(n.lessonsLearned)) {
        lessons.push(n.lessonsLearned);
      }
    }

    const dominantEmotions = Array.from(emotionCounts.entries())
      .map(([emotion, count]) => ({ emotion, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const topMistakes = Array.from(mistakeCounts.entries())
      .map(([mistake, count]) => ({ mistake, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const firstDate = voiceCtx.notes[0]?.journalDate;
    const lastDate = voiceCtx.notes[voiceCtx.notes.length - 1]?.journalDate;

    const fallbackThemes = topMistakes.slice(0, 3).map(({ mistake, count }) => {
      const sample = voiceCtx.notes.find((n) => n.identifiedMistakes.includes(mistake));
      return {
        theme: humanizeMistake(mistake),
        count,
        quote: sample ? sample.transcript.slice(0, 140) : undefined,
      };
    });

    let result: IVoiceDigestSummary = {
      executiveSummary: `Analyzed ${voiceCtx.count} voice reflection${voiceCtx.count === 1 ? '' : 's'} (${firstDate}${lastDate && lastDate !== firstDate ? ` to ${lastDate}` : ''}). ${
        dominantEmotions[0] ? `Most frequent mindset: ${dominantEmotions[0].emotion} (${dominantEmotions[0].count}x). ` : ''
      }${
        topMistakes[0]
          ? `Primary recurring execution leak: ${humanizeMistake(topMistakes[0].mistake)} (${topMistakes[0].count}x).`
          : 'Execution discipline stayed steady across recorded notes.'
      }`,
      voiceCount: voiceCtx.count,
      dateRange: { startDate: params.startDate || firstDate, endDate: params.endDate || lastDate },
      byCurrency: Object.keys(voiceCtx.byCurrency).length ? voiceCtx.byCurrency : undefined,
      dominantEmotions,
      recurringThemes:
        fallbackThemes.length > 0
          ? fallbackThemes
          : [
              {
                theme: dominantEmotions[0] ? `${dominantEmotions[0].emotion} Mindset` : 'Consistent Self-Review',
                count: voiceCtx.count,
                quote: voiceCtx.notes[voiceCtx.notes.length - 1]?.transcript.slice(0, 140),
              },
            ],
      topMistakes,
      goldenLessons: lessons.slice(0, 5),
      actionableRules:
        topMistakes.length > 0
          ? topMistakes.slice(0, 4).map((m) => defaultRuleForMistake(m.mistake))
          : [
              {
                label: 'Record a 15-second pre-trade thesis before every entry to verify clarity',
                category: 'EXECUTION',
                reason: 'Builds repeatable edge awareness',
              },
            ],
      isAiGenerated: false,
      generatedAt: new Date().toISOString(),
    };

    if (user?.aiSettings?.enabled !== false) {
      const systemPrompt = `You are SetupMint's AI Trading Psychologist & Performance Analyst.
Read the trader's collection of voice transcripts and distill the highest-value patterns, recurring themes (with short verbatim quotes from their own transcripts), golden lessons, and concrete pre-trade checklist rules.
STRICT RULES:
1. Never mix different currencies.
2. Quotes MUST come directly from the provided voice transcripts (trimmed cleanly).
3. Return ONLY valid JSON with these exact keys:
{
  "executiveSummary": "2-4 crisp sentences summarizing the overarching psychological and execution story across these voice notes",
  "recurringThemes": [
    { "theme": "Short theme title", "count": 2, "quote": "Short verbatim excerpt from a transcript" }
  ],
  "goldenLessons": ["3 to 5 sharpest lessons distilled in fluent English"],
  "actionableRules": [
    { "label": "Short enforceable pre-trade checklist rule", "category": "STRUCTURE"|"RISK"|"PSYCHOLOGY"|"EXECUTION", "reason": "Why this rule fixes a recurring pattern" }
  ]
}`;

      const userPrompt = `VOICE NOTES COUNT: ${voiceCtx.count}
DATE RANGE: ${firstDate} to ${lastDate}
EMOTIONS: ${dominantEmotions.map((e) => `${e.emotion}(${e.count})`).join(', ') || 'None'}
MISTAKES: ${topMistakes.map((m) => `${m.mistake}(${m.count})`).join(', ') || 'None'}

TRANSCRIPTS:
${voiceCtx.promptText}`;

      try {
        const aiRes = await AiGatewayService.execute({
          user,
          systemPrompt,
          prompt: userPrompt,
          feature: 'voice_vault_digest',
          timeoutMs: 28000,
        });
        const parsed = aiRes.json;
        if (parsed && typeof parsed === 'object') {
          const parsedThemes = Array.isArray(parsed.recurringThemes)
            ? parsed.recurringThemes
                .filter((t: any) => t && typeof t.theme === 'string' && t.theme.trim())
                .slice(0, 5)
                .map((t: any) => ({
                  theme: String(t.theme).trim(),
                  count: Math.max(1, Number(t.count) || 1),
                  quote: typeof t.quote === 'string' && t.quote.trim() ? t.quote.trim().slice(0, 180) : undefined,
                }))
            : [];
          result = {
            ...result,
            executiveSummary:
              typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim()
                ? parsed.executiveSummary.trim()
                : result.executiveSummary,
            recurringThemes: parsedThemes.length ? parsedThemes : result.recurringThemes,
            goldenLessons:
              Array.isArray(parsed.goldenLessons) && parsed.goldenLessons.length
                ? parsed.goldenLessons.map(String).slice(0, 5)
                : result.goldenLessons,
            actionableRules: sanitizeSuggestedRules(parsed.actionableRules).length
              ? sanitizeSuggestedRules(parsed.actionableRules)
              : result.actionableRules,
            isAiGenerated: true,
            modelUsed: aiRes.modelUsed,
          };
        }
      } catch (err: any) {
        console.warn('[AiVoiceSynthesis] Voice digest AI fallback used:', err?.message);
      }
    }

    return result;
  }

  /**
   * Feature #2: 3-Stage Trade Story Synthesis ("Before vs. During vs. After" Drift Audit).
   */
  static async synthesizeTradeStory(params: {
    userId: string;
    tradeId: string;
    applyToTrade?: boolean;
  }): Promise<ITradeVoiceStorySynthesis> {
    const uId = new mongoose.Types.ObjectId(params.userId);
    const user = await User.findById(uId).lean();
    if (!user) throw new Error('User not found');

    if (!mongoose.Types.ObjectId.isValid(params.tradeId)) {
      throw new Error('Invalid tradeId');
    }

    const trade = await Trade.findOne({ _id: params.tradeId, userId: uId }).lean();
    if (!trade) throw new Error('Trade not found');

    const voiceCtx = await this.buildVoiceContextForTrade(params.userId, params.tradeId);
    if (voiceCtx.count === 0) {
      throw new Error('Record at least one voice reflection on this trade to synthesize its story.');
    }

    const preNote = voiceCtx.notes.find((n) => n.recordedPhase === 'PRE_TRADE');
    const inNote = voiceCtx.notes.find((n) => n.recordedPhase === 'IN_TRADE');
    const postNote = voiceCtx.notes.find((n) => n.recordedPhase === 'POST_TRADE') || voiceCtx.notes[voiceCtx.notes.length - 1];

    const stagesCovered = Array.from(new Set(voiceCtx.notes.map((n) => n.recordedPhase)));
    const allMistakes = Array.from(new Set(voiceCtx.notes.flatMap((n) => n.identifiedMistakes)));
    const highDriftMistakes = allMistakes.filter((m) =>
      ['DID_NOT_BOOK_PROFIT', 'ROUND_TRIP_GIVEBACK', 'MOVED_STOP_LOSS', 'IGNORING_STOP_LOSS', 'FOMO_ENTRY', 'REVENGE_TRADE', 'OVERSIZED'].includes(m)
    );

    const fallbackDrift: 'ALIGNED' | 'MINOR_DRIFT' | 'MAJOR_DRIFT' =
      highDriftMistakes.length > 0
        ? 'MAJOR_DRIFT'
        : allMistakes.length > 0
          ? 'MINOR_DRIFT'
          : 'ALIGNED';

    let result: ITradeVoiceStorySynthesis = {
      tradeId: params.tradeId,
      symbol: (trade as any).symbol,
      voiceCount: voiceCtx.count,
      stagesCovered,
      planVsExecutionDrift: fallbackDrift,
      driftExplanation:
        fallbackDrift === 'ALIGNED'
          ? 'Your spoken reflections show consistent adherence between entry thesis, trade management, and exit execution.'
          : `Detected execution drift driven by ${allMistakes.map(humanizeMistake).join(', ')}.`,
      emotionalJourney: {
        before: preNote?.emotionalState || (trade as any).psychology?.emotionBefore,
        during: inNote?.emotionalState || (trade as any).psychology?.emotionDuring,
        after: postNote?.emotionalState || (trade as any).psychology?.emotionAfter,
      },
      storySummary: voiceCtx.notes
        .map((n) => `[${n.recordedPhase.replace('_', ' ')}] ${n.transcript}`)
        .join(' ')
        .slice(0, 650),
      suggestedEntryRationale: preNote?.transcript ? preNote.transcript.slice(0, 320) : undefined,
      suggestedExitRationale: postNote?.transcript ? postNote.transcript.slice(0, 320) : undefined,
      suggestedStopLossRationale: inNote?.transcript ? inNote.transcript.slice(0, 260) : undefined,
      keyLesson:
        postNote?.lessonsLearned ||
        voiceCtx.notes.find((n) => n.lessonsLearned)?.lessonsLearned ||
        (allMistakes[0]
          ? `Address ${humanizeMistake(allMistakes[0]).toLowerCase()} before taking the next trade.`
          : 'Keep logging multi-stage reflections to reinforce process consistency.'),
      actionableRules:
        allMistakes.length > 0
          ? allMistakes.slice(0, 3).map(defaultRuleForMistake)
          : [],
      appliedToTrade: false,
      isAiGenerated: false,
      generatedAt: new Date().toISOString(),
    };

    if (user?.aiSettings?.enabled !== false) {
      const t: any = trade;
      const systemPrompt = `You are SetupMint's AI Execution Auditor.
Compare the trader's BEFORE, DURING, and AFTER voice transcripts against the actual trade outcome to audit Plan-vs-Execution Drift.
Return ONLY valid JSON with these exact keys:
{
  "planVsExecutionDrift": "ALIGNED" | "MINOR_DRIFT" | "MAJOR_DRIFT",
  "driftExplanation": "1-2 sharp sentences explaining how execution matched or drifted from the original plan",
  "emotionalJourney": { "before": "EMOTION or null", "during": "EMOTION or null", "after": "EMOTION or null" },
  "storySummary": "2-4 fluent first-person sentences narrating the trade from entry thesis to live management to exit",
  "suggestedEntryRationale": "1-2 clean sentences for Entry Rationale (or null if no entry info)",
  "suggestedExitRationale": "1-2 clean sentences for Exit Rationale (or null if no exit info)",
  "suggestedStopLossRationale": "1 clean sentence for Stop-Loss / Risk management (or null if not mentioned)",
  "keyLesson": "1 crisp actionable lesson from this trade",
  "actionableRules": [
    { "label": "Short enforceable pre-trade checklist rule", "category": "STRUCTURE"|"RISK"|"PSYCHOLOGY"|"EXECUTION", "reason": "Why" }
  ]
}`;

      const userPrompt = `TRADE: ${t.symbol} ${t.direction} | Status=${t.status} | Outcome=${t.calculated?.outcome || 'OPEN'} | NetPnL=${t.calculated?.netPnL ?? 'N/A'} ${t.currency || ''} | R=${t.calculated?.realizedRMultiple ?? 'N/A'}
EXISTING THESIS: Entry="${t.thesis?.entryRationale || ''}" | Exit="${t.thesis?.exitRationale || ''}" | SL="${t.thesis?.stopLossRationale || ''}"

VOICE STAGES (${voiceCtx.count}):
${voiceCtx.promptText}`;

      try {
        const aiRes = await AiGatewayService.execute({
          user,
          systemPrompt,
          prompt: userPrompt,
          feature: 'voice_trade_story_synthesis',
          timeoutMs: 25000,
        });
        const parsed = aiRes.json;
        if (parsed && typeof parsed === 'object') {
          const drift = ['ALIGNED', 'MINOR_DRIFT', 'MAJOR_DRIFT'].includes(parsed.planVsExecutionDrift)
            ? parsed.planVsExecutionDrift
            : result.planVsExecutionDrift;
          result = {
            ...result,
            planVsExecutionDrift: drift,
            driftExplanation:
              typeof parsed.driftExplanation === 'string' && parsed.driftExplanation.trim()
                ? parsed.driftExplanation.trim()
                : result.driftExplanation,
            emotionalJourney: {
              before: parsed.emotionalJourney?.before || result.emotionalJourney.before,
              during: parsed.emotionalJourney?.during || result.emotionalJourney.during,
              after: parsed.emotionalJourney?.after || result.emotionalJourney.after,
            },
            storySummary:
              typeof parsed.storySummary === 'string' && parsed.storySummary.trim()
                ? parsed.storySummary.trim()
                : result.storySummary,
            suggestedEntryRationale:
              typeof parsed.suggestedEntryRationale === 'string' && parsed.suggestedEntryRationale.trim()
                ? parsed.suggestedEntryRationale.trim()
                : result.suggestedEntryRationale,
            suggestedExitRationale:
              typeof parsed.suggestedExitRationale === 'string' && parsed.suggestedExitRationale.trim()
                ? parsed.suggestedExitRationale.trim()
                : result.suggestedExitRationale,
            suggestedStopLossRationale:
              typeof parsed.suggestedStopLossRationale === 'string' && parsed.suggestedStopLossRationale.trim()
                ? parsed.suggestedStopLossRationale.trim()
                : result.suggestedStopLossRationale,
            keyLesson:
              typeof parsed.keyLesson === 'string' && parsed.keyLesson.trim()
                ? parsed.keyLesson.trim()
                : result.keyLesson,
            actionableRules: sanitizeSuggestedRules(parsed.actionableRules).length
              ? sanitizeSuggestedRules(parsed.actionableRules)
              : result.actionableRules,
            isAiGenerated: true,
            modelUsed: aiRes.modelUsed,
          };
        }
      } catch (err: any) {
        console.warn('[AiVoiceSynthesis] Trade story AI fallback used:', err?.message);
      }
    }

    if (params.applyToTrade) {
      const setObj: Record<string, any> = {};
      if (result.suggestedEntryRationale) setObj['thesis.entryRationale'] = result.suggestedEntryRationale;
      if (result.suggestedExitRationale) setObj['thesis.exitRationale'] = result.suggestedExitRationale;
      if (result.suggestedStopLossRationale) setObj['thesis.stopLossRationale'] = result.suggestedStopLossRationale;
      if (result.keyLesson) setObj['psychology.lessonsLearned'] = result.keyLesson;
      if (Object.keys(setObj).length > 0) {
        await Trade.updateOne({ _id: params.tradeId, userId: uId }, { $set: setObj });
        result.appliedToTrade = true;
      }
    }

    return result;
  }

  /**
   * Feature #6: Interactive AI Journal Writing Assistant
   * Supports POLISH_ENGLISH, EXPAND_BULLETS, and EXTRACT_RULE.
   */
  static async assistJournalWriting(params: {
    userId: string;
    text: string;
    action: JournalAiWriteAction;
    context?: { date?: string; field?: string; symbol?: string };
  }): Promise<IJournalAiWriteResult> {
    const cleanText = (params.text || '').trim();
    if (!cleanText) {
      throw new Error('Text is required for AI writing assistance.');
    }

    const uId = new mongoose.Types.ObjectId(params.userId);
    const user = await User.findById(uId).lean();
    if (!user) throw new Error('User not found');

    // Deterministic fallback
    let fallbackResult = cleanText;
    let fallbackRule: IVoiceSuggestedRule | undefined;

    if (params.action === 'POLISH_ENGLISH') {
      fallbackResult = cleanText
        .replace(/\s+/g, ' ')
        .replace(/^([a-z])/, (m) => m.toUpperCase())
        .replace(/([a-zA-Z0-9])$/, '$1.');
    } else if (params.action === 'EXPAND_BULLETS') {
      const lines = cleanText
        .split(/\r?\n|•|-/)
        .map((l) => l.trim())
        .filter(Boolean);
      fallbackResult = lines
        .map((l) => (/[.!?]$/.test(l) ? l : `${l}.`))
        .join(' ');
    } else if (params.action === 'EXTRACT_RULE') {
      const firstSentence = cleanText.split(/[.!?\n]/)[0].trim().slice(0, 140);
      const label = firstSentence.length >= 10
        ? `Always follow this rule: ${firstSentence}`
        : 'Follow my pre-trade plan and protect profits at planned targets';
      fallbackRule = {
        label,
        category: 'EXECUTION',
        reason: 'Extracted from journal reflection',
      };
      fallbackResult = label;
    }

    if (user?.aiSettings?.enabled !== false) {
      const actionInstructions: Record<JournalAiWriteAction, string> = {
        POLISH_ENGLISH: `Rewrite the trader's journal text into clear, natural, fluent first-person English.
Keep 100% of the exact meaning, trading facts, prices, symbols, R-multiples, and emotions. Do not invent facts or add fluff.
Return ONLY JSON: { "resultText": "polished text" }`,
        EXPAND_BULLETS: `Turn the trader's short bullet points or rough shorthand into a crisp, well-structured 2-4 sentence first-person trading journal reflection.
Preserve every factual detail and symbol mentioned; do not invent trades or numbers.
Return ONLY JSON: { "resultText": "expanded reflection" }`,
        EXTRACT_RULE: `Convert the trader's journal note or lesson into ONE short, concrete, enforceable Pre-Trade Checklist rule (max 120 characters).
Return ONLY JSON: { "resultText": "the rule text", "extractedRule": { "label": "the rule text", "category": "STRUCTURE"|"RISK"|"PSYCHOLOGY"|"EXECUTION", "reason": "short reason" } }`,
      };

      const systemPrompt = `You are SetupMint's AI Trading Journal Writing Assistant.\n${actionInstructions[params.action]}`;
      const ctxInfo = params.context
        ? `CONTEXT: ${[params.context.date && `Date=${params.context.date}`, params.context.field && `Field=${params.context.field}`, params.context.symbol && `Symbol=${params.context.symbol}`].filter(Boolean).join(', ')}\n`
        : '';

      try {
        const aiRes = await AiGatewayService.execute({
          user,
          systemPrompt,
          prompt: `${ctxInfo}INPUT TEXT:\n${cleanText}`,
          feature: `journal_ai_write_${params.action.toLowerCase()}`,
          timeoutMs: 20000,
        });
        const parsed = aiRes.json;
        if (parsed && typeof parsed === 'object' && typeof parsed.resultText === 'string' && parsed.resultText.trim()) {
          let extractedRule = fallbackRule;
          if (params.action === 'EXTRACT_RULE') {
            const rawRule = parsed.extractedRule;
            const ruleLabel = (rawRule?.label || parsed.resultText).trim().slice(0, 180);
            extractedRule = {
              label: ruleLabel,
              category: normalizeRuleCategory(rawRule?.category),
              reason: typeof rawRule?.reason === 'string' ? rawRule.reason.trim().slice(0, 160) : 'Extracted from journal',
            };
          }
          return {
            action: params.action,
            originalText: cleanText,
            resultText: parsed.resultText.trim(),
            extractedRule,
            isAiGenerated: true,
            modelUsed: aiRes.modelUsed,
          };
        }
      } catch (err: any) {
        console.warn('[AiVoiceSynthesis] Journal write AI fallback used:', err?.message);
      }
    }

    return {
      action: params.action,
      originalText: cleanText,
      resultText: fallbackResult,
      extractedRule: fallbackRule,
      isAiGenerated: false,
    };
  }

  /**
   * Feature #7: Promote an AI-extracted rule directly into User.preTradeChecklistSettings.globalRules
   * with case-insensitive deduplication.
   */
  static async promoteRuleToPreTradeChecklist(params: {
    userId: string;
    label: string;
    category?: ChecklistRuleCategory | string;
    required?: boolean;
  }): Promise<IPromoteChecklistRuleResult> {
    const cleanLabel = (params.label || '').trim().slice(0, 200);
    if (cleanLabel.length < 4) {
      throw new Error('Checklist rule label must be at least 4 characters.');
    }

    const uId = new mongoose.Types.ObjectId(params.userId);
    const user: any = await User.findById(uId).select('preTradeChecklistSettings').lean();
    if (!user) throw new Error('User not found');

    const existingRules: Array<{
      id: string;
      label: string;
      required: boolean;
      category: ChecklistRuleCategory;
      active: boolean;
    }> = Array.isArray(user.preTradeChecklistSettings?.globalRules)
      ? user.preTradeChecklistSettings.globalRules
      : DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS.globalRules.map((r) => ({ ...r }));

    const normalizedKey = cleanLabel.toLowerCase();
    const duplicate = existingRules.find((r) => String(r.label || '').trim().toLowerCase() === normalizedKey);
    if (duplicate) {
      return {
        added: false,
        duplicate: true,
        rule: {
          id: duplicate.id,
          label: duplicate.label,
          required: Boolean(duplicate.required),
          category: normalizeRuleCategory(duplicate.category),
          active: duplicate.active !== false,
        },
        totalRules: existingRules.length,
      };
    }

    const newRule = {
      id: `voice_rule_${crypto.randomBytes(4).toString('hex')}`,
      label: cleanLabel,
      required: params.required !== false,
      category: normalizeRuleCategory(params.category),
      active: true,
    };

    const updatedRules = [...existingRules, newRule];
    await User.updateOne(
      { _id: uId },
      { $set: { 'preTradeChecklistSettings.globalRules': updatedRules } }
    );

    return {
      added: true,
      duplicate: false,
      rule: newRule,
      totalRules: updatedRules.length,
    };
  }
}
