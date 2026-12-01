/**
 * SetupMint — Idempotent Voice Notes Backfill Script
 *
 * Safely upgrades existing audio Attachments (e.g., Telegram voice-reflection-*.oga
 * saved previously under category='REVIEW') into first-class Voice Vault records:
 *  - Sets category = 'VOICE_NOTE'
 *  - Sets accountId from linked Trade
 *  - Populates voiceMeta (durationSeconds, source, recordedPhase, transcript,
 *    transcriptionStatus, emotionalState, disciplineScore, lessonsLearned, journalDate)
 *  - Recalculates and persists accurate Trade.voiceNoteCount
 *
 * SAFETY: Strictly additive & idempotent. NEVER deletes any user or trade data.
 */

import mongoose from 'mongoose';
import { config } from '../config.js';
import { Attachment, Trade } from '../db/models/index.js';
import { getVoiceAttachmentMongoCondition, VoiceNoteService } from '../services/voice-note.service.js';

function parseDurationFromDesc(desc?: string): number {
  if (!desc) return 0;
  const m = desc.match(/\((\d+)\s*s\)/i);
  return m ? Number(m[1]) || 0 : 0;
}

function extractTranscriptFromTradeNotes(notes?: string): {
  transcript?: string;
  emotionalState?: string;
  lessonsLearned?: string;
} {
  if (!notes) return {};
  const match = notes.match(/Voice Reflection:\*\*\s*"([^"]+)"/i);
  const sentimentMatch = notes.match(/Sentiment:\s*([A-Z_]+)/i);
  const lessonMatch = notes.match(/Lesson:\s*([^\n]+)/i);
  const transcript = match?.[1]?.trim();
  return {
    transcript: transcript && transcript !== 'Voice reflection recorded.' ? transcript : undefined,
    emotionalState: sentimentMatch?.[1]?.trim(),
    lessonsLearned: lessonMatch?.[1]?.trim(),
  };
}

async function run() {
  if (!config.mongodbUri) {
    throw new Error('MONGODB_URI is not configured.');
  }

  await mongoose.connect(config.mongodbUri);
  console.log('[BackfillVoiceNotes] Connected to MongoDB Atlas.');

  const voiceAttachments = await Attachment.find(getVoiceAttachmentMongoCondition());
  console.log(`[BackfillVoiceNotes] Found ${voiceAttachments.length} existing voice attachment(s).`);

  const touchedTradeIds = new Set<string>();
  let upgradedCount = 0;

  for (const att of voiceAttachments) {
    let changed = false;

    if (att.category !== 'VOICE_NOTE') {
      att.category = 'VOICE_NOTE';
      changed = true;
    }

    let linkedTrade: any = null;
    if (att.tradeId) {
      touchedTradeIds.add(att.tradeId.toString());
      linkedTrade = await Trade.findById(att.tradeId).lean();
      if (linkedTrade?.accountId && !att.accountId) {
        att.accountId = linkedTrade.accountId;
        changed = true;
      }
    }

    const existingVm = att.voiceMeta || ({} as any);
    if (!att.voiceMeta || !existingVm.source || !existingVm.journalDate) {
      const parsedFromNotes = extractTranscriptFromTradeNotes(linkedTrade?.psychology?.notes);
      const durationSeconds = existingVm.durationSeconds || parseDurationFromDesc(att.description);
      const source =
        existingVm.source ||
        (typeof att.description === 'string' && att.description.toLowerCase().includes('telegram')
          ? 'TELEGRAM'
          : 'WEB_MIC');
      const recordedPhase =
        existingVm.recordedPhase || (linkedTrade ? (linkedTrade.status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE') : 'DAILY');
      const journalDate =
        existingVm.journalDate ||
        (linkedTrade?.tradeDate
          ? new Date(linkedTrade.tradeDate).toISOString().slice(0, 10)
          : new Date(att.createdAt || Date.now()).toISOString().slice(0, 10));

      const transcript = existingVm.transcript || parsedFromNotes.transcript || '';
      const hasRealTranscript = Boolean(transcript && transcript !== 'Voice reflection recorded.');

      att.voiceMeta = {
        ...existingVm,
        durationSeconds,
        source,
        recordedPhase,
        transcript: transcript || 'Voice reflection recorded.',
        transcriptionStatus: hasRealTranscript ? 'COMPLETED' : 'FAILED',
        emotionalState: existingVm.emotionalState || parsedFromNotes.emotionalState || linkedTrade?.psychology?.emotionAfter,
        disciplineScore: existingVm.disciplineScore || linkedTrade?.psychology?.disciplineScore,
        lessonsLearned: existingVm.lessonsLearned || parsedFromNotes.lessonsLearned || linkedTrade?.psychology?.lessonsLearned,
        identifiedMistakes: existingVm.identifiedMistakes || [],
        isPinned: Boolean(existingVm.isPinned),
        tags: existingVm.tags || [],
        journalDate,
      };
      att.markModified('voiceMeta');
      changed = true;
    }

    if (changed) {
      await att.save();
      upgradedCount++;
    }
  }

  for (const tid of touchedTradeIds) {
    const count = await VoiceNoteService.syncTradeVoiceNoteCount(tid);
    console.log(`[BackfillVoiceNotes] Synced Trade ${tid} -> voiceNoteCount=${count}`);
  }

  console.log(`[BackfillVoiceNotes] Done. Upgraded ${upgradedCount} attachment(s), synced ${touchedTradeIds.size} trade(s).`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('[BackfillVoiceNotes] Failed:', err);
  process.exit(1);
});
