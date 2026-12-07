import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { calculateRiskAndPositionSize } from '@tradevault/financial-engine';
import { riskCalculatorQuerySchema } from '@tradevault/shared';
import { requireAuth } from '../middleware/auth.js';
import { AiPreTradeCheckService } from '../services/ai-pretrade-check.service.js';
import { PreTradeChecklistService } from '../services/pre-trade-checklist.service.js';
import { User } from '../db/models/index.js';

export const riskRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', requireAuth);

  app.post('/calculate', async (req, reply) => {
    const parseResult = riskCalculatorQuerySchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Invalid risk calculator parameters', details: parseResult.error.format() },
      });
    }

    const result = calculateRiskAndPositionSize(parseResult.data);
    return reply.send({ success: true, data: result });
  });

  // Pre-Trade AI Sanity Check & Guardrail Evaluation
  app.post('/ai-pretrade-check', async (req: any, reply) => {
    try {
      const result = await AiPreTradeCheckService.checkPreTrade(req.user!.id, req.body || {});
      return reply.send({ success: true, data: result });
    } catch (err: any) {
      return reply.status(500).send({
        success: false,
        error: {
          code: 'AI_PRETRADE_CHECK_FAILED',
          message: err.message || 'Pre-trade AI sanity check failed',
        },
      });
    }
  });

  // Pre-Trade Execution Checklist — Get User Config
  app.get('/pretrade-checklist/config', async (req: any, reply) => {
    const user = await User.findById(req.user!.id).select('preTradeChecklistSettings').lean();
    if (!user) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
    }
    const normalized = PreTradeChecklistService.normalizeSettings((user as any).preTradeChecklistSettings);
    return reply.send({ success: true, data: normalized });
  });

  // Pre-Trade Execution Checklist — Update User Config
  app.put('/pretrade-checklist/config', async (req: any, reply) => {
    const normalized = PreTradeChecklistService.normalizeSettings(req.body || {});
    await User.findByIdAndUpdate(
      req.user!.id,
      { $set: { preTradeChecklistSettings: normalized } },
      { new: true }
    );
    return reply.send({ success: true, data: normalized });
  });

  // Pre-Trade Execution Checklist — Live 3-Layer Evaluation (Auto-Guards + Global Rules + Strategy/Variant Rules)
  app.post('/pretrade-checklist/evaluate', async (req: any, reply) => {
    try {
      const result = await PreTradeChecklistService.evaluate(req.user!.id, req.body || {});
      return reply.send({ success: true, data: result });
    } catch (err: any) {
      return reply.status(500).send({
        success: false,
        error: {
          code: 'PRETRADE_CHECKLIST_EVAL_FAILED',
          message: err.message || 'Failed to evaluate pre-trade checklist',
        },
      });
    }
  });
};
