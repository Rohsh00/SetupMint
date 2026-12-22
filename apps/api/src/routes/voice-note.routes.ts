import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { validateObjectIdParam } from '../middleware/validate.js';
import { AccountScopeService, resolveAccountContext } from '../services/account-scope.service.js';
import { VoiceNoteService } from '../services/voice-note.service.js';
import { AiVoiceSynthesisService } from '../services/ai-voice-synthesis.service.js';
import { config } from '../config.js';
import type { VoiceNotePhase, VoiceNoteSource, VoiceSynthesisMode } from '@tradevault/shared';

const ALLOWED_AUDIO_MIMES = [
  'audio/webm',
  'audio/ogg',
  'audio/oga',
  'audio/opus',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'video/webm', // Chrome sometimes tags audio-only MediaRecorder blobs as video/webm
];

function isAllowedAudioMime(rawMime: string): boolean {
  const base = (rawMime || '').split(';')[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIMES.includes(base) || base.startsWith('audio/');
}

export const voiceNoteRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', requireAuth);

  // GET /api/v1/voice-notes — Account-scoped Voice Vault hub feed + KPI summary
  app.get('/', async (req: any, reply) => {
    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountCtx = await resolveAccountContext(req.user!.id, scope);
    const isAllAccountsScope = scope.mode === 'ALL' && !req.query.accountId && !req.query.account;

    const {
      tradeId,
      symbol,
      emotion,
      source,
      phase,
      outcome,
      pinnedOnly,
      eodOnly,
      needsReviewOnly,
      search,
      startDate,
      endDate,
      page,
      limit,
    } = req.query || {};

    const result = await VoiceNoteService.listVoiceNotes({
      userId: req.user!.id,
      accountIds: accountCtx.accountIds,
      isAllAccountsScope,
      tradeId,
      symbol,
      emotion,
      source,
      phase,
      outcome,
      pinnedOnly: pinnedOnly === 'true' || pinnedOnly === true,
      eodOnly: eodOnly === 'true' || eodOnly === true,
      needsReviewOnly: needsReviewOnly === 'true' || needsReviewOnly === true,
      search,
      startDate,
      endDate,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 30,
    });

    return reply.send({
      success: true,
      data: result,
    });
  });

  // POST /api/v1/voice-notes — Upload or record a new voice note (multipart OR JSON base64)
  app.post('/', async (req: any, reply) => {
    const maxBytes = (config.maxFileSizeMb || 10) * 1024 * 1024;
    let audioBuffer: Buffer;
    let mimeType = 'audio/webm';
    let originalName: string | undefined;
    let durationSeconds = 0;
    let tradeId: string | undefined;
    let accountId: string | undefined;
    let journalDate: string | undefined;
    let recordedPhase: VoiceNotePhase | undefined;
    let title: string | undefined;
    let caption: string | undefined;
    let source: VoiceNoteSource = 'WEB_MIC';
    let tags: string[] | undefined;

    if (req.isMultipart && req.isMultipart()) {
      const data = await req.file();
      if (!data) {
        return reply.status(400).send({
          success: false,
          error: { code: 'NO_AUDIO_FILE', message: 'No audio file uploaded.' },
        });
      }

      if (!isAllowedAudioMime(data.mimetype)) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'INVALID_AUDIO_TYPE',
            message: 'Unsupported audio file format. Allowed: WebM, OGG, MP3, M4A, WAV, AAC.',
          },
        });
      }

      audioBuffer = await data.toBuffer();
      mimeType = data.mimetype;
      originalName = data.filename;
      const fields: any = data.fields || {};
      durationSeconds = Number(fields.durationSeconds?.value || 0) || 0;
      tradeId = fields.tradeId?.value || undefined;
      accountId = fields.accountId?.value || undefined;
      journalDate = fields.journalDate?.value || undefined;
      recordedPhase = fields.recordedPhase?.value || undefined;
      title = fields.title?.value || undefined;
      caption = fields.caption?.value || undefined;
      source = (fields.source?.value as VoiceNoteSource) || 'WEB_MIC';
      if (fields.tags?.value) {
        try {
          tags = JSON.parse(fields.tags.value);
        } catch {
          tags = String(fields.tags.value)
            .split(',')
            .map((t: string) => t.trim())
            .filter(Boolean);
        }
      }
    } else {
      const body = req.body || {};
      if (!body.audioBase64 || typeof body.audioBase64 !== 'string') {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_AUDIO', message: 'audioBase64 or multipart audio file is required.' },
        });
      }
      const cleanBase64 = body.audioBase64.replace(/^data:[^;]+;base64,/, '');
      audioBuffer = Buffer.from(cleanBase64, 'base64');
      mimeType = body.mimeType || 'audio/webm';
      if (!isAllowedAudioMime(mimeType)) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_AUDIO_TYPE', message: 'Unsupported audio MIME type.' },
        });
      }
      originalName = body.originalName;
      durationSeconds = Number(body.durationSeconds || 0) || 0;
      tradeId = body.tradeId || undefined;
      accountId = body.accountId || undefined;
      journalDate = body.journalDate || undefined;
      recordedPhase = body.recordedPhase || undefined;
      title = body.title || undefined;
      caption = body.caption || undefined;
      source = (body.source as VoiceNoteSource) || 'WEB_MIC';
      tags = Array.isArray(body.tags) ? body.tags : undefined;
    }

    if (!audioBuffer || audioBuffer.length === 0) {
      return reply.status(400).send({
        success: false,
        error: { code: 'EMPTY_AUDIO', message: 'Audio recording is empty.' },
      });
    }

    if (audioBuffer.length > maxBytes) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'FILE_TOO_LARGE',
          message: `Audio file exceeds maximum size of ${config.maxFileSizeMb} MB.`,
        },
      });
    }

    const created = await VoiceNoteService.createVoiceNote({
      userId: req.user!.id,
      audioBuffer,
      mimeType,
      originalName,
      durationSeconds,
      source,
      recordedPhase,
      tradeId,
      accountId,
      journalDate,
      title,
      caption,
      tags,
    });

    return reply.status(201).send({
      success: true,
      data: created,
    });
  });

  // POST /api/v1/voice-notes/text — Create a Pre/In/Post-Trade or Daily reflection from written text (optionally synthesized to MP3 voice)
  app.post('/text', async (req: any, reply) => {
    const body = req.body || {};
    const textContent = String(body.textContent || body.transcript || '').trim();
    if (!textContent) {
      return reply.status(400).send({
        success: false,
        error: { code: 'EMPTY_TEXT', message: 'Reflection text is required.' },
      });
    }
    if (textContent.length > 5000) {
      return reply.status(400).send({
        success: false,
        error: { code: 'TEXT_TOO_LONG', message: 'Reflection text must be 5,000 characters or fewer.' },
      });
    }

    try {
      const created = await VoiceNoteService.createTextReflection({
        userId: req.user!.id,
        textContent,
        convertToVoice: body.convertToVoice !== false,
        recordedPhase: body.recordedPhase || undefined,
        tradeId: body.tradeId || undefined,
        accountId: body.accountId || undefined,
        journalDate: body.journalDate || undefined,
        title: body.title || undefined,
        tags: Array.isArray(body.tags) ? body.tags : undefined,
      });

      return reply.status(201).send({
        success: true,
        data: created,
      });
    } catch (err: any) {
      req.log.error(err, '[VoiceNoteRoutes] Failed to create text reflection');
      return reply.status(500).send({
        success: false,
        error: { code: 'TEXT_REFLECTION_FAILED', message: err?.message || 'Failed to save written reflection.' },
      });
    }
  });

  // POST /api/v1/voice-notes/summarize — AI synthesis across Daily Journal, Voice Vault Digest, or 3-Stage Trade Story
  app.post('/summarize', async (req: any, reply) => {
    const body = req.body || {};
    const mode = String(body.mode || 'VOICE_DIGEST').toUpperCase() as VoiceSynthesisMode;

    try {
      if (mode === 'DAILY_JOURNAL') {
        const date = String(body.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_DATE', message: 'Valid YYYY-MM-DD date is required for DAILY_JOURNAL synthesis.' },
          });
        }
        const data = await AiVoiceSynthesisService.synthesizeDailyJournal({
          userId: req.user!.id,
          date,
          accountId: body.accountId || undefined,
          applyToJournal: Boolean(body.applyToJournal),
        });
        return reply.send({ success: true, mode, data });
      }

      if (mode === 'TRADE_STORY') {
        const tradeId = String(body.tradeId || '').trim();
        if (!tradeId) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_TRADE_ID', message: 'tradeId is required for TRADE_STORY synthesis.' },
          });
        }
        const data = await AiVoiceSynthesisService.synthesizeTradeStory({
          userId: req.user!.id,
          tradeId,
          applyToTrade: Boolean(body.applyToTrade),
        });
        return reply.send({ success: true, mode, data });
      }

      // Default: VOICE_DIGEST
      const data = await AiVoiceSynthesisService.synthesizeVoiceDigest({
        userId: req.user!.id,
        startDate: body.startDate || undefined,
        endDate: body.endDate || undefined,
        accountId: body.accountId || undefined,
        symbol: body.symbol || undefined,
        phase: body.phase || undefined,
        emotion: body.emotion || undefined,
        search: body.search || undefined,
        limit: body.limit ? Number(body.limit) : undefined,
      });
      return reply.send({ success: true, mode: 'VOICE_DIGEST', data });
    } catch (err: any) {
      return reply.status(400).send({
        success: false,
        error: { code: 'VOICE_SYNTHESIS_ERROR', message: err?.message || 'Unable to synthesize voice notes.' },
      });
    }
  });

  // POST /api/v1/voice-notes/promote-rule — Promote an AI-extracted rule to User Pre-Trade Checklist
  app.post('/promote-rule', async (req: any, reply) => {
    const body = req.body || {};
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    if (label.length < 4) {
      return reply.status(400).send({
        success: false,
        error: { code: 'INVALID_RULE', message: 'Rule label must be at least 4 characters.' },
      });
    }

    try {
      const data = await AiVoiceSynthesisService.promoteRuleToPreTradeChecklist({
        userId: req.user!.id,
        label,
        category: body.category,
        required: body.required,
      });
      return reply.send({ success: true, data });
    } catch (err: any) {
      return reply.status(400).send({
        success: false,
        error: { code: 'PROMOTE_RULE_ERROR', message: err?.message || 'Failed to add checklist rule.' },
      });
    }
  });

  // PATCH /api/v1/voice-notes/:id — Edit transcript, title, lesson, pin, emotion, or re-link Trade
  app.patch('/:id', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    try {
      const updated = await VoiceNoteService.updateVoiceNote({
        userId: req.user!.id,
        id: req.params.id,
        patch: req.body || {},
      });

      if (!updated) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Voice note not found.' },
        });
      }

      return reply.send({
        success: true,
        data: updated,
      });
    } catch (err: any) {
      if (err?.message === 'TARGET_TRADE_NOT_FOUND') {
        return reply.status(404).send({
          success: false,
          error: { code: 'TRADE_NOT_FOUND', message: 'Selected trade not found or unauthorized.' },
        });
      }
      throw err;
    }
  });

  // POST /api/v1/voice-notes/:id/rephrase — One-click AI English polishing on existing transcript/lesson
  app.post('/:id/rephrase', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    const updated = await VoiceNoteService.rephraseVoiceNote({
      userId: req.user!.id,
      id: req.params.id,
    });
    if (!updated) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Voice note not found.' },
      });
    }
    return reply.send({
      success: true,
      data: updated,
    });
  });

  // POST /api/v1/voice-notes/:id/retry-transcribe — Re-run AI transcription on stored R2 audio
  app.post('/:id/retry-transcribe', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    try {
      const updated = await VoiceNoteService.retryTranscribe({
        userId: req.user!.id,
        id: req.params.id,
      });
      if (!updated) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Voice note not found.' },
        });
      }
      return reply.send({
        success: true,
        data: updated,
      });
    } catch (err: any) {
      if (err?.code === 'FILE_NOT_FOUND' || err?.name === 'NoSuchKey') {
        return reply.status(404).send({
          success: false,
          error: { code: 'FILE_NOT_FOUND', message: 'Audio file missing from cloud storage.' },
        });
      }
      req.log.error(err, '[VoiceNoteRoutes] Retry transcribe failed');
      return reply.status(500).send({
        success: false,
        error: { code: 'TRANSCRIBE_FAILED', message: err?.message || 'Failed to retry transcription.' },
      });
    }
  });

  // POST /api/v1/voice-notes/:id/synthesize-voice — Convert an existing written reflection to playable MP3 voice audio
  app.post('/:id/synthesize-voice', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    try {
      const updated = await VoiceNoteService.convertTextNoteToVoice({
        userId: req.user!.id,
        id: req.params.id,
      });
      if (!updated) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Reflection not found.' },
        });
      }
      return reply.send({
        success: true,
        data: updated,
      });
    } catch (err: any) {
      req.log.error(err, '[VoiceNoteRoutes] Text-to-Voice synthesis failed');
      return reply.status(500).send({
        success: false,
        error: { code: 'TTS_FAILED', message: err?.message || 'Failed to synthesize voice audio.' },
      });
    }
  });

  // DELETE /api/v1/voice-notes/:id — Remove voice note from R2, Trade link, and MongoDB
  app.delete('/:id', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    const deleted = await VoiceNoteService.deleteVoiceNote({
      userId: req.user!.id,
      id: req.params.id,
    });
    if (!deleted) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Voice note not found.' },
      });
    }
    return reply.send({
      success: true,
      message: 'Voice note deleted successfully.',
    });
  });
};
