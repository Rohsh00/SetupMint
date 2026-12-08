import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import mongoose from 'mongoose';
import {
  completeDisciplineChallengeSchema,
  createDisciplineChallengeSchema,
  disciplineRuleOverrideSchema,
  startDisciplineChallengeSchema,
  toggleDisciplinePrepSchema,
  updateDisciplineChallengeConfigSchema,
} from '@tradevault/shared';
import { requireAuth } from '../middleware/auth.js';
import { DisciplineChallenge } from '../db/models/index.js';
import { DisciplineChallengeService } from '../services/discipline-challenge.service.js';

export const disciplineChallengeRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', requireAuth);

  // GET /api/v1/discipline-challenges — List all cycles for current user
  app.get('/', async (req: any, reply) => {
    const accountId = typeof req.query?.accountId === 'string' ? req.query.accountId : undefined;
    const includeArchived = req.query?.includeArchived === 'true';
    const items = await DisciplineChallengeService.listChallenges(req.user!.id, {
      accountId,
      includeArchived,
    });
    return reply.send({ success: true, data: items });
  });

  // GET /api/v1/discipline-challenges/active — Get active/preparing (or latest) challenge with evaluated 20-trade grid
  app.get('/active', async (req: any, reply) => {
    const accountId = typeof req.query?.accountId === 'string' ? req.query.accountId : undefined;
    const challenge = await DisciplineChallengeService.getActiveOrLatest(req.user!.id, accountId);
    return reply.send({ success: true, data: challenge });
  });

  // GET /api/v1/discipline-challenges/:id — Get specific evaluated challenge
  app.get('/:id', async (req: any, reply) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return reply.status(400).send({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid challenge ID' },
      });
    }
    const doc = await DisciplineChallenge.findOne({ _id: id, userId: req.user!.id });
    if (!doc) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    const evaluated = await DisciplineChallengeService.evaluateChallenge(req.user!.id, doc);
    return reply.send({ success: true, data: evaluated });
  });

  // POST /api/v1/discipline-challenges — Create a new 20-trade challenge
  app.post('/', async (req: any, reply) => {
    const parsed = createDisciplineChallengeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid challenge parameters',
          details: parsed.error.format(),
        },
      });
    }
    const created = await DisciplineChallengeService.createChallenge(req.user!.id, parsed.data);
    return reply.status(201).send({ success: true, data: created });
  });

  // PATCH /api/v1/discipline-challenges/:id/prep — Toggle 0/7 preparation checklist item(s)
  app.patch('/:id/prep', async (req: any, reply) => {
    const parsed = toggleDisciplinePrepSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid preparation checklist payload',
          details: parsed.error.format(),
        },
      });
    }
    const updated = await DisciplineChallengeService.togglePrepItem(
      req.user!.id,
      req.params.id,
      parsed.data
    );
    if (!updated) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: updated });
  });

  // POST /api/v1/discipline-challenges/:id/start — Activate challenge & optionally sync Pre-Trade Checklist guards
  app.post('/:id/start', async (req: any, reply) => {
    const parsed = startDisciplineChallengeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid start challenge parameters',
          details: parsed.error.format(),
        },
      });
    }
    const started = await DisciplineChallengeService.startChallenge(
      req.user!.id,
      req.params.id,
      parsed.data
    );
    if (!started) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: started });
  });

  // PATCH /api/v1/discipline-challenges/:id/config — Update challenge thresholds
  app.patch('/:id/config', async (req: any, reply) => {
    const parsed = updateDisciplineChallengeConfigSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid challenge configuration',
          details: parsed.error.format(),
        },
      });
    }
    const updated = await DisciplineChallengeService.updateConfig(
      req.user!.id,
      req.params.id,
      parsed.data
    );
    if (!updated) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: updated });
  });

  // POST /api/v1/discipline-challenges/:id/override — Self-audit rule override on a specific trade
  app.post('/:id/override', async (req: any, reply) => {
    const parsed = disciplineRuleOverrideSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid rule override payload',
          details: parsed.error.format(),
        },
      });
    }
    const updated = await DisciplineChallengeService.setRuleOverride(
      req.user!.id,
      req.params.id,
      parsed.data
    );
    if (!updated) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: updated });
  });

  // POST /api/v1/discipline-challenges/:id/complete — Complete challenge & save final reflection
  app.post('/:id/complete', async (req: any, reply) => {
    const parsed = completeDisciplineChallengeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid completion payload',
          details: parsed.error.format(),
        },
      });
    }
    const completed = await DisciplineChallengeService.completeChallenge(
      req.user!.id,
      req.params.id,
      parsed.data
    );
    if (!completed) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: completed });
  });

  // DELETE /api/v1/discipline-challenges/:id — Archive challenge
  app.delete('/:id', async (req: any, reply) => {
    const archived = await DisciplineChallengeService.archiveChallenge(
      req.user!.id,
      req.params.id
    );
    if (!archived) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Discipline challenge not found' },
      });
    }
    return reply.send({ success: true, data: { archived: true } });
  });
};
