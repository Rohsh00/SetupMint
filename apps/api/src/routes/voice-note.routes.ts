import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { validateObjectIdParam } from '../middleware/validate.js';
import { AccountScopeService, resolveAccountContext } from '../services/account-scope.service.js';
import { VoiceNoteService } from '../services/voice-note.service.js';
import { config } from '../config.js';
import type { VoiceNotePhase, VoiceNoteSource } from '@tradevault/shared';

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
