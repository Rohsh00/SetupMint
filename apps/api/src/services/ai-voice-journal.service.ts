/**
 * SetupMint - AI Voice Journaling & Emotional Sentiment Service
 *
 * Transcribes audio voice notes sent from Telegram or the Web Mic Recorder:
 * 1. Normalizes audio MIME types and runs Gemini multi-model fallback transcription
 * 2. Extracts clean transcription, emotional state, discipline score, mistakes, and key lesson
 * 3. Updates the linked Trade (if specified) and today's DailyJournal
 */

import mongoose from 'mongoose';
import { DailyJournal, User, Trade } from '../db/models/index.js';
import { config } from '../config.js';
import { safeDecryptSecret } from './crypto.service.js';
import { AiUsageTrackerService } from './ai-usage-tracker.service.js';

export interface VoiceTranscriptionResult {
  transcription: string;
  emotionalState: string;
  disciplineScore: number;
  lessonsLearned: string;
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
    if (user?.aiSettings?.geminiApiKey) {
      const dec = safeDecryptSecret(user.aiSettings.geminiApiKey);
      geminiApiKey =
        dec || (user.aiSettings.geminiApiKey.startsWith('••') ? undefined : user.aiSettings.geminiApiKey);
    }
    if (!geminiApiKey && config.geminiApiKey) {
      geminiApiKey = config.geminiApiKey;
    }
    return geminiApiKey;
  }

  /**
   * Pure AI audio transcription + psychology extraction using Gemini with multi-model fallback.
   * Never silently pretends transcription succeeded if all models fail.
   */
  static async transcribeAudioBuffer(params: {
    userId: string | mongoose.Types.ObjectId;
    audioBuffer: Buffer;
    mimeType?: string;
    caption?: string;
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

    const systemPrompt = `You are a trader psychology coach and voice transcription engine.
Transcribe the trader's audio voice note accurately (preserve trading terms like SL, TP, BE, R-multiple, liquidity sweep, XAUUSD, NIFTY, lot size, etc.; if spoken in Hinglish or Hindi/English mix, transcribe clearly into readable English/Hinglish).
Analyze their emotional state, sentiment, and execution discipline:
- emotionalState: "CONFIDENT" | "FRUSTRATED" | "TILTED" | "FEARFUL" | "GREEDY" | "DISCIPLINED" | "CALM"
- disciplineScore: integer (1 to 5)
- lessonsLearned: 1-2 sentence key takeaway or operational rule extracted from what they said
- identifiedMistakes: array of strings of any trading errors mentioned (e.g. "EXITED_EARLY", "MOVED_STOP_LOSS", "REVENGE_TRADE", "OVERSIZED", "FOMO_ENTRY", "CHASED_ENTRY", "WIDER_STOP", "NO_STOP_LOSS")
- cleanTranscription: accurate text of what was spoken

Respond strictly in valid JSON:
{
  "cleanTranscription": string,
  "emotionalState": string,
  "disciplineScore": number,
  "lessonsLearned": string,
  "identifiedMistakes": string[]
}`;

    let lastError = 'All Gemini models failed to transcribe audio.';

    for (const model of candidateModels) {
      try {
        AiUsageTrackerService.recordRequest(uId, 'VOICE_JOURNAL', model).catch(() => {});

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiApiKey}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25000);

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
                  {
                    text: 'Transcribe this voice journal entry, analyze trader psychology, identify trading mistakes, and extract lessons.',
                  },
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
        const identifiedMistakes = Array.isArray(parsed.identifiedMistakes)
          ? parsed.identifiedMistakes.filter((m: any) => typeof m === 'string' && m.trim().length > 0)
          : [];

        return {
          transcription,
          emotionalState,
          disciplineScore,
          lessonsLearned,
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
   * Processes an audio voice message: downloads/accepts buffer, transcribes, evaluates psychology,
   * updates the linked Trade (if specified), and logs to today's DailyJournal with zero manual typing.
   */
  static async processVoiceMessage(params: {
    userId: string | mongoose.Types.ObjectId;
    botToken?: string;
    fileId?: string;
    audioBuffer?: Buffer;
    mimeType?: string;
    caption?: string;
    tradeId?: string | mongoose.Types.ObjectId;
    skipDailyJournal?: boolean;
  }): Promise<{
    transcription: string;
    emotionalState: string;
    disciplineScore: number;
    lessonsLearned: string;
    identifiedMistakes: string[];
    journalDate: string;
    tradeId?: string;
    transcriptionStatus: 'COMPLETED' | 'FAILED';
    transcriptionError?: string;
    modelUsed?: string;
  }> {
    const { userId, botToken, fileId, caption, tradeId, skipDailyJournal } = params;
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const todayStr = new Date().toISOString().slice(0, 10);

    let audioBuffer: Buffer;
    let mimeType = params.mimeType || 'audio/ogg';

    if (params.audioBuffer) {
      audioBuffer = params.audioBuffer;
    } else if (botToken && fileId) {
      // 1. Fetch file path from Telegram Bot API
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

      // 2. Download audio binary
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

    // 3. Run multi-model Gemini transcription & psychology analysis
    const aiResult = await this.transcribeAudioBuffer({
      userId: uId,
      audioBuffer,
      mimeType,
      caption,
    });

    const {
      transcription,
      emotionalState,
      disciplineScore,
      lessonsLearned,
      identifiedMistakes,
      transcriptionStatus,
      transcriptionError,
      modelUsed,
    } = aiResult;

    // 4. If tradeId is provided, attach and update the Trade model directly
    let linkedTradeIdStr: string | undefined = undefined;
    if (tradeId) {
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
        const tradeNote = `[${timeIST} IST] 🎙️ **Voice Reflection:** "${transcription}"\n• Sentiment: ${emotionalState} | Lesson: ${lessonsLearned}`;
        const existingNotes = targetTrade.psychology.notes || '';
        targetTrade.psychology.notes = existingNotes ? `${existingNotes}\n\n${tradeNote}` : tradeNote;

        // Only overwrite structured psychology fields when AI transcription succeeded
        if (transcriptionStatus === 'COMPLETED') {
          targetTrade.psychology.emotionAfter = emotionalState;
          targetTrade.psychology.disciplineScore = disciplineScore;
          targetTrade.psychology.lessonsLearned = lessonsLearned;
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

    // 5. Append to DailyJournal for today
    if (!skipDailyJournal) {
      const journalEntry = await DailyJournal.findOne({ userId: uId, date: todayStr });
      const existingNotes = journalEntry?.notes ? `${journalEntry.notes}\n\n` : '';
      const mistakesSuffix =
        identifiedMistakes.length > 0 ? ` | *Detected Errors:* ${identifiedMistakes.join(', ')}` : '';
      const updatedNotes = `${existingNotes}🎙️ **Voice Reflection (${new Date().toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
      })}):**\n${transcription}\n*Emotional State:* ${emotionalState} | *Discipline:* ${disciplineScore}/5${mistakesSuffix}\n*Key Lesson:* ${lessonsLearned}`;

      await DailyJournal.findOneAndUpdate(
        { userId: uId, date: todayStr },
        {
          $set: {
            notes: updatedNotes,
            ...(transcriptionStatus === 'COMPLETED'
              ? {
                  emotionalState: emotionalState as any,
                  lessonsLearned: lessonsLearned,
                }
              : {}),
          },
        },
        { upsert: true, new: true }
      );
    }

    return {
      transcription,
      emotionalState,
      disciplineScore,
      lessonsLearned,
      identifiedMistakes,
      journalDate: todayStr,
      tradeId: linkedTradeIdStr,
      transcriptionStatus,
      transcriptionError,
      modelUsed,
    };
  }
}
