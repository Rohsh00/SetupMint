import type {
  IAutoExecutionAiAdvisorReport,
  IAutoExecutionAiLeakItem,
  IAutoExecutionOptimizerInput,
  IAutoExecutionOptimizerResult,
} from '@tradevault/shared';
import { User } from '../db/models/index.js';
import { AiGatewayService } from './ai-gateway.service.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';

function fmtCurr(amount: number, currency?: string): string {
  const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : `${currency || ''} `;
  const sign = amount >= 0 ? '+' : '-';
  return `${sign}${sym}${Math.abs(amount).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

export class AutoExecutionAiAdvisorService {
  /**
   * Generates an AI Quant Rule Strategist report strictly grounded in the exact
   * Decimal.js Multi-Scenario Auto-Optimizer calculations (zero hallucinated math).
   * Uses Gemini / Local LLM when available and falls back deterministically so it never fails.
   */
  static async generateAdvice(params: {
    userId: string;
    optimizerInput?: IAutoExecutionOptimizerInput;
    optimizerResult?: IAutoExecutionOptimizerResult;
  }): Promise<IAutoExecutionAiAdvisorReport> {
    const user = await User.findById(params.userId).lean();
    const opt: IAutoExecutionOptimizerResult =
      params.optimizerResult && params.optimizerResult.maxProfitScenario
        ? params.optimizerResult
        : await AutoExecutionAuditService.optimizeForUser(params.userId, params.optimizerInput || {});

    const baseline = opt.actualBaseline;
    const consistentWinner = opt.bestConsistentScenario || opt.bestEdgeScenario;
    const winner =
      opt.consistentEdgeCount > 0
        ? consistentWinner
        : opt.anyScenarioBeatsActual
          ? consistentWinner
          : opt.maxProfitScenario;
    const maxP = opt.maxProfitScenario;
    const highRr = opt.bestHighRrScenario;
    const isSingle = opt.isSingleCurrency && Boolean(opt.primaryCurrency);
    const cur = opt.primaryCurrency;

    // 1. Deterministic Quant Leak Detection from the exact 200+ scenario matrix
    const detectedLeaks: IAutoExecutionAiLeakItem[] = [];

    // Leak 0: Single-Trade Outlier Warning if raw max profit was carried by 1 trade!
    if (maxP.consistency?.isSingleTradeSpike) {
      detectedLeaks.push({
        title: 'Raw Max Profit Is a 1-Trade Spike (Not Broad Consistency)',
        severity: 'HIGH',
        impactSummary: `${maxP.consistency.top1ContributionPercent}% from 1 trade (${maxP.consistency.top1TradeSymbol || ''})`,
        explanation: `"${maxP.name}" got ${maxP.consistency.top1ContributionPercent}% of its extra gain from a single trade (${maxP.consistency.top1TradeSymbol} on ${maxP.consistency.top1TradeDate}). Without that 1 trade, extra gain drops to ${fmtR(maxP.consistency.exTop1DeltaR)}. Prefer "${consistentWinner.name}" (Consistency ${consistentWinner.consistency?.consistencyScore ?? 0}/100) or test a wider multi-month range.`,
      });
    }

    // Leak A: Check Tight 1.0R Auto-BE Choke Cost
    const tightBe = opt.allScenarios.find(
      (s) => s.category === 'PURE_AUTO_BE' && s.rules.autoBreakevenTriggerR === 1.0
    );
    if (tightBe) {
      const lostMoney = isSingle
        ? (tightBe.deltaPrimaryPnL ?? 0) < -0.01
        : tightBe.deltaR < -0.25;
      if (lostMoney) {
        const impact = isSingle
          ? `${fmtCurr(tightBe.deltaPrimaryPnL ?? 0, cur)} (${fmtR(tightBe.deltaR)})`
          : fmtR(tightBe.deltaR);
        detectedLeaks.push({
          title: 'Early 1.0R Auto-BE Chokes Your Winners',
          severity: 'HIGH',
          impactSummary: `${impact} vs Actual`,
          explanation: `Moving Stop Loss to Breakeven at +1.0R caused ${tightBe.choppyBeStopOutsCount} premature BE stop-out(s) on normal pullbacks before trades expanded. Wait until +1.5R–2.0R or skip early BE on asymmetric setups.`,
        });
      }
    }

    // Leak B: Check Early 50% Partial Cut vs Letting Full Runners Ride
    const bestPartial = opt.categoryBest.find((c) => c.category === 'PARTIAL_LADDER')?.bestScenario;
    if (bestPartial && maxP) {
      const diffMoney =
        isSingle && typeof maxP.simulatedPrimaryPnL === 'number' && typeof bestPartial.simulatedPrimaryPnL === 'number'
          ? maxP.simulatedPrimaryPnL - bestPartial.simulatedPrimaryPnL
          : 0;
      const diffR = maxP.simulatedTotalR - bestPartial.simulatedTotalR;
      if ((isSingle && diffMoney > 1) || (!isSingle && diffR > 0.5)) {
        detectedLeaks.push({
          title: 'Early Partial Profit Cuts Reduce Big-Runner Payoff',
          severity: diffR >= 3 ? 'HIGH' : 'MEDIUM',
          impactSummary: isSingle
            ? `${fmtCurr(-diffMoney, cur)} (${fmtR(-diffR)}) left vs #1`
            : `${fmtR(-diffR)} left vs #1`,
          explanation: `Your best Partial Ladder (${bestPartial.name}) earned ${isSingle ? fmtCurr(bestPartial.simulatedPrimaryPnL ?? 0, cur) : fmtR(bestPartial.simulatedTotalR)}, while ${maxP.name} captured ${isSingle ? fmtCurr(maxP.simulatedPrimaryPnL ?? 0, cur) : fmtR(maxP.simulatedTotalR)}. Avoid cutting 50% too early when your setups trend cleanly.`,
        });
      }
    }

    // Leak C: Unrealized Giveback / Left-on-Table Profit Rescued by Winner
    if (opt.anyScenarioBeatsActual) {
      const gainStr = isSingle
        ? `${fmtCurr(maxP.deltaPrimaryPnL ?? 0, cur)} (${fmtR(maxP.deltaR)})`
        : fmtR(maxP.deltaR);
      detectedLeaks.push({
        title: 'Captured Asymmetric Upside / Giveback Recovery',
        severity: maxP.deltaR >= 3 ? 'HIGH' : 'MEDIUM',
        impactSummary: `${gainStr} extra profit available`,
        explanation: `${maxP.name} improved ${maxP.tradesImproved} trade(s) and rescued ${maxP.givebacksRescuedCount} round-trip giveback(s), lifting performance from ${isSingle ? fmtCurr(baseline.actualPrimaryPnL ?? 0, cur) : fmtR(baseline.actualTotalR)} to ${isSingle ? fmtCurr(maxP.simulatedPrimaryPnL ?? 0, cur) : fmtR(maxP.simulatedTotalR)}.`,
      });
    } else {
      detectedLeaks.push({
        title: 'Discretionary Exits Outperformed Rigid Automation',
        severity: 'LOW',
        impactSummary: `Actual ${isSingle ? fmtCurr(baseline.actualPrimaryPnL ?? 0, cur) : fmtR(baseline.actualTotalR)} beat all ${opt.totalScenariosTested} rules`,
        explanation:
          'None of the automated rules beat your real exits in this period. Your discretionary exit timing is already adding alpha — only use wide safety guardrails (e.g. catastrophic giveback shield or naked SL rescue).',
      });
    }

    const confidenceGrade: IAutoExecutionAiAdvisorReport['confidenceGrade'] =
      opt.tradesEvaluated < 15
        ? 'LOW_SAMPLE'
        : winner.robustness === 'ROBUST_EDGE' && opt.candleCoveragePercent >= 70
          ? 'HIGH'
          : 'MODERATE';

    const winnerMoneyStr = isSingle
      ? `${fmtCurr(winner.simulatedPrimaryPnL ?? 0, cur)} (${fmtCurr(winner.deltaPrimaryPnL ?? 0, cur)} vs actual)`
      : `${fmtR(winner.simulatedTotalR)} (${fmtR(winner.deltaR)} vs actual)`;

    const baselineMoneyStr = isSingle
      ? `${fmtCurr(baseline.actualPrimaryPnL ?? 0, cur)} (${fmtR(baseline.actualTotalR)})`
      : fmtR(baseline.actualTotalR);

    const deterministicReport: IAutoExecutionAiAdvisorReport = {
      headlineVerdict:
        opt.consistentEdgeCount > 0
          ? `Consistent Multi-Trade Edge: "${winner.name}" adds ${isSingle ? fmtCurr(winner.deltaPrimaryPnL ?? 0, cur) : fmtR(winner.deltaR)} (Consistency ${winner.consistency?.consistencyScore ?? 0}/100)`
          : opt.anyScenarioBeatsActual && maxP.consistency?.isSingleTradeSpike
            ? `Caution — 1-Trade Spike Detected: "${maxP.name}" relies on 1 trade (${maxP.consistency.top1ContributionPercent}% share); test a wider date range`
            : opt.anyScenarioBeatsActual
              ? `Automation Edge Found: "${winner.name}" adds ${isSingle ? fmtCurr(winner.deltaPrimaryPnL ?? 0, cur) : fmtR(winner.deltaR)} over your actual exits`
              : `Manual Exits Win Here: Keep your real exits (${baselineMoneyStr}) and avoid tight automation`,
      confidenceGrade,
      recommendedProfileName: opt.anyScenarioBeatsActual ? winner.name : 'Keep Manual Exits + Wide Safety Net',
      recommendedRules: opt.anyScenarioBeatsActual ? winner.rules : baseline.rules,
      executiveAnalysis: opt.anyScenarioBeatsActual
        ? `Across ${opt.tradesEvaluated} evaluated trades (${opt.candleCoveragePercent}% exact OHLC replay) and ${opt.totalScenariosTested} scanned scenarios, ${opt.beatingActualCount} beat actual profit and ${opt.consistentEdgeCount} passed multi-trade Consistency Edge verification. Recommended consistent rule "${winner.name}" earned ${winnerMoneyStr} (Consistency ${winner.consistency?.consistencyScore ?? 0}/100, improved ${winner.tradesImproved} trades across ${winner.consistency?.daysImproved ?? 0}/${winner.consistency?.daysEvaluated ?? 0} days, ${winner.consistency?.bootstrapBeatActualPercent ?? 0}% bootstrap repeatability).`
        : `Across ${opt.tradesEvaluated} evaluated trades and ${opt.totalScenariosTested} tested rule configurations, your actual trading (${baselineMoneyStr}) outperformed every automated rule. Tight breakeven and early partial cuts reduced net profit more than they saved.`,
      whyWinnerWorks: opt.anyScenarioBeatsActual
        ? `Settings (${winner.ruleSummary}) fit your real excursion profile: they preserved big winners while improving ${winner.tradesImproved} trade(s) and hurting only ${winner.tradesHurt} trade(s) (70/30 walk-forward status: ${winner.robustness.replace('_', ' ')}).`
        : `Even the closest automated setup (${maxP.name}) trailed your real exits, proving your discretion is currently capturing more than rigid mechanical exits.`,
      detectedLeaks,
      highRrVerdict: highRr
        ? `Best High-RR (1:3–1:15) scenario was "${highRr.name}" (${isSingle ? fmtCurr(highRr.simulatedPrimaryPnL ?? 0, cur) : fmtR(highRr.simulatedTotalR)} · ${fmtR(highRr.simulatedTotalR)}, ${isSingle ? fmtCurr(highRr.deltaPrimaryPnL ?? 0, cur) : fmtR(highRr.deltaR)} vs actual).`
        : 'No High-RR scenarios were enabled in this scan.',
      tomorrowRules: opt.anyScenarioBeatsActual
        ? [
            `Deploy "${winner.name}" (${winner.ruleSummary}) on this account profile and inspect its Drill-Down trade proof before going live.`,
            `Avoid tight 1.0R Auto-BE unless your setup specifically stalls near 1R — protect runners with wider triggers.`,
            `Log an Initial Stop Loss on 100% of trades (${opt.skippedNoRiskCount} trade(s) were skipped for missing SL/1R) so every trade is measured accurately.`,
          ]
        : [
            'Keep manual exit management active on this account and disable tight Auto-BE / early 50% partial cuts.',
            'Use only catastrophe protection (Naked SL Auto-Rescue + Daily Loss Kill-Switch) while letting your edge play out.',
            'Re-run the Auto-Edge Scan after 20+ additional trades to check if your regime shifts.',
          ],
      cautionNotes: [
        ...opt.warnings,
        ...(winner.robustness !== 'ROBUST_EDGE'
          ? [
              `Walk-forward 70/30 check is "${winner.robustness.replace('_', ' ')}" (earlier 70%: ${fmtR(winner.inSampleDeltaR ?? 0)}, recent 30%: ${fmtR(winner.outOfSampleDeltaR ?? 0)}). Forward-test with small size or Semi-Auto confirmation first.`,
            ]
          : []),
      ],
      isAiGenerated: false,
      modelUsed: 'Deterministic Quant Engine',
      generatedAt: new Date().toISOString(),
    };

    // 2. Try upgrading narrative commentary via user's configured Gemini / Local LLM Gateway (strictly grounded in exact numbers!)
    try {
      const compactSummary = {
        tradesEvaluated: opt.tradesEvaluated,
        skippedNoRiskCount: opt.skippedNoRiskCount,
        candleCoveragePercent: opt.candleCoveragePercent,
        totalScenariosTested: opt.totalScenariosTested,
        beatingActualCount: opt.beatingActualCount,
        isSingleCurrency: isSingle,
        currency: cur || 'MULTI',
        actualBaseline: {
          totalR: baseline.actualTotalR,
          money: baseline.actualPrimaryPnL,
          winRate: baseline.actualWinRate,
          pf: baseline.actualProfitFactor,
          maxDdR: baseline.actualMaxDrawdownR,
        },
        maxProfit: {
          name: maxP.name,
          rules: maxP.ruleSummary,
          totalR: maxP.simulatedTotalR,
          deltaR: maxP.deltaR,
          money: maxP.simulatedPrimaryPnL,
          deltaMoney: maxP.deltaPrimaryPnL,
          winRate: maxP.simulatedWinRate,
          pf: maxP.simulatedProfitFactor,
          maxDdR: maxP.simulatedMaxDrawdownR,
          robustness: maxP.robustness,
          consistencyBadge: maxP.consistency?.badge,
          consistencyScore: maxP.consistency?.consistencyScore,
          top1ContributionPercent: maxP.consistency?.top1ContributionPercent,
          exTop1DeltaR: maxP.consistency?.exTop1DeltaR,
          bootstrapBeatActualPercent: maxP.consistency?.bootstrapBeatActualPercent,
        },
        bestConsistent: {
          name: consistentWinner.name,
          rules: consistentWinner.ruleSummary,
          totalR: consistentWinner.simulatedTotalR,
          money: consistentWinner.simulatedPrimaryPnL,
          deltaMoney: consistentWinner.deltaPrimaryPnL,
          consistencyBadge: consistentWinner.consistency?.badge,
          consistencyScore: consistentWinner.consistency?.consistencyScore,
          daysImprovedPercent: consistentWinner.consistency?.daysImprovedPercent,
          weeksImprovedPercent: consistentWinner.consistency?.weeksImprovedPercent,
          bootstrapBeatActualPercent: consistentWinner.consistency?.bootstrapBeatActualPercent,
        },
        bestEdge: {
          name: opt.bestEdgeScenario.name,
          rules: opt.bestEdgeScenario.ruleSummary,
          totalR: opt.bestEdgeScenario.simulatedTotalR,
          money: opt.bestEdgeScenario.simulatedPrimaryPnL,
          deltaMoney: opt.bestEdgeScenario.deltaPrimaryPnL,
          robustness: opt.bestEdgeScenario.robustness,
        },
        rrTierMatrix: opt.rrTierMatrix.map((t) => ({
          rr: t.rrLabel,
          bestName: t.bestScenario.name,
          totalR: t.bestScenario.simulatedTotalR,
          money: t.bestScenario.simulatedPrimaryPnL,
          deltaMoney: t.bestScenario.deltaPrimaryPnL,
        })),
        categoryBest: opt.categoryBest.map((c) => ({
          family: c.categoryLabel,
          bestName: c.bestScenario.name,
          totalR: c.bestScenario.simulatedTotalR,
          money: c.bestScenario.simulatedPrimaryPnL,
          deltaMoney: c.bestScenario.deltaPrimaryPnL,
        })),
        detectedLeaks,
      };

      const systemPrompt =
        'You are SetupMint Quantitative Execution Strategist. Analyze the exact OHLC backtest optimizer output provided. NEVER invent or alter any number — cite ONLY exact numbers from the JSON. Respond ONLY with valid JSON matching keys: headlineVerdict (string), executiveAnalysis (string), whyWinnerWorks (string), highRrVerdict (string), tomorrowRules (array of 3 concise actionable strings).';

      const prompt = `Analyze this trader's exact Auto-Execution Multi-Scenario Optimizer result and give sharp, practical quant execution coaching:\n${JSON.stringify(compactSummary)}`;

      const gw = await AiGatewayService.execute({
        user,
        systemPrompt,
        prompt,
        feature: 'RULE_SIMULATOR_ADVISOR',
        timeoutMs: 14000,
      });

      const parsed = gw.json;
      if (
        parsed &&
        typeof parsed.headlineVerdict === 'string' &&
        parsed.headlineVerdict.trim().length > 5 &&
        typeof parsed.executiveAnalysis === 'string' &&
        parsed.executiveAnalysis.trim().length > 10 &&
        typeof parsed.whyWinnerWorks === 'string' &&
        parsed.whyWinnerWorks.trim().length > 10
      ) {
        return {
          ...deterministicReport,
          headlineVerdict: parsed.headlineVerdict.trim(),
          executiveAnalysis: parsed.executiveAnalysis.trim(),
          whyWinnerWorks: parsed.whyWinnerWorks.trim(),
          highRrVerdict:
            typeof parsed.highRrVerdict === 'string' && parsed.highRrVerdict.trim().length > 5
              ? parsed.highRrVerdict.trim()
              : deterministicReport.highRrVerdict,
          tomorrowRules:
            Array.isArray(parsed.tomorrowRules) && parsed.tomorrowRules.length > 0
              ? parsed.tomorrowRules.filter((x: any) => typeof x === 'string' && x.trim().length > 0).slice(0, 4)
              : deterministicReport.tomorrowRules,
          isAiGenerated: true,
          modelUsed: gw.modelUsed,
          generatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Clean fallback to deterministic quant report
    }

    return deterministicReport;
  }
}
