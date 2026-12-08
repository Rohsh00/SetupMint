import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import {
  createStrategySchema,
  updateStrategySchema,
  deriveMomentumRelation,
  dateRangeSchema,
  buildDateRangeClause,
} from '@tradevault/shared';
import { validateStrategyEdge, calculateVariantAnalytics } from '@tradevault/financial-engine';
import { Strategy, Trade, TradingAccount } from '../db/models/index.js';
import { requireAuth } from '../middleware/auth.js';
import { validateObjectIdParam } from '../middleware/validate.js';
import { AccountScopeService, resolveAccountContext } from '../services/account-scope.service.js';
import { AiStrategyAuditorService } from '../services/ai-strategy-auditor.service.js';
import { StarterPlaybooksService } from '../services/starter-playbooks.service.js';

export const strategyRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', requireAuth);

  // List strategies with aggregated performance statistics and edge validation
  app.get('/', async (req, reply) => {
    const { startDate, endDate } = (req.query || {}) as any;
    if (startDate || endDate) {
      const dateRangeResult = dateRangeSchema.safeParse({ startDate, endDate });
      if (!dateRangeResult.success) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: dateRangeResult.error.issues.map((i) => i.message).join(', ') || 'Invalid date range',
            details: dateRangeResult.error.format(),
          },
        });
      }
    }
    const dateClause = buildDateRangeClause({ startDate, endDate });

    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountCtx = await resolveAccountContext(req.user!.id, scope);
    const accountIds = accountCtx.accountIds;

    const strategies = await Strategy.find({ userId: req.user!.id }).sort({ name: 1 });

    const strategyIds = strategies.map((s) => s._id);

    const matchCriteria: any = {
      userId: new (Trade.base.Types.ObjectId as any)(req.user!.id),
      strategyId: { $in: strategyIds },
      status: 'CLOSED',
      accountId: { $in: accountIds },
    };
    if (dateClause.tradeDate) {
      matchCriteria.tradeDate = dateClause.tradeDate;
    }

    // Aggregate trade statistics grouped by strategyId and currency to prevent cross-currency summation
    const statsAgg = await Trade.aggregate([
      {
        $match: matchCriteria,
      },
      {
        $group: {
          _id: { strategyId: '$strategyId', currency: { $toUpper: { $ifNull: ['$currency', 'USD'] } } },
          totalTrades: { $sum: 1 },
          winTrades: {
            $sum: { $cond: [{ $gt: ['$calculated.netPnL', 0] }, 1, 0] },
          },
          netPnL: { $sum: '$calculated.netPnL' },
          grossWin: {
            $sum: { $cond: [{ $gt: ['$calculated.netPnL', 0] }, '$calculated.netPnL', 0] },
          },
          grossLoss: {
            $sum: { $cond: [{ $lt: ['$calculated.netPnL', 0] }, { $abs: '$calculated.netPnL' }, 0] },
          },
        },
      },
    ]);

    const statsMap = new Map<string, any[]>();
    for (const stat of statsAgg) {
      const sId = stat._id.strategyId.toString();
      const list = statsMap.get(sId) || [];
      list.push(stat);
      statsMap.set(sId, list);
    }

    const closedTradesFilter: any = {
      userId: req.user!.id,
      strategyId: { $in: strategyIds },
      status: 'CLOSED',
      accountId: { $in: accountIds },
    };
    if (dateClause.tradeDate) {
      closedTradesFilter.tradeDate = dateClause.tradeDate;
    }

    // Load closed trades for statistical edge validation per strategy
    const closedTrades = await Trade.find(
      closedTradesFilter,
      {
        _id: 1,
        strategyId: 1,
        tradeDate: 1,
        currency: 1,
        'calculated.netPnL': 1,
        'calculated.realizedRMultiple': 1,
        'risk.realizedRMultiple': 1,
        'risk.riskBudgetAmount': 1,
        'risk.estimatedRiskAmount': 1,
      }
    ).lean();

    const strategyTradesMap = new Map<string, any[]>();
    for (const t of (closedTrades as any[])) {
      if (t.strategyId) {
        const key = t.strategyId.toString();
        const list = strategyTradesMap.get(key) ?? [];
        list.push(t);
        strategyTradesMap.set(key, list);
      }
    }

    const data = strategies.map((s) => {
      const statsList = statsMap.get(s._id.toString()) || [];
      let totalTrades = 0;
      let winTrades = 0;
      let totalGrossWin = 0;
      let totalGrossLoss = 0;
      const byCurrency: Record<string, { netPnL: number; grossWin: number; grossLoss: number; totalTrades: number }> = {};

      for (const stat of statsList) {
        const curr = stat._id.currency;
        totalTrades += stat.totalTrades;
        winTrades += stat.winTrades;
        totalGrossWin += stat.grossWin;
        totalGrossLoss += stat.grossLoss;
        byCurrency[curr] = {
          netPnL: Number(stat.netPnL.toFixed(2)),
          grossWin: Number(stat.grossWin.toFixed(2)),
          grossLoss: Number(stat.grossLoss.toFixed(2)),
          totalTrades: stat.totalTrades,
        };
      }

      const winRate = totalTrades > 0 ? Number(((winTrades / totalTrades) * 100).toFixed(1)) : 0;
      let profitFactor = 0;
      if (totalGrossLoss === 0) {
        profitFactor = totalGrossWin > 0 ? 999.99 : 0;
      } else {
        profitFactor = Number((totalGrossWin / totalGrossLoss).toFixed(2));
      }

      // Edge validation
      const stratTrades = strategyTradesMap.get(s._id.toString()) ?? [];
      const edge = validateStrategyEdge(
        stratTrades.map((t: any) => ({
          id: t._id.toString(),
          tradeDate: t.tradeDate,
          status: 'CLOSED',
          netPnL: t.calculated?.netPnL,
          realizedRMultiple: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
          plannedRiskAmount: t.risk?.riskBudgetAmount ?? t.risk?.estimatedRiskAmount,
        })),
        { seed: s._id.toString(), bootstrapIterations: 2000 }
      );

      const singleCurrStat = (accountCtx.isSingleCurrency && accountCtx.primaryCurrency)
        ? (byCurrency[accountCtx.primaryCurrency] || { netPnL: 0 })
        : undefined;

      return {
        id: s._id.toString(),
        userId: s.userId.toString(),
        name: s.name,
        description: s.description,
        assetClasses: s.assetClasses,
        timeframes: s.timeframes,
        entryRules: s.entryRules,
        stopLossRules: s.stopLossRules,
        targetRules: s.targetRules,
        invalidationCriteria: s.invalidationCriteria,
        checklist: s.checklist,
        minRiskReward: s.minRiskReward,
        tags: s.tags,
        notes: s.notes,
        isActive: s.isActive,
        variants: s.variants || [],
        totalTrades,
        winRate,
        netPnL: singleCurrStat ? singleCurrStat.netPnL : 0,
        currency: accountCtx.isSingleCurrency ? accountCtx.primaryCurrency : undefined,
        isMultiCurrency: accountCtx.isMultiCurrency,
        byCurrency: accountCtx.isMultiCurrency ? byCurrency : undefined,
        profitFactor,
        edge: {
          verdict: edge.verdict,
          reasonCode: edge.reasonCode,
          explanation: edge.explanation,
          sampleSize: edge.sampleSize,
          bayesianWinRate: edge.bayesianWinRate,
          bootstrapExpectancy: edge.bootstrapExpectancy,
        },
        createdAt: s.createdAt.toISOString(),
      };
    });

    return reply.send({
      success: true,
      data,
      isMultiCurrency: accountCtx.isMultiCurrency,
      currencies: accountCtx.currencies,
    });
  });

  // 1-Click Starter Playbook Seeder (idempotent, tailored to India F&O or Global SMC/Forex/Prop)
  app.post('/seed-starters', async (req: any, reply) => {
    const rawPack = String(req.body?.pack || 'AUTO').toUpperCase();
    const pack =
      rawPack === 'GLOBAL_SMC' || rawPack === 'INDIA_FNO' || rawPack === 'AUTO'
        ? (rawPack as 'GLOBAL_SMC' | 'INDIA_FNO' | 'AUTO')
        : 'AUTO';

    const result = await StarterPlaybooksService.seedForUser(req.user!.id, pack);
    return reply.status(result.createdCount > 0 ? 201 : 200).send({
      success: true,
      data: result,
      message:
        result.createdCount > 0
          ? `Added ${result.createdCount} starter strategy playbooks (${result.pack === 'INDIA_FNO' ? 'India F&O' : 'Global SMC / Forex'}).`
          : 'Starter playbooks are already in your library.',
    });
  });

  // Create strategy
  app.post('/', async (req, reply) => {
    const parseResult = createStrategySchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Invalid strategy details', details: parseResult.error.format() },
      });
    }

    const existing = await Strategy.findOne({ userId: req.user!.id, name: parseResult.data.name });
    if (existing) {
      return reply.status(409).send({
        success: false,
        error: { code: 'DUPLICATE_STRATEGY', message: 'Strategy with this name already exists' },
      });
    }

    const strategy = await Strategy.create({
      ...parseResult.data,
      userId: req.user!.id,
    });

    return reply.status(201).send({ success: true, data: strategy });
  });

  // Get strategy detail with linked trades and edge validation
  app.get('/:id', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    const strategy = await Strategy.findOne({ _id: req.params.id, userId: req.user!.id });
    if (!strategy) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Strategy not found' },
      });
    }

    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(req.user!.id, scope);

    const trades = await Trade.find({
      strategyId: strategy._id,
      userId: req.user!.id,
      accountId: { $in: accountIds },
    })
      .sort({ tradeDate: -1 })
      .limit(100);

    const edge = validateStrategyEdge(
      trades.map((t) => ({
        id: t._id.toString(),
        tradeDate: t.tradeDate,
        status: t.status,
        netPnL: t.calculated?.netPnL,
        realizedRMultiple: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
        plannedRiskAmount: t.risk?.riskBudgetAmount ?? t.risk?.estimatedRiskAmount,
      })),
      { seed: strategy._id.toString(), bootstrapIterations: 3000 }
    );

    return reply.send({
      success: true,
      data: {
        strategy,
        trades,
        edge,
      },
    });
  });



  // Strategy Variant Analytics endpoint
  app.get('/:id/analytics', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    const strategy = await Strategy.findOne({ _id: req.params.id, userId: req.user!.id });
    if (!strategy) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Strategy not found' },
      });
    }

    const {
      startDate,
      endDate,
      accountId,
      symbol,
      session,
      entryModel,
      direction,
      momentum,
    } = req.query || {};

    if (startDate || endDate) {
      const dateRangeResult = dateRangeSchema.safeParse({ startDate, endDate });
      if (!dateRangeResult.success) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: dateRangeResult.error.issues.map((i) => i.message).join(', ') || 'Invalid date range',
            details: dateRangeResult.error.format(),
          },
        });
      }
    }

    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(req.user!.id, scope);

    const filter: any = {
      userId: req.user!.id,
      strategyId: strategy._id,
      accountId: { $in: accountIds },
    };
    if (symbol) filter.symbol = new RegExp(symbol.trim(), 'i');
    if (session) filter.session = session;
    if (direction) filter.direction = direction;
    if (entryModel) filter['setup.entryModel'] = entryModel;

    const dateClause = buildDateRangeClause({ startDate, endDate });
    if (dateClause.tradeDate) {
      filter.tradeDate = dateClause.tradeDate;
    }

    let trades = await Trade.find(filter).lean();

    if (momentum) {
      trades = trades.filter((t: any) => deriveMomentumRelation(t.direction, t.setup?.htfBias) === momentum);
    }

    const analytics = calculateVariantAnalytics({
      strategy: {
        id: strategy._id.toString(),
        name: strategy.name,
        minRiskReward: strategy.minRiskReward,
        variants: strategy.variants || [],
      },
      trades: trades.map((t: any) => ({
        id: t._id.toString(),
        tradeDate: t.tradeDate,
        entryTime: t.entryTime,
        status: t.status,
        direction: t.direction,
        symbol: t.symbol,
        calculated: t.calculated,
        risk: t.risk,
        setup: t.setup,
        psychology: t.psychology,
        simpleExecution: t.simpleExecution,
      })),
    });

    return reply.send({
      success: true,
      data: analytics,
    });
  });

  // Update strategy
  app.put('/:id', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    const parseResult = updateStrategySchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Invalid update', details: parseResult.error.format() },
      });
    }

    const existingStrategy = await Strategy.findOne({ _id: req.params.id, userId: req.user!.id });
    if (!existingStrategy) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Strategy not found' },
      });
    }

    // Protection: variants referenced by trades can only be archived, never deleted
    if (parseResult.data.variants) {
      const incomingKeys = new Set(parseResult.data.variants.map((v) => v.key));
      const removedVariants = (existingStrategy.variants || []).filter((v) => !incomingKeys.has(v.key));

      for (const removed of removedVariants) {
        const inUseCount = await Trade.countDocuments({
          userId: req.user!.id,
          strategyId: existingStrategy._id,
          'setup.variantKey': removed.key,
        });

        if (inUseCount > 0) {
          return reply.status(409).send({
            success: false,
            error: {
              code: 'VARIANT_IN_USE',
              message: `Variant "${removed.key}" cannot be deleted because it is referenced by ${inUseCount} trade(s). You can archive it by setting isActive: false.`,
              inUseKeys: [removed.key],
            },
          });
        }
      }
    }

    const updated = await Strategy.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!.id },
      { $set: parseResult.data },
      { new: true }
    );

    return reply.send({ success: true, data: updated });
  });

  // Delete strategy
  app.delete('/:id', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    await Strategy.deleteOne({ _id: req.params.id, userId: req.user!.id });
    return reply.send({ success: true, message: 'Strategy deleted successfully' });
  });

  // POST /api/v1/strategies/:id/ai-audit - AI Strategy Playbook & Edge Audit
  app.post('/:id/ai-audit', { preHandler: [validateObjectIdParam('id')] }, async (req: any, reply) => {
    try {
      const audit = await AiStrategyAuditorService.auditStrategy(req.user!.id, req.params.id);
      return reply.send({ success: true, data: audit });
    } catch (err: any) {
      const statusCode = err.message.includes('not found') ? 404 : 500;
      return reply.status(statusCode).send({
        success: false,
        error: { code: 'AI_STRATEGY_AUDIT_FAILED', message: err.message || 'Failed to generate AI strategy audit' },
      });
    }
  });
};

