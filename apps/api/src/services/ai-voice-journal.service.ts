/**
 * SetupMint - AI Voice Journaling & Emotional Sentiment Service
 *
 * Transcribes audio voice notes sent from Telegram or the Web Mic Recorder:
 * 1. Normalizes audio MIME types and runs Gemini multi-model fallback transcription
 * 2. Extracts clean transcription, emotional state, discipline score, mistakes, and key lesson
 * 3. For EOD_BRIEF mode: uses today's trades as context and safely auto-fills DailyJournal
 *    (marketConditions, marketBias, emotionalState, disciplineRating, mistakes, lessonsLearned, nextDayPlan)
 */

import mongoose from 'mongoose';
import { DailyJournal, User, Trade } from '../db/models/index.js';
import { config } from '../config.js';
import { resolveUserGeminiApiKey } from './ai-gateway.service.js';
import { safeDecryptSecret } from './crypto.service.js';
import { AiUsageTrackerService } from './ai-usage-tracker.service.js';

export interface VoiceTranscriptionResult {
  transcription: string;
  emotionalState: string;
  disciplineScore: number;
  lessonsLearned: string;
  nextDayPlan?: string;
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  identifiedMistakes: string[];
  transcriptionStatus: 'COMPLETED' | 'FAILED';
  transcriptionError?: string;
  modelUsed?: string;
}

const DEFAULT_FALLBACK_TRANSCRIPTION = 'Voice reflection recorded.';

/**
 * Strips codec parameters (e.g. `audio/webm;codecs=opus` -> `audio/webm`) and maps
 * common mobile/Telegram MIME aliases to Gemini-supported audio MIME types.
 */
export function normalizeAudioMimeForGemini(rawMime?: string): string {
  const base = String(rawMime || 'audio/ogg')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (base === 'audio/oga' || base === 'audio/opus' || base === 'application/ogg') return 'audio/ogg';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'video/webm') return 'audio/webm';
  if (base.startsWith('audio/')) return base;
  return 'audio/ogg';
}

export class AiVoiceJournalService {
  /**
   * Resolves the active Gemini API key for a user (user settings first, then server env fallback).
   */
  static resolveGeminiApiKey(user: any): string | undefined {
    let geminiApiKey: string | undefined = undefined;
    return resolveUserGeminiApiKey(user).apiKey;
  }

  /**
   * Builds a compact text context of all trades taken on a given date so Gemini transcribes
   * symbol names, strategies, and trade references accurately in EOD voice briefs.
   */
  static async buildDayTradesContext(
    userId: string | mongoose.Types.ObjectId,
    dateStr: string
  ): Promise<string> {
    try {
      const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
      const start = new Date(`${dateStr}T00:00:00.000Z`);
      const end = new Date(`${dateStr}T23:59:59.999Z`);
      const trades = await Trade.find({
        userId: uId,
        tradeDate: { $gte: start, $lte: end },
      })
        .select('symbol direction status currency calculated.netPnL calculated.realizedRMultiple strategyName')
        .sort({ entryTime: 1 })
        .limit(25)
        .lean();

      if (!trades || trades.length === 0) return 'No trades logged on this date yet.';

      return trades
        .map((t: any, i: number) => {
          const pnl = typeof t.calculated?.netPnL === 'number' ? t.calculated.netPnL.toFixed(2) : '0';
          const r =
            typeof t.calculated?.realizedRMultiple === 'number'
              ? ` (${t.calculated.realizedRMultiple >= 0 ? '+' : ''}${t.calculated.realizedRMultiple.toFixed(2)}R)`
              : '';
          const strat = t.strategyName ? ` [${t.strategyName}]` : '';
          return `#${i + 1}: ${t.symbol} ${t.direction} (${t.status}) NetPnL: ${pnl} ${t.currency || 'USD'}${r}${strat}`;
        })
        .join('\n');
    } catch {
      return '';
    }
  }

  /**
   * Pure AI audio transcription + psychology extraction using Gemini with multi-model fallback.
   * Supports both single-trade reflections and full End-of-Day (EOD_BRIEF) session debriefs.
   */
  static async transcribeAudioBuffer(params: {
    userId: string | mongoose.Types.ObjectId;
    audioBuffer: Buffer;
    mimeType?: string;
    caption?: string;
    mode?: 'TRADE' | 'EOD_BRIEF';
    recordedPhase?: string;
    dayTradesContext?: string;
  }): Promise<VoiceTranscriptionResult> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const user = await User.findById(uId).lean();
    const geminiApiKey = this.resolveGeminiApiKey(user);

    const fallbackText = params.caption?.trim() || DEFAULT_FALLBACK_TRANSCRIPTION;
    if (!geminiApiKey) {
      return {
        transcription: fallbackText,
        emotionalState: 'DISCIPLINED',
        disciplineScore: 4,
        lessonsLearned: 'Maintained trade reflection consistency.',
        identifiedMistakes: [],
        transcriptionStatus: params.caption?.trim() ? 'COMPLETED' : 'FAILED',
        transcriptionError: params.caption?.trim() ? undefined : 'Gemini API key is not configured.',
      };
    }

    const geminiMime = normalizeAudioMimeForGemini(params.mimeType);
    const base64Audio = params.audioBuffer.toString('base64');

    const preferredModel = (user as any)?.aiSettings?.model;
    const candidateModels = Array.from(
      new Set(
        [
          preferredModel,
          'gemini-2.5-flash',
          'gemini-2.0-flash',
          'gemini-1.5-flash',
          'gemini-3.8-flash',
          'gemini-3.5-flash-lite',
          'gemini-flash-latest',
        ].filter((m): m is string => Boolean(m && typeof m === 'string'))
      )
    );

    const isEod = params.mode === 'EOD_BRIEF' || params.recordedPhase === 'EOD_BRIEF';
    const phaseKey = String(params.recordedPhase || '').toUpperCase();
    const phaseGuidance =
      phaseKey === 'PRE_TRADE'
        ? `The trader is recording a BEFORE-TRADE (PRE-TRADE) voice note BEFORE entering or immediately at entry.
Focus on their setup thesis, entry trigger, stop-loss invalidation, planned risk, and pre-trade mindset (calm/focused vs. FOMO, revenge, chasing, or hesitation).
For lessonsLearned, write a concise 1-2 sentence pre-trade execution cue / thesis anchor (e.g., "Wait for confirmation candle and respect initial SL without widening").`
        : phaseKey === 'IN_TRADE'
        ? `The trader is recording a DURING-TRADE (IN-TRADE) live voice note while managing an OPEN position.
Focus on their live emotional state, patience vs. anxiety/greed, urges to exit early, move stop loss, or add impulsively, and whether they are sticking to their plan.
For lessonsLearned, write a concise 1-2 sentence live management reminder extracted from what they said.`
        : `The trader is recording an AFTER-TRADE (POST-TRADE) review after closing the trade.
Focus on execution quality, rule adherence, emotional discipline, what went right or wrong, and the main takeaway to carry forward.`;

    const mistakeRules = `Mistake tagging rules (STRICT — be accurate, do NOT guess or force a wrong tag):
- Valid mistake tags include:
  • Profit / Exit management: "DID_NOT_BOOK_PROFIT" (held in profit hoping for more / failed to book profit), "ROUND_TRIP_GIVEBACK" (winning trade reversed into breakeven or loss), "FAILED_TO_TRAIL_SL" (did not lock breakeven or trail stop loss in profit), "HELD_TOO_LONG" (overheld past target or stall), "EXITED_EARLY" (ONLY when trader closed TOO SOON before target out of fear/impatience)
  • Risk / Stop management: "MOVED_STOP_LOSS", "WIDER_STOP", "NO_STOP_LOSS", "OVERSIZED"
  • Entry / Psychology: "FOMO_ENTRY", "CHASED_ENTRY", "REVENGE_TRADE", "OVERTRADING", "HESITATED_ENTRY"
- CRITICAL: NEVER tag "EXITED_EARLY" when the trader held too long, hoped for more, didn't book profits, or let a winning trade turn into a loss — use "DID_NOT_BOOK_PROFIT", "ROUND_TRIP_GIVEBACK", "FAILED_TO_TRAIL_SL", or "HELD_TOO_LONG" instead.
- If the trader says the trade/execution was good and mentions NO actual mistake, return [].`;

    const systemPrompt = isEod
      ? `You are a trader psychology coach and End-of-Day (EOD) audio journal engine.
The trader is recording their END-OF-DAY spoken review covering ALL trades from today's session.
Listen carefully and rewrite what the trader said into CLEAR, FLUENT, NATURAL, GRAMMATICALLY CORRECT ENGLISH:
- Fix broken English, grammar mistakes, stutters, and filler words (e.g., "uh", "umm", "like", "matlab", "actually") automatically.
- If spoken in Hindi, Hinglish, or mixed language, translate smoothly into crisp, natural trading English.
- Preserve 100% of the trader's authentic meaning, emotions, and EVERY exact trading detail (tickers like XAUUSD, ETHUSD, NIFTY, CRUDEOILMINI, prices, SL, TP, BE, R-multiples, lot sizes, liquidity sweep). Never invent numbers or facts not spoken.

${mistakeRules}

Extract structured daily journal fields from what the trader said:
- cleanTranscription: polished, fluent, natural English version of what the trader spoke
- emotionalState: "CONFIDENT" | "FRUSTRATED" | "TILTED" | "FEARFUL" | "GREEDY" | "DISCIPLINED" | "CALM"
- disciplineScore: integer (1 to 5) reflecting their overall session discipline
- marketConditions: 1-2 sentence summary in fluent English of today's market conditions/price action mentioned
- marketBias: "BULLISH" | "BEARISH" | "NEUTRAL"
- lessonsLearned: 1-2 sentence key takeaway in fluent English from today's trades
- nextDayPlan: 1-2 sentence actionable rule or game plan in fluent English for tomorrow's session
- identifiedMistakes: array of accurate UPPER_SNAKE_CASE mistake strings strictly following the mistake tagging rules above (or [] if none)

Respond strictly in valid JSON:
{
  "cleanTranscription": string,
  "emotionalState": string,
  "disciplineScore": number,
  "marketConditions": string,
  "marketBias": "BULLISH" | "BEARISH" | "NEUTRAL",
  "lessonsLearned": string,
  "nextDayPlan": string,
  "identifiedMistakes": string[]
}`
      : `You are a trader psychology coach and voice transcription engine.
${phaseGuidance}
Listen carefully and rewrite what the trader said into CLEAR, FLUENT, NATURAL, GRAMMATICALLY CORRECT ENGLISH:
- Fix broken English, grammar mistakes, stutters, and filler words (e.g., "uh", "umm", "like", "matlab", "actually") automatically.
- If spoken in Hindi, Hinglish, or mixed language, translate smoothly into crisp, natural trading English.
- Preserve 100% of the trader's authentic meaning, emotions, and EVERY exact trading detail (tickers like XAUUSD, NIFTY, CRUDEOILMINI, prices, SL, TP, BE, R-multiples, lot sizes, liquidity sweep). Never invent numbers or facts not spoken.

${mistakeRules}

Analyze their emotional state, sentiment, and execution discipline:
- emotionalState: "CONFIDENT" | "FRUSTRATED" | "TILTED" | "FEARFUL" | "GREEDY" | "DISCIPLINED" | "CALM"
- disciplineScore: integer (1 to 5)
- lessonsLearned: 1-2 sentence key takeaway or operational rule in crisp, fluent English extracted from what they said
- identifiedMistakes: array of accurate UPPER_SNAKE_CASE mistake strings strictly following the mistake tagging rules above (or [] if none)
- cleanTranscription: polished, fluent, natural English version of what was spoken

Respond strictly in valid JSON:
{
  "cleanTranscription": string,
  "emotionalState": string,
  "disciplineScore": number,
  "lessonsLearned": string,
  "identifiedMistakes": string[]
}`;

    const userPromptText = isEod
      ? `Transcribe this End-of-Day trading journal voice brief and extract daily journal fields.\n\nToday's Logged Trades for Context:\n${params.dayTradesContext || 'No trades provided.'}`
      : phaseKey === 'PRE_TRADE'
      ? 'Transcribe this Pre-Trade voice thesis, analyze pre-entry mindset, flag any pre-trade discipline risks, and extract the key execution anchor.'
      : phaseKey === 'IN_TRADE'
      ? 'Transcribe this live In-Trade voice thought, analyze in-trade emotional state, identify any live management mistakes/urges, and extract the key management cue.'
      : 'Transcribe this Post-Trade voice journal entry, analyze trader psychology, identify trading mistakes, and extract lessons.';

    let lastError = 'All Gemini models failed to transcribe audio.';

    for (const model of candidateModels) {
      try {
        AiUsageTrackerService.recordRequest(uId, 'VOICE_JOURNAL', model).catch(() => {});

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiApiKey}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [
              {
                parts: [
                  {
                    inline_data: {
                      mime_type: geminiMime,
                      data: base64Audio,
                    },
                  },
                  { text: userPromptText },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        });

        clearTimeout(timeout);

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          lastError = `Model ${model} HTTP ${res.status}: ${errBody.slice(0, 180)}`;
          console.warn(`[AiVoiceJournalService] ${lastError}`);
          continue;
        }

        const resJson: any = await res.json();
        const rawText = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          lastError = `Model ${model} returned empty content.`;
          continue;
        }

        const cleanedJson = String(rawText)
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```\s*$/i, '')
          .trim();

        const parsed = JSON.parse(cleanedJson);
        const transcription = String(parsed.cleanTranscription || '').trim();
        if (!transcription) {
          lastError = `Model ${model} returned empty transcription.`;
          continue;
        }

        const rawScore = Number(parsed.disciplineScore);
        const disciplineScore = Number.isFinite(rawScore) ? Math.min(5, Math.max(1, Math.round(rawScore))) : 4;
        const emotionalState = String(parsed.emotionalState || 'DISCIPLINED').toUpperCase().trim();
        const lessonsLearned = String(parsed.lessonsLearned || 'Maintained trade reflection consistency.').trim();
        const rawMistakes: string[] = Array.isArray(parsed.identifiedMistakes)
          ? parsed.identifiedMistakes
              .filter((m: any) => typeof m === 'string' && m.trim().length > 0)
              .map((m: string) => m.trim().toUpperCase().replace(/\s+/g, '_'))
          : [];

        // Deterministic sanity guard: prevent mislabeling profit-giveback / overholding as EXITED_EARLY
        const combinedText = `${transcription} ${lessonsLearned}`;
        const describesProfitGiveback =
          /(didn'?t|did not|haven'?t|have not|couldn'?t|could not|failed to|not)\s+(book|lock|take)\s+(in\s+)?(any\s+of\s+the\s+)?profit|hoping for more|holding out for more|held too long|turn(ed|ing)?\s+into\s+a\s+loss|in profit[\s\S]{0,90}(loss|losing)/i.test(
            combinedText
          );
        const explicitlyExitedEarly =
          /(exited|closed|booked|cut|got out)\s+(too\s+)?(early|soon|premature)/i.test(transcription);

        const identifiedMistakes = Array.from(
          new Set(
            rawMistakes.map((m) =>
              m === 'EXITED_EARLY' && describesProfitGiveback && !explicitlyExitedEarly
                ? 'DID_NOT_BOOK_PROFIT'
                : m
            )
          )
        );

        const rawBias = String(parsed.marketBias || '').toUpperCase().trim();
        const marketBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | undefined =
          rawBias === 'BULLISH' || rawBias === 'BEARISH' || rawBias === 'NEUTRAL' ? rawBias : undefined;
        const marketConditions = parsed.marketConditions ? String(parsed.marketConditions).trim() : undefined;
        const nextDayPlan = parsed.nextDayPlan ? String(parsed.nextDayPlan).trim() : undefined;

        return {
          transcription,
          emotionalState,
          disciplineScore,
          lessonsLearned,
          nextDayPlan,
          marketConditions,
          marketBias,
          identifiedMistakes,
          transcriptionStatus: 'COMPLETED',
          modelUsed: model,
        };
      } catch (err: any) {
        lastError = `Model ${model} error: ${err?.message || 'unknown'}`;
        console.warn(`[AiVoiceJournalService] ${lastError}`);
      }
    }

    return {
      transcription: fallbackText,
      emotionalState: 'DISCIPLINED',
      disciplineScore: 4,
      lessonsLearned: 'Maintained trade reflection consistency.',
      identifiedMistakes: [],
      transcriptionStatus: 'FAILED',
      transcriptionError: lastError,
    };
  }

  /**
   * Rephrases a voice note transcript (and optional lesson / next-day plan) into clear, fluent,
   * natural trading English while preserving all exact prices, symbols, quantities, and real meaning.
   * Gracefully falls back to the original text if AI is unavailable so saving never fails.
   */
  static async rephraseTranscript(params: {
    userId: string | mongoose.Types.ObjectId;
    transcript?: string;
    lessonsLearned?: string;
    nextDayPlan?: string;
    recordedPhase?: string;
    symbol?: string;
  }): Promise<{
    transcript?: string;
    lessonsLearned?: string;
    nextDayPlan?: string;
    rephrased: boolean;
    modelUsed?: string;
  }> {
    const rawTranscript = params.transcript?.trim();
    const rawLesson = params.lessonsLearned?.trim();
    const rawPlan = params.nextDayPlan?.trim();

    if (!rawTranscript && !rawLesson && !rawPlan) {
      return {
        transcript: params.transcript,
        lessonsLearned: params.lessonsLearned,
        nextDayPlan: params.nextDayPlan,
        rephrased: false,
      };
    }

    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const user = await User.findById(uId).lean();
    const geminiApiKey = this.resolveGeminiApiKey(user);

    if (!geminiApiKey) {
      return {
        transcript: rawTranscript,
        lessonsLearned: rawLesson,
        nextDayPlan: rawPlan,
        rephrased: false,
      };
    }

    const preferredModel = (user as any)?.aiSettings?.model;
    const candidateModels = Array.from(
      new Set(
        [
          preferredModel,
          'gemini-2.5-flash',
          'gemini-2.0-flash',
          'gemini-1.5-flash',
          'gemini-flash-latest',
        ].filter((m): m is string => Boolean(m && typeof m === 'string'))
      )
    );

    const systemPrompt = `You are a trading journal editor who polishes spoken or typed trade notes into clear, fluent, natural, grammatically correct English.
Rules:
- Keep 100% of the trader's authentic meaning, first-person voice, emotions, and intent.
- Fix broken grammar, awkward phrasing, stutters, and filler words ("uh", "umm", "matlab", "like").
- Translate any Hindi/Hinglish phrases smoothly into crisp, natural trading English.
- Preserve EVERY exact symbol, ticker, price level, stop loss, target, lot size, R-multiple, and timeframe mentioned. NEVER invent facts, prices, or outcomes that were not stated.
- Keep it concise and natural (do not bloat short notes into long essays).

Respond strictly in valid JSON matching the fields provided:
{
  "transcript": string | null,
  "lessonsLearned": string | null,
  "nextDayPlan": string | null
}`;

    const contextHeader = [
      params.recordedPhase ? `Phase: ${params.recordedPhase}` : null,
      params.symbol ? `Symbol: ${params.symbol}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    const payloadObj = {
      transcript: rawTranscript || null,
      lessonsLearned: rawLesson || null,
      nextDayPlan: rawPlan || null,
    };

    for (const model of candidateModels) {
      try {
        AiUsageTrackerService.recordRequest(uId, 'VOICE_JOURNAL', model).catch(() => {});

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiApiKey}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20000);

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [
              {
                parts: [
                  {
                    text: `${contextHeader ? `${contextHeader}\n` : ''}Polish these trade voice note fields into fluent English:\n${JSON.stringify(payloadObj)}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.15,
              responseMimeType: 'application/json',
            },
          }),
        });

        clearTimeout(timeout);
        if (!res.ok) continue;

        const resJson: any = await res.json();
        const rawText = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) continue;

        const cleanedJson = String(rawText)
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```\s*$/i, '')
          .trim();
        const parsed = JSON.parse(cleanedJson);

        const polishedTranscript =
          rawTranscript && typeof parsed.transcript === 'string' && parsed.transcript.trim()
            ? parsed.transcript.trim()
            : rawTranscript;
        const polishedLesson =
          rawLesson && typeof parsed.lessonsLearned === 'string' && parsed.lessonsLearned.trim()
            ? parsed.lessonsLearned.trim()
            : rawLesson;
        const polishedPlan =
          rawPlan && typeof parsed.nextDayPlan === 'string' && parsed.nextDayPlan.trim()
            ? parsed.nextDayPlan.trim()
            : rawPlan;

        return {
          transcript: polishedTranscript,
          lessonsLearned: polishedLesson,
          nextDayPlan: polishedPlan,
          rephrased: true,
          modelUsed: model,
        };
      } catch (err: any) {
        console.warn(`[AiVoiceJournalService] rephraseTranscript model ${model} failed:`, err?.message || err);
      }
    }

    return {
      transcript: rawTranscript,
      lessonsLearned: rawLesson,
      nextDayPlan: rawPlan,
      rephrased: false,
    };
  }

  /**
   * Processes an audio voice message: downloads/accepts buffer, transcribes, evaluates psychology,
   * updates the linked Trade (if specified), and safely auto-fills DailyJournal.
   */
  static async processVoiceMessage(params: {
    userId: string | mongoose.Types.ObjectId;
    botToken?: string;
    fileId?: string;
    audioBuffer?: Buffer;
    mimeType?: string;
    caption?: string;
    tradeId?: string | mongoose.Types.ObjectId;
    recordedPhase?: string;
    journalDate?: string;
    accountId?: string | mongoose.Types.ObjectId;
    skipDailyJournal?: boolean;
  }): Promise<{
    transcription: string;
    emotionalState: string;
    disciplineScore: number;
    lessonsLearned: string;
    nextDayPlan?: string;
    marketConditions?: string;
    marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    identifiedMistakes: string[];
    journalDate: string;
    tradeId?: string;
    transcriptionStatus: 'COMPLETED' | 'FAILED';
    transcriptionError?: string;
    modelUsed?: string;
  }> {
    const { userId, botToken, fileId, caption, tradeId, recordedPhase, skipDailyJournal } = params;
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const targetDateStr = params.journalDate || new Date().toISOString().slice(0, 10);
    const isEodBrief = recordedPhase === 'EOD_BRIEF';

    let audioBuffer: Buffer;
    let mimeType = params.mimeType || 'audio/ogg';

    if (params.audioBuffer) {
      audioBuffer = params.audioBuffer;
    } else if (botToken && fileId) {
      const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
      if (!realToken) {
        throw new Error('Invalid bot token for voice message processing.');
      }

      const getFileUrl = `https://api.telegram.org/bot${realToken}/getFile?file_id=${fileId}`;
      const fileRes = await fetch(getFileUrl);
      if (!fileRes.ok) {
        throw new Error('Failed to retrieve voice file details from Telegram API.');
      }

      const fileJson: any = await fileRes.json();
      const filePath = fileJson?.result?.file_path;
      if (!filePath) {
        throw new Error('Telegram file path not found.');
      }

      const downloadUrl = `https://api.telegram.org/file/bot${realToken}/${filePath}`;
      const audioRes = await fetch(downloadUrl);
      if (!audioRes.ok) {
        throw new Error('Failed to download voice binary from Telegram servers.');
      }

      audioBuffer = Buffer.from(await audioRes.arrayBuffer());
      if (filePath.endsWith('.mp3')) mimeType = 'audio/mpeg';
      else if (filePath.endsWith('.m4a')) mimeType = 'audio/mp4';
      else if (filePath.endsWith('.wav')) mimeType = 'audio/wav';
      else mimeType = 'audio/ogg';
    } else {
      throw new Error('Either audioBuffer or botToken and fileId must be provided for voice processing.');
    }

    const dayTradesContext = isEodBrief ? await this.buildDayTradesContext(uId, targetDateStr) : undefined;

    // Run multi-model Gemini transcription & psychology analysis
    const aiResult = await this.transcribeAudioBuffer({
      userId: uId,
      audioBuffer,
      mimeType,
      caption,
      mode: isEodBrief ? 'EOD_BRIEF' : 'TRADE',
      recordedPhase,
      dayTradesContext,
    });

    const {
      transcription,
      emotionalState,
      disciplineScore,
      lessonsLearned,
      nextDayPlan,
      marketConditions,
      marketBias,
      identifiedMistakes,
      transcriptionStatus,
      transcriptionError,
      modelUsed,
    } = aiResult;

    // Update linked Trade (when not an EOD session-wide brief)
    let linkedTradeIdStr: string | undefined = undefined;
    if (tradeId && !isEodBrief) {
      const tOid = typeof tradeId === 'string' ? new mongoose.Types.ObjectId(tradeId) : tradeId;
      const targetTrade = await Trade.findOne({ _id: tOid, userId: uId });
      if (targetTrade) {
        linkedTradeIdStr = targetTrade._id.toString();
        if (!targetTrade.psychology) {
          targetTrade.psychology = {} as any;
        }

        const timeIST = new Date().toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
        });
        const phaseUpper = String(recordedPhase || 'POST_TRADE').toUpperCase();
        const phaseLabel =
          phaseUpper === 'PRE_TRADE'
            ? 'Pre-Trade Voice Reflection'
            : phaseUpper === 'IN_TRADE'
            ? 'In-Trade Voice Reflection'
            : 'Post-Trade Voice Reflection';
        const tradeNote = `[${timeIST} IST] 🎙️ **${phaseLabel}:** "${transcription}"\n• Sentiment: ${emotionalState} | Lesson: ${lessonsLearned}`;
        const existingNotes = targetTrade.psychology.notes || '';
        targetTrade.psychology.notes = existingNotes ? `${existingNotes}\n\n${tradeNote}` : tradeNote;

        if (transcriptionStatus === 'COMPLETED') {
          // Map detected emotional state to the exact trade lifecycle field
          if (phaseUpper === 'PRE_TRADE') {
            targetTrade.psychology.emotionBefore = emotionalState;
            if (!targetTrade.thesis) targetTrade.thesis = {} as any;
            if (!targetTrade.thesis?.entryRationale && transcription) {
              targetTrade.thesis!.entryRationale = transcription;
            }
            if (!targetTrade.psychology.disciplineScore) {
              targetTrade.psychology.disciplineScore = disciplineScore;
            }
          } else if (phaseUpper === 'IN_TRADE') {
            targetTrade.psychology.emotionDuring = emotionalState;
            if (!targetTrade.psychology.disciplineScore) {
              targetTrade.psychology.disciplineScore = disciplineScore;
            }
          } else {
            targetTrade.psychology.emotionAfter = emotionalState;
            targetTrade.psychology.disciplineScore = disciplineScore;
            targetTrade.psychology.lessonsLearned = lessonsLearned;
          }
        }

        if (identifiedMistakes.length > 0) {
          const currentMistakes = new Set(targetTrade.psychology.mistakes || []);
          for (const m of identifiedMistakes) {
            currentMistakes.add(m);
          }
          targetTrade.psychology.mistakes = Array.from(currentMistakes);
        }

        targetTrade.auditLog.push({
          action: 'AI_VOICE_REFLECTION_PROCESSED',
          timestamp: new Date(),
          details: {
            recordedPhase: phaseUpper,
            emotionalState,
            disciplineScore,
            lessonsLearned,
            identifiedMistakes,
            transcriptionStatus,
            modelUsed,
          },
          changedBy: 'ai',
        });

        await targetTrade.save();
      }
    }

    // Safely auto-fill / append to DailyJournal for targetDateStr
    if (!skipDailyJournal) {
      const scopeKey = params.accountId ? String(params.accountId) : 'ALL';
      let journalEntry = await DailyJournal.findOne({ userId: uId, date: targetDateStr, scopeKey });
      if (!journalEntry && scopeKey !== 'ALL') {
        journalEntry = await DailyJournal.findOne({ userId: uId, date: targetDateStr, scopeKey: 'ALL' });
      }
      if (!journalEntry) {
        journalEntry = await DailyJournal.findOne({ userId: uId, date: targetDateStr });
      }

      const existingNotes = journalEntry?.notes ? `${journalEntry.notes}\n\n` : '';
      const mistakesSuffix =
        identifiedMistakes.length > 0 ? ` | *Detected Errors:* ${identifiedMistakes.join(', ')}` : '';
      const timeLabel = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

      const noteBlock = isEodBrief
        ? `🌙 **EOD Voice Brief (${timeLabel}):**\n${transcription}\n*Emotional State:* ${emotionalState} | *Discipline:* ${disciplineScore}/5${mistakesSuffix}\n*Key Lesson:* ${lessonsLearned}${nextDayPlan ? `\n*Tomorrow's Plan:* ${nextDayPlan}` : ''}`
        : `🎙️ **Voice Reflection (${timeLabel}):**\n${transcription}\n*Emotional State:* ${emotionalState} | *Discipline:* ${disciplineScore}/5${mistakesSuffix}\n*Key Lesson:* ${lessonsLearned}`;

      const updatedNotes = `${existingNotes}${noteBlock}`;
      const setPatch: Record<string, any> = {
        notes: updatedNotes,
      };

      // Safe auto-fill: only populate structured fields when transcription succeeded, preserving existing manual edits
      if (transcriptionStatus === 'COMPLETED') {
        if (!journalEntry?.emotionalState || isEodBrief) {
          setPatch.emotionalState = emotionalState;
        }
        if (isEodBrief) {
          if (!journalEntry?.disciplineRating) setPatch.disciplineRating = disciplineScore;
          if (!journalEntry?.marketConditions && marketConditions) setPatch.marketConditions = marketConditions;
          if (!journalEntry?.marketBias && marketBias) setPatch.marketBias = marketBias;
          if (!journalEntry?.lessonsLearned && lessonsLearned) setPatch.lessonsLearned = lessonsLearned;
          if (!journalEntry?.nextDayPlan && nextDayPlan) setPatch.nextDayPlan = nextDayPlan;
          if (identifiedMistakes.length > 0) {
            setPatch.mistakes = Array.from(new Set([...(journalEntry?.mistakes || []), ...identifiedMistakes]));
          }
        } else if (!journalEntry?.lessonsLearned && lessonsLearned) {
          setPatch.lessonsLearned = lessonsLearned;
        }
      }

      if (journalEntry) {
        await DailyJournal.updateOne({ _id: journalEntry._id }, { $set: setPatch });
      } else {
        await DailyJournal.findOneAndUpdate(
          { userId: uId, date: targetDateStr, scopeKey },
          {
            $set: {
              ...setPatch,
              scopeKey,
              ...(params.accountId && mongoose.Types.ObjectId.isValid(String(params.accountId))
                ? { accountId: new mongoose.Types.ObjectId(String(params.accountId)) }
                : {}),
            },
          },
          { upsert: true, new: true }
        );
      }
    }

    return {
      transcription,
      emotionalState,
      disciplineScore,
      lessonsLearned,
      nextDayPlan,
      marketConditions,
      marketBias,
      identifiedMistakes,
      journalDate: targetDateStr,
      tradeId: linkedTradeIdStr,
      transcriptionStatus,
      transcriptionError,
      modelUsed,
    };
  }
}
