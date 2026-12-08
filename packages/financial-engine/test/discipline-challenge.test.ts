import { describe, it, expect } from 'vitest';
import {
  DisciplineChallengeTradeInput,
  evaluateDisciplineChallenge,
} from '../src/discipline-challenge.js';

function makeCleanTrade(
  overrides: Partial<DisciplineChallengeTradeInput> = {}
): DisciplineChallengeTradeInput {
  return {
    id: overrides.id || 't-1',
    symbol: 'XAUUSD',
    direction: 'LONG',
    tradeDate: '2026-12-01T09:00:00.000Z',
    entryTime: '2026-12-01T09:00:00.000Z',
    exitTime: '2026-12-01T09:45:00.000Z',
    status: 'CLOSED',
    outcome: 'WIN',
    netPnL: 250,
    currency: 'USD',
    realizedRMultiple: 2.5,
    quantity: 1,
    entryPrice: 2650,
    exitPrice: 2675,
    plannedEntryPrice: 2650,
    initialStopLoss: 2640,
    plannedTarget: 2675,
    plannedRiskAmount: 100,
    riskPercent: 1.0,
    suggestedQuantity: 1,
    emotionBefore: 'CALM',
    emotionAfter: 'DISCIPLINED',
    lessonsLearned: 'Waited for sweep and followed full plan.',
    isReviewed: true,
    reviewedAt: '2026-12-01T10:00:00.000Z',
    mistakes: [],
    ...overrides,
  };
}

describe('20-Trade Discipline Challenge Evaluator', () => {
  it('scores a fully disciplined trade as CLEAN (7/7 = 100%)', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [makeCleanTrade()],
    });

    expect(res.slots).toHaveLength(1);
    const slot = res.slots[0];
    expect(slot.processStatus).toBe('CLEAN');
    expect(slot.passedRulesCount).toBe(7);
    expect(slot.failedRulesCount).toBe(0);
    expect(slot.pendingRulesCount).toBe(0);
    expect(slot.scorePercent).toBe(100);
    expect(res.metrics.cleanTradesCount).toBe(1);
    expect(res.metrics.currentCleanStreak).toBe(1);
    expect(res.metrics.processVsOutcomeMatrix.disciplinedWin).toBe(1);
  });

  it('recognizes a disciplined loss as CLEAN process and GOOD LOSS in matrix', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [
        makeCleanTrade({
          id: 't-loss',
          outcome: 'LOSS',
          netPnL: -100,
          realizedRMultiple: -1.0,
          exitPrice: 2640,
        }),
      ],
    });

    expect(res.slots[0].processStatus).toBe('CLEAN');
    expect(res.metrics.processVsOutcomeMatrix.disciplinedLoss).toBe(1);
    expect(res.metrics.processVsOutcomeMatrix.indisciplinedLoss).toBe(0);
  });

  it('detects Rule #3 failure when risk or size increases after a losing trade', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [
        makeCleanTrade({
          id: 't-1',
          entryTime: '2026-12-01T09:00:00.000Z',
          exitTime: '2026-12-01T09:30:00.000Z',
          outcome: 'LOSS',
          netPnL: -100,
          plannedRiskAmount: 100,
          quantity: 1,
        }),
        makeCleanTrade({
          id: 't-2',
          entryTime: '2026-12-01T10:30:00.000Z',
          exitTime: '2026-12-01T11:00:00.000Z',
          outcome: 'LOSS',
          netPnL: -200,
          plannedRiskAmount: 200,
          quantity: 2,
          suggestedQuantity: 2,
        }),
      ],
    });

    const t2Rule = res.slots[1].ruleResults.find(
      (r) => r.key === 'NO_POST_LOSS_RISK_INCREASE'
    );
    expect(t2Rule?.status).toBe('FAIL');
    expect(t2Rule?.reason).toContain('2.00x');
    expect(res.slots[1].processStatus).toBe('PARTIAL');
    expect(res.metrics.currentCleanStreak).toBe(0);
    expect(res.metrics.bestCleanStreak).toBe(1);
  });

  it('detects Rule #4 failure on chasing missed setups (FOMO tag, emotion, or entry chase > 0.35R)', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [
        makeCleanTrade({
          id: 't-chase',
          plannedEntryPrice: 2650,
          initialStopLoss: 2640, // 10pt risk
          entryPrice: 2655, // chased 5pts = 0.50R beyond planned entry!
          outcome: 'WIN',
          netPnL: 150,
        }),
      ],
    });

    const rule4 = res.slots[0].ruleResults.find(
      (r) => r.key === 'NO_CHASING_MISSED_SETUPS'
    );
    expect(rule4?.status).toBe('FAIL');
    expect(rule4?.reason).toContain('0.50R');
    expect(res.metrics.processVsOutcomeMatrix.indisciplinedWin).toBe(1);
  });

  it('detects Rule #5 failure on emotional overtrading after profits and exceeding daily cap', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      config: { maxDailyTrades: 3, postProfitCooldownMinutes: 15, maxDailyWinsBeforePause: 3 },
      trades: [
        makeCleanTrade({
          id: 'w-1',
          entryTime: '2026-12-01T09:00:00.000Z',
          exitTime: '2026-12-01T09:30:00.000Z',
          outcome: 'WIN',
          netPnL: 200,
        }),
        makeCleanTrade({
          id: 'w-2',
          entryTime: '2026-12-01T09:35:00.000Z', // 5 mins after win
          exitTime: '2026-12-01T09:50:00.000Z',
          outcome: 'LOSS',
          netPnL: -100,
          emotionBefore: 'EUPHORIC',
        }),
      ],
    });

    const rule5 = res.slots[1].ruleResults.find(
      (r) => r.key === 'NO_POST_PROFIT_OVERTRADING'
    );
    expect(rule5?.status).toBe('FAIL');
    expect(rule5?.reason).toContain('EUPHORIC');
  });

  it('marks unreviewed closed trades with 0 rule failures as PENDING_REVIEW', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [
        makeCleanTrade({
          id: 't-unreviewed',
          isReviewed: false,
          reviewedAt: null,
          emotionBefore: undefined,
          emotionAfter: undefined,
        }),
      ],
    });

    expect(res.slots[0].processStatus).toBe('PENDING_REVIEW');
    expect(res.slots[0].failedRulesCount).toBe(0);
    expect(res.slots[0].pendingRulesCount).toBe(2);
    expect(res.metrics.pendingReviewCount).toBe(1);
  });

  it('applies manual self-audit overrides cleanly and groups currencies without cross-currency summing', () => {
    const res = evaluateDisciplineChallenge({
      targetTrades: 20,
      trades: [
        makeCleanTrade({ id: 'inr-1', currency: 'INR', netPnL: 5000 }),
        makeCleanTrade({ id: 'usd-1', currency: 'USD', netPnL: 300 }),
        makeCleanTrade({
          id: 'usd-2',
          currency: 'USD',
          entryTime: '2026-12-02T09:00:00.000Z',
          exitTime: '2026-12-02T10:00:00.000Z',
          outcome: 'LOSS',
          netPnL: -120,
          mistakes: ['FOMO'],
        }),
      ],
      manualOverrides: [
        {
          tradeId: 'inr-1',
          ruleKey: 'NO_CHASING_MISSED_SETUPS',
          status: 'FAIL',
          note: 'Honestly chased the candle close',
          updatedAt: '2026-12-01T12:00:00.000Z',
        },
      ],
    });

    const inrRule4 = res.slots[0].ruleResults.find((r) => r.key === 'NO_CHASING_MISSED_SETUPS');
    expect(inrRule4?.status).toBe('FAIL');
    expect(inrRule4?.overridden).toBe(true);
    expect(inrRule4?.reason).toContain('Honestly chased');

    // Strictly per-currency comparison — INR and USD must remain separate
    expect(res.metrics.byCurrencyComparison).toHaveLength(2);
    const inrBucket = res.metrics.byCurrencyComparison.find((b) => b.currency === 'INR');
    const usdBucket = res.metrics.byCurrencyComparison.find((b) => b.currency === 'USD');

    expect(inrBucket?.brokenTrades.count).toBe(1);
    expect(inrBucket?.brokenTrades.netPnL).toBe(5000);
    expect(usdBucket?.cleanTrades.count).toBe(1);
    expect(usdBucket?.cleanTrades.netPnL).toBe(300);
    expect(usdBucket?.brokenTrades.count).toBe(1);
    expect(usdBucket?.brokenTrades.netPnL).toBe(-120);
    expect(usdBucket?.disciplineEdgePnL).toBe(420);
  });
});
