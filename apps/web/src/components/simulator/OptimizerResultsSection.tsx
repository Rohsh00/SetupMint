import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import EmojiEventsRounded from '@mui/icons-material/EmojiEventsRounded';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import AutoGraphRounded from '@mui/icons-material/AutoGraphRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CompareArrowsRounded from '@mui/icons-material/CompareArrowsRounded';
import PushPinRounded from '@mui/icons-material/PushPinRounded';
import SwapVertRounded from '@mui/icons-material/SwapVertRounded';
import ScheduleRounded from '@mui/icons-material/ScheduleRounded';
import type {
  ConsistencyBadge,
  IAutoExecutionOptimizerCandidate,
  IAutoExecutionOptimizerResult,
  IAutoExecutionSimulationInput,
  MarketRegimeType,
  WalkForwardRobustness,
} from '@tradevault/shared';
import { BestByPeriodCard, FreshnessChip } from './PeriodRegimePanel.js';

interface Props {
  result: IAutoExecutionOptimizerResult;
  onDrillDownScenario: (cand: IAutoExecutionOptimizerCandidate, symbolOverride?: string) => void;
  onSelectSymbolFilter?: (symbol: string) => void;
  onSelectDirectionFilter?: (direction: 'ALL' | 'LONG' | 'SHORT') => void;
  onSelectSessionFilter?: (session: string) => void;
  onSelectRegimeFilter?: (regime: 'ALL' | MarketRegimeType) => void;
  onInspectScenario: (rules: IAutoExecutionSimulationInput, name: string) => void;
  onApplyScenario: (rules: IAutoExecutionSimulationInput, name: string, symbolOverride?: string) => void;
  onStartShadowTest?: (cand: IAutoExecutionOptimizerCandidate) => void;
  isScenarioShadowing?: (cand: IAutoExecutionOptimizerCandidate) => boolean;
  pinnedIds?: string[];
  onTogglePin?: (cand: IAutoExecutionOptimizerCandidate) => void;
  onOpenComparator?: () => void;
  applyingName?: string | null;
}

function Hint({ tip }: { tip: string }) {
  return (
    <Tooltip title={tip} arrow placement="top">
      <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer', flexShrink: 0 }} />
    </Tooltip>
  );
}

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

function fmtCurrencyList(cand: IAutoExecutionOptimizerCandidate): string {
  if (!cand.byCurrency || cand.byCurrency.length === 0) return '—';
  return cand.byCurrency
    .map((b) => {
      const sym = b.currency === 'INR' ? '₹' : b.currency === 'USD' ? '$' : `${b.currency} `;
      const sign = b.simulatedNetPnL >= 0 ? '+' : '-';
      return `${sign}${sym}${Math.abs(b.simulatedNetPnL).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    })
    .join(' · ');
}

function fmtDeltaCurrencyList(cand: IAutoExecutionOptimizerCandidate): string {
  if (!cand.byCurrency || cand.byCurrency.length === 0) return '';
  return cand.byCurrency
    .map((b) => {
      const sym = b.currency === 'INR' ? '₹' : b.currency === 'USD' ? '$' : `${b.currency} `;
      const sign = b.deltaPnL >= 0 ? '+' : '-';
      return `${sign}${sym}${Math.abs(b.deltaPnL).toLocaleString(undefined, { maximumFractionDigits: 0 })} vs actual`;
    })
    .join(' · ');
}

function ConsistencyChip({ cand }: { cand: IAutoExecutionOptimizerCandidate }) {
  const c = cand.consistency;
  if (!c) return null;
  const map: Record<
    ConsistencyBadge,
    { label: string; color: 'success' | 'info' | 'warning' | 'default' }
  > = {
    CONSISTENT_EDGE: { label: `Consistent (${c.consistencyScore})`, color: 'success' },
    MODERATE: { label: `Moderate (${c.consistencyScore})`, color: 'info' },
    SINGLE_TRADE_SPIKE: { label: '1-Trade Spike', color: 'warning' },
    LOW_SAMPLE: { label: 'Low Sample', color: 'default' },
  };
  const cfg = map[c.badge] || map.MODERATE;
  const tip = `${c.summaryReason} | Days improved: ${c.daysImproved}/${c.daysEvaluated} (${c.daysImprovedPercent}%) · Weeks improved: ${c.weeksImproved}/${c.weeksEvaluated} (${c.weeksImprovedPercent}%) · Top-1 trade share: ${c.top1ContributionPercent}% · Bootstrap confidence: ${c.bootstrapBeatActualPercent}% · Equity smoothness: ${c.equitySmoothnessPercent}%`;
  return (
    <Tooltip title={tip} arrow>
      <Chip
        size="small"
        color={cfg.color}
        variant={c.badge === 'CONSISTENT_EDGE' || c.badge === 'SINGLE_TRADE_SPIKE' ? 'filled' : 'outlined'}
        label={cfg.label}
        sx={{ height: 20, fontSize: '0.64rem', fontWeight: 800, cursor: 'pointer' }}
      />
    </Tooltip>
  );
}

function RobustnessChip({ cand }: { cand: IAutoExecutionOptimizerCandidate }) {
  const cfg: Record<
    WalkForwardRobustness,
    { label: string; color: 'success' | 'info' | 'warning' | 'default'; tip: string }
  > = {
    ROBUST_EDGE: {
      label: 'Robust Edge',
      color: 'success',
      tip: `Passed chronological 70/30 walk-forward check: improved BOTH earlier 70% (${fmtR(cand.inSampleDeltaR ?? 0)}) AND recent 30% (${fmtR(cand.outOfSampleDeltaR ?? 0)}).`,
    },
    MODERATE: {
      label: 'Moderate',
      color: 'info',
      tip: `Mixed walk-forward consistency: earlier 70% delta ${fmtR(cand.inSampleDeltaR ?? 0)} vs recent 30% delta ${fmtR(cand.outOfSampleDeltaR ?? 0)}.`,
    },
    OVERFIT_RISK: {
      label: 'Overfit Risk',
      color: 'warning',
      tip: `Caution: performed better on older 70% (${fmtR(cand.inSampleDeltaR ?? 0)}) than recent 30% (${fmtR(cand.outOfSampleDeltaR ?? 0)}). Verify equity curve before using live.`,
    },
    SMALL_SAMPLE: {
      label: 'Small Sample',
      color: 'default',
      tip: 'Fewer than 8 trades evaluated — not enough history for 70/30 walk-forward validation.',
    },
  };
  const c = cfg[cand.robustness] || cfg.SMALL_SAMPLE;
  return (
    <Tooltip title={c.tip} arrow>
      <Chip
        size="small"
        color={c.color}
        variant={cand.robustness === 'ROBUST_EDGE' ? 'filled' : 'outlined'}
        label={c.label}
        sx={{ height: 20, fontSize: '0.64rem', fontWeight: 800, cursor: 'pointer' }}
      />
    </Tooltip>
  );
}

export function OptimizerResultsSection({
  result,
  onDrillDownScenario,
  onSelectSymbolFilter,
  onSelectDirectionFilter,
  onSelectSessionFilter,
  onSelectRegimeFilter,
  onInspectScenario,
  onApplyScenario,
  onStartShadowTest,
  isScenarioShadowing,
  pinnedIds = [],
  onTogglePin,
  onOpenComparator,
  applyingName,
}: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [rrFilter, setRrFilter] = useState<string>('ALL');
  const [profitableOnly, setProfitableOnly] = useState(false);
  const [robustOnly, setRobustOnly] = useState(false);
  const [hideSpikes, setHideSpikes] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);

  const filteredScenarios = useMemo(() => {
    return result.allScenarios.filter((c) => {
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      if (rrFilter !== 'ALL' && c.rrTierLabel !== rrFilter) return false;
      if (profitableOnly && c.simulatedTotalR <= 0) return false;
      if (robustOnly && c.robustness !== 'ROBUST_EDGE') return false;
      if (hideSpikes && c.consistency?.isSingleTradeSpike) return false;
      return true;
    });
  }, [result.allScenarios, categoryFilter, rrFilter, profitableOnly, robustOnly, hideSpikes]);

  const visibleRows = showAllRows ? filteredScenarios : filteredScenarios.slice(0, 25);

  const primaryWinner =
    result.consistentEdgeCount > 0 && result.bestConsistentScenario
      ? result.bestConsistentScenario
      : result.objective === 'CONSISTENT_PROFIT' && result.bestConsistentScenario
        ? result.bestConsistentScenario
        : result.maxProfitScenario;

  const champions: Array<{
    key: string;
    badge: string;
    tip: string;
    color: string;
    icon: React.ReactNode;
    cand: IAutoExecutionOptimizerCandidate;
  }> = [
    {
      key: 'consistent',
      badge: 'BEST CONSISTENT PROFIT',
      tip: 'Highest overall real profit that works consistently across MANY trades, days, and weeks — automatically downgrading 1-trade lucky spikes.',
      color: '#10b981',
      icon: <AutoGraphRounded sx={{ fontSize: 18, color: '#10b981' }} />,
      cand: result.bestConsistentScenario || result.bestEdgeScenario,
    },
    {
      key: 'maxProfit',
      badge: result.maxProfitScenario.consistency?.isSingleTradeSpike
        ? 'RAW MAX PROFIT (1-TRADE SPIKE)'
        : 'MAX OVERALL PROFIT',
      tip: 'Single highest raw total profit across every scenario tested (1:1 through 1:15). Check the Consistency tag to see whether it is broad or carried by 1 trade.',
      color: '#8b5cf6',
      icon: <EmojiEventsRounded sx={{ fontSize: 18, color: '#8b5cf6' }} />,
      cand: result.maxProfitScenario,
    },
    ...(result.bestHighRrScenario
      ? [
          {
            key: 'highRr',
            badge: `BEST HIGH-RR (${result.bestHighRrScenario.rrTierLabel || '1:5–1:15'})`,
            tip: 'Top-performing High-RR target/runner setup across 1:3 through 1:15 scenarios.',
            color: '#f59e0b',
            icon: <RocketLaunchRounded sx={{ fontSize: 18, color: '#f59e0b' }} />,
            cand: result.bestHighRrScenario,
          },
        ]
      : []),
    {
      key: 'propSafe',
      badge: 'BEST PROP-SAFE / LOW DD',
      tip: 'Prioritizes minimal Max Drawdown (R), rescuing givebacks, and smooth prop-firm curve survival while staying profitable.',
      color: '#3b82f6',
      icon: <ShieldRounded sx={{ fontSize: 18, color: '#3b82f6' }} />,
      cand: result.bestPropSafeScenario,
    },
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
      {/* Executive Answer Banner: Consistent Overall Profit First (Warns Clearly on 1-Trade Spikes!) */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor:
            result.consistentEdgeCount > 0
              ? 'success.main'
              : result.anyScenarioBeatsActual
                ? 'warning.main'
                : 'warning.main',
          bgcolor: alpha(result.consistentEdgeCount > 0 ? '#10b981' : '#f59e0b', isDark ? 0.09 : 0.05),
        }}
      >
        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <EmojiEventsRounded sx={{ color: result.consistentEdgeCount > 0 ? 'success.main' : 'warning.main', fontSize: 22 }} />
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  {result.consistentEdgeCount > 0
                    ? `Best Consistent Profit Rule: ${primaryWinner.name}`
                    : result.anyScenarioBeatsActual
                      ? `Top Profit (1-Trade Spike Warning): ${primaryWinner.name}`
                      : `Your Actual Trading Beat All Automated Rules (Closest: ${primaryWinner.name})`}
                </Typography>
                <Chip
                  size="small"
                  color={result.consistentEdgeCount > 0 ? 'success' : 'warning'}
                  label={
                    result.isSingleCurrency && typeof primaryWinner.simulatedPrimaryPnL === 'number'
                      ? `${fmtCurrencyList(primaryWinner)} (${fmtDeltaCurrencyList(primaryWinner)}) · ${fmtR(primaryWinner.simulatedTotalR)}`
                      : `${fmtR(primaryWinner.simulatedTotalR)} (${fmtR(primaryWinner.deltaR)} vs Actual)`
                  }
                  sx={{ fontWeight: 900 }}
                />
                <ConsistencyChip cand={primaryWinner} />
                <RobustnessChip cand={primaryWinner} />
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                <strong>Settings:</strong> {primaryWinner.ruleSummary} ·{' '}
                <strong>Actual Baseline:</strong> {fmtCurrencyList(result.actualBaseline)} ({fmtR(result.actualBaseline.simulatedTotalR)}) ·{' '}
                <strong>Consistent Edge Rules:</strong> {result.consistentEdgeCount} ·{' '}
                <strong>Beat Actual:</strong> {result.beatingActualCount}/{result.totalScenariosTested} ·{' '}
                <strong>Days Improved:</strong> {primaryWinner.consistency?.daysImproved ?? 0}/{primaryWinner.consistency?.daysEvaluated ?? 0} ({primaryWinner.consistency?.daysImprovedPercent ?? 0}%) ·{' '}
                <strong>Repeatability:</strong> {primaryWinner.consistency?.bootstrapBeatActualPercent ?? 0}%
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button
                size="small"
                variant="outlined"
                color="secondary"
                startIcon={<VisibilityRounded />}
                onClick={() => onDrillDownScenario(primaryWinner)}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                Drill Down Proof
              </Button>
              {onStartShadowTest && (() => {
                const activeShadow = Boolean(isScenarioShadowing?.(primaryWinner));
                return (
                  <Tooltip
                    title={
                      activeShadow
                        ? 'This scenario is already running in Shadow-Test mode for this scope.'
                        : 'Forward-test this rule silently on your upcoming real trades for 7 days with zero broker orders.'
                    }
                    arrow
                  >
                    <span>
                      <Button
                        size="small"
                        variant={activeShadow ? 'contained' : 'outlined'}
                        color={activeShadow ? 'success' : 'info'}
                        disabled={activeShadow}
                        onClick={() => onStartShadowTest(primaryWinner)}
                        sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                      >
                        {activeShadow ? 'Shadowing ✓' : 'Shadow 7D'}
                      </Button>
                    </span>
                  </Tooltip>
                );
              })()}
              <Button
                size="small"
                variant="contained"
                color="success"
                disabled={Boolean(applyingName)}
                startIcon={<CheckCircleRounded />}
                onClick={() => onApplyScenario(primaryWinner.rules, primaryWinner.name)}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                {applyingName === primaryWinner.name ? 'Applying...' : 'Apply Best Live'}
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>

      {/* Honest Statistical / Post-Exit Guardrails */}
      {result.warnings.length > 0 && (
        <Alert severity="info" sx={{ borderRadius: 2, py: 0.5 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            {result.warnings.map((w, i) => (
              <Typography key={i} variant="caption">
                • {w}
              </Typography>
            ))}
          </Box>
        </Alert>
      )}

      {/* 4 Champion Winner Cards */}
      <Grid container spacing={1.5}>
        {champions.map((ch) => (
          <Grid key={ch.key} size={{ xs: 12, sm: 6, lg: 3 }}>
            <Card
              variant="outlined"
              sx={{
                borderRadius: 2.5,
                height: '100%',
                borderColor: alpha(ch.color, 0.5),
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <CardContent sx={{ p: 1.75, flex: 1, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    {ch.icon}
                    <Typography variant="caption" sx={{ fontWeight: 900, color: ch.color, fontSize: '0.67rem' }}>
                      {ch.badge}
                    </Typography>
                  </Box>
                  <Hint tip={ch.tip} />
                </Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                  {ch.cand.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
                  {ch.cand.ruleSummary}
                </Typography>

                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mt: 0.5 }}>
                  <Typography
                    variant="h6"
                    sx={{ fontWeight: 900, color: ch.cand.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}
                  >
                    {fmtR(ch.cand.simulatedTotalR)}
                  </Typography>
                  <Typography
                    variant="caption"
                    sx={{ fontWeight: 800, color: ch.cand.deltaR >= 0 ? 'success.main' : 'error.main' }}
                  >
                    ({fmtR(ch.cand.deltaR)} vs actual)
                  </Typography>
                </Box>

                <Typography variant="caption" sx={{ fontWeight: 700, fontFamily: 'monospace' }}>
                  {fmtCurrencyList(ch.cand)}
                </Typography>

                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.25 }}>
                  <Chip size="small" label={`WR ${ch.cand.simulatedWinRate}%`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                  <Chip size="small" label={`PF ${ch.cand.simulatedProfitFactor}`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                  <Chip size="small" label={`DD ${ch.cand.simulatedMaxDrawdownR}R`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                  <ConsistencyChip cand={ch.cand} />
                  <RobustnessChip cand={ch.cand} />
                </Box>

                <Box sx={{ display: 'flex', gap: 0.75, mt: 'auto', pt: 1 }}>
                  <Button
                    size="small"
                    fullWidth
                    variant="outlined"
                    color="secondary"
                    onClick={() => onDrillDownScenario(ch.cand)}
                    sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.72rem', py: 0.4 }}
                  >
                    Drill Down
                  </Button>
                  <Button
                    size="small"
                    fullWidth
                    variant="contained"
                    color="primary"
                    disabled={Boolean(applyingName)}
                    onClick={() => onApplyScenario(ch.cand.rules, ch.cand.name)}
                    sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.72rem', py: 0.4 }}
                  >
                    Apply
                  </Button>
                </Box>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* Best Scenario Per Symbol Matrix (Shows Exact Best-Fit Rule For Each Symbol!) */}
      {result.bySymbolBest && result.bySymbolBest.length > 0 && (
        <Card variant="outlined" sx={{ borderRadius: 2.5, borderColor: alpha('#06b6d4', 0.45) }}>
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <AutoGraphRounded sx={{ color: 'info.main', fontSize: 20 }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  Best Scenario By Symbol ({result.bySymbolBest.length} Symbol{result.bySymbolBest.length > 1 ? 's' : ''})
                </Typography>
                <Hint tip="Runs the full multi-scenario backtest separately for EACH traded symbol so you know exactly which auto-execution rule fits CRUDEOILMINI vs NIFTY vs XAUUSD vs GOLDM for maximum consistent profit." />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Different instruments move differently — click any symbol to drill down into its exact proof or filter the lab to that symbol.
              </Typography>
            </Box>

            <Grid container spacing={1.25}>
              {result.bySymbolBest.map((symRow) => {
                const best =
                  symRow.consistentEdgeCount > 0
                    ? symRow.bestConsistentScenario
                    : symRow.bestConsistentScenario || symRow.maxProfitScenario;
                const maxRaw = symRow.maxProfitScenario;
                const hasSeparateMax = maxRaw && maxRaw.id !== best.id;
                const currSym =
                  symRow.primaryCurrency === 'INR'
                    ? '₹'
                    : symRow.primaryCurrency === 'USD'
                      ? '$'
                      : `${symRow.primaryCurrency || ''} `;
                const actMoneyStr =
                  typeof symRow.actualPrimaryPnL === 'number'
                    ? `${symRow.actualPrimaryPnL >= 0 ? '+' : '-'}${currSym}${Math.abs(symRow.actualPrimaryPnL).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                    : fmtR(symRow.actualTotalR);

                return (
                  <Grid key={symRow.symbol} size={{ xs: 12, sm: 6, md: 4 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: '1px solid',
                        borderColor: symRow.consistentEdgeCount > 0
                          ? 'success.main'
                          : symRow.anyScenarioBeatsActual
                            ? alpha('#06b6d4', 0.45)
                            : 'divider',
                        bgcolor: symRow.consistentEdgeCount > 0
                          ? alpha('#10b981', isDark ? 0.07 : 0.03)
                          : 'background.default',
                        height: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 0.6,
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Chip
                            size="small"
                            color="info"
                            label={symRow.symbol}
                            sx={{ fontWeight: 900, height: 22 }}
                          />
                          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                            {symRow.tradesCount} trades ({symRow.candleReplayedCount} OHLC)
                          </Typography>
                        </Box>
                        <ConsistencyChip cand={best} />
                      </Box>

                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                        Actual Baseline: <strong>{actMoneyStr}</strong> ({fmtR(symRow.actualTotalR)}) · {symRow.beatingActualCount} rules beat actual
                      </Typography>

                      <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                        Best Fit: {best.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                        {best.ruleSummary}
                      </Typography>

                      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap', mt: 0.25 }}>
                        <Typography
                          variant="subtitle1"
                          sx={{
                            fontWeight: 900,
                            color:
                              (symRow.isSingleCurrency && typeof best.simulatedPrimaryPnL === 'number'
                                ? best.simulatedPrimaryPnL >= 0
                                : best.simulatedTotalR >= 0)
                                ? 'success.main'
                                : 'error.main',
                          }}
                        >
                          {symRow.isSingleCurrency && typeof best.simulatedPrimaryPnL === 'number'
                            ? fmtCurrencyList(best)
                            : fmtR(best.simulatedTotalR)}
                        </Typography>
                        <Typography
                          variant="caption"
                          sx={{
                            fontWeight: 800,
                            color: best.beatsActual ? 'success.main' : 'text.secondary',
                          }}
                        >
                          ({symRow.isSingleCurrency ? fmtDeltaCurrencyList(best) : `${fmtR(best.deltaR)} vs actual`})
                        </Typography>
                      </Box>

                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                        {fmtR(best.simulatedTotalR)} · WR {best.simulatedWinRate}% · PF {best.simulatedProfitFactor} · DD {best.simulatedMaxDrawdownR}R
                      </Typography>

                      {hasSeparateMax && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem', fontStyle: 'italic' }}>
                          Raw Max Profit: {maxRaw.name} ({symRow.isSingleCurrency ? fmtCurrencyList(maxRaw) : fmtR(maxRaw.simulatedTotalR)})
                        </Typography>
                      )}

                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.6, mt: 'auto', pt: 0.75 }}>
                        <Button
                          size="small"
                          fullWidth
                          variant="contained"
                          color="success"
                          disabled={applyingName === `${symRow.symbol}:${best.name}`}
                          onClick={() => onApplyScenario(best.rules, best.name, symRow.symbol)}
                          sx={{ textTransform: 'none', fontWeight: 900, fontSize: '0.72rem', py: 0.4 }}
                        >
                          {applyingName === `${symRow.symbol}:${best.name}`
                            ? `Saving ${symRow.symbol}...`
                            : `Apply Live for ${symRow.symbol}`}
                        </Button>
                        <Box sx={{ display: 'flex', gap: 0.75 }}>
                          <Button
                            size="small"
                            fullWidth
                            variant="outlined"
                            color="secondary"
                            onClick={() => onDrillDownScenario(best, symRow.symbol)}
                            sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.7rem', py: 0.35 }}
                          >
                            Drill Down
                          </Button>
                          {onSelectSymbolFilter && (
                            <Button
                              size="small"
                              fullWidth
                              variant="outlined"
                              color="info"
                              onClick={() => onSelectSymbolFilter(symRow.symbol)}
                              sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.7rem', py: 0.35 }}
                            >
                              Focus Symbol
                            </Button>
                          )}
                        </Box>
                      </Box>
                    </Box>
                  </Grid>
                );
              })}
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* Cross-Scenario Best Scenario By Period (Month / Week / Day Regime Map) */}
      <BestByPeriodCard bestByPeriod={result.bestByPeriod} overallBestName={primaryWinner.name} />

      {/* Best Scenario By Direction (LONG vs SHORT) & By Session */}
      {((result.byDirectionBest && result.byDirectionBest.length > 0) ||
        (result.bySessionBest && result.bySessionBest.length > 0)) && (
        <Grid container spacing={1.5}>
          {result.byDirectionBest && result.byDirectionBest.length > 0 && (
            <Grid size={{ xs: 12, lg: 5 }}>
              <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%', borderColor: alpha('#3b82f6', 0.4) }}>
                <CardContent sx={{ p: 2 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.25 }}>
                    <SwapVertRounded sx={{ color: 'primary.main', fontSize: 20 }} />
                    <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                      Best Scenario By Direction (LONG vs SHORT)
                    </Typography>
                    <Hint tip="Markets trend differently on LONGs vs SHORTs. See which rule maximizes profit on your LONG trades separately from your SHORT trades." />
                  </Box>
                  <Grid container spacing={1.25}>
                    {result.byDirectionBest.map((row) => (
                      <Grid key={row.direction} size={{ xs: 12, sm: 6 }}>
                        <Box
                          sx={{
                            p: 1.35,
                            borderRadius: 2,
                            border: '1px solid',
                            borderColor: row.direction === 'LONG' ? alpha('#10b981', 0.45) : alpha('#ef4444', 0.45),
                            bgcolor: alpha(row.direction === 'LONG' ? '#10b981' : '#ef4444', isDark ? 0.06 : 0.03),
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 0.5,
                            height: '100%',
                          }}
                        >
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <Chip
                              size="small"
                              label={row.direction}
                              color={row.direction === 'LONG' ? 'success' : 'error'}
                              sx={{ height: 20, fontWeight: 900, fontSize: '0.68rem' }}
                            />
                            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                              {row.tradesCount} trades
                            </Typography>
                          </Box>
                          <Typography variant="caption" sx={{ fontWeight: 900, lineHeight: 1.25 }}>
                            {row.bestScenario.name}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                            {row.bestScenario.ruleSummary}
                          </Typography>
                          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, mt: 0.25 }}>
                            <Typography
                              variant="subtitle2"
                              sx={{
                                fontWeight: 900,
                                fontFamily: 'monospace',
                                color: row.bestScenario.simulatedTotalR >= 0 ? 'success.main' : 'error.main',
                              }}
                            >
                              {fmtR(row.bestScenario.simulatedTotalR)}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.68rem' }}>
                              (Δ {fmtR(row.bestScenario.deltaR)} vs actual)
                            </Typography>
                          </Box>
                          <Box sx={{ display: 'flex', gap: 0.5, mt: 'auto', pt: 0.5 }}>
                            {onSelectDirectionFilter && (
                              <Button
                                size="small"
                                variant="outlined"
                                color="primary"
                                onClick={() => onSelectDirectionFilter(row.direction)}
                                sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.66rem', py: 0.2 }}
                              >
                                Focus {row.direction}
                              </Button>
                            )}
                            <Button
                              size="small"
                              variant="text"
                              color="secondary"
                              onClick={() => onDrillDownScenario(row.bestScenario)}
                              sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.66rem', py: 0.2 }}
                            >
                              Proof →
                            </Button>
                          </Box>
                        </Box>
                      </Grid>
                    ))}
                  </Grid>
                </CardContent>
              </Card>
            </Grid>
          )}

          {result.bySessionBest && result.bySessionBest.length > 0 && (
            <Grid size={{ xs: 12, lg: result.byDirectionBest?.length ? 7 : 12 }}>
              <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%', borderColor: alpha('#f59e0b', 0.4) }}>
                <CardContent sx={{ p: 2 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.25 }}>
                    <ScheduleRounded sx={{ color: 'warning.main', fontSize: 20 }} />
                    <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                      Best Scenario By Trading Session ({result.bySessionBest.length} Sessions)
                    </Typography>
                    <Hint tip="Volatility and follow-through differ sharply across Asia, London, New York, NSE Regular, and MCX Evening sessions. See the top consistent rule for each session." />
                  </Box>
                  <Grid container spacing={1.25}>
                    {result.bySessionBest.map((row) => (
                      <Grid key={row.session} size={{ xs: 12, sm: 6, md: 4 }}>
                        <Box
                          sx={{
                            p: 1.25,
                            borderRadius: 2,
                            border: '1px solid',
                            borderColor: row.bestScenario.deltaR > 0 ? alpha('#10b981', 0.45) : 'divider',
                            bgcolor: 'background.default',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 0.45,
                            height: '100%',
                          }}
                        >
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                            <Chip
                              size="small"
                              label={row.sessionLabel}
                              color="warning"
                              variant="outlined"
                              sx={{ height: 20, fontWeight: 900, fontSize: '0.64rem' }}
                            />
                            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, fontSize: '0.66rem' }}>
                              {row.tradesCount}t
                            </Typography>
                          </Box>
                          <Typography variant="caption" sx={{ fontWeight: 900, lineHeight: 1.25 }}>
                            {row.bestScenario.name}
                          </Typography>
                          <Typography
                            variant="subtitle2"
                            sx={{
                              fontWeight: 900,
                              fontFamily: 'monospace',
                              color: row.bestScenario.simulatedTotalR >= 0 ? 'success.main' : 'error.main',
                            }}
                          >
                            {fmtR(row.bestScenario.simulatedTotalR)}{' '}
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.66rem' }}>
                              (Δ {fmtR(row.bestScenario.deltaR)})
                            </Typography>
                          </Typography>
                          <Box sx={{ display: 'flex', gap: 0.5, mt: 'auto', pt: 0.25 }}>
                            {onSelectSessionFilter && (
                              <Button
                                size="small"
                                variant="outlined"
                                color="warning"
                                onClick={() => onSelectSessionFilter(row.session)}
                                sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.64rem', py: 0.15, px: 0.75 }}
                              >
                                Focus
                              </Button>
                            )}
                            <Button
                              size="small"
                              variant="text"
                              color="secondary"
                              onClick={() => onDrillDownScenario(row.bestScenario)}
                              sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.64rem', py: 0.15, px: 0.5 }}
                            >
                              Proof →
                            </Button>
                          </Box>
                        </Box>
                      </Grid>
                    ))}
                  </Grid>
                </CardContent>
              </Card>
            </Grid>
          )}
        </Grid>
      )}

      {/* Best Scenario By Market Phase (Trending vs Consolidation / Chop vs Volatile Breakout) */}
      {result.byRegimeBest && result.byRegimeBest.length > 0 && (
        <Card variant="outlined" sx={{ borderRadius: 2.5, borderColor: alpha('#8b5cf6', 0.45) }}>
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.25 }}>
              <AutoGraphRounded sx={{ color: 'secondary.main', fontSize: 20 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Best Scenario By Market Phase ({result.byRegimeBest.length} Regimes Detected From OHLC)
              </Typography>
              <Hint tip="Classifies every trade's OHLC candle structure into Bullish Trend, Bearish Trend, Consolidation / Chop, or Volatile Breakout so you see which rules thrive in trending markets vs choppy ranges." />
            </Box>
            <Grid container spacing={1.25}>
              {result.byRegimeBest.map((row) => (
                <Grid key={row.regime} size={{ xs: 12, sm: 6, md: 3 }}>
                  <Box
                    sx={{
                      p: 1.35,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor:
                        row.regime === 'BULLISH_TREND'
                          ? alpha('#10b981', 0.45)
                          : row.regime === 'BEARISH_TREND'
                            ? alpha('#ef4444', 0.45)
                            : row.regime === 'VOLATILE_BREAKOUT'
                              ? alpha('#f59e0b', 0.45)
                              : 'divider',
                      bgcolor: 'background.default',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 0.45,
                      height: '100%',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                      <Chip
                        size="small"
                        label={row.regimeLabel}
                        color={
                          row.regime === 'BULLISH_TREND'
                            ? 'success'
                            : row.regime === 'BEARISH_TREND'
                              ? 'error'
                              : row.regime === 'VOLATILE_BREAKOUT'
                                ? 'warning'
                                : 'default'
                        }
                        sx={{ height: 20, fontWeight: 900, fontSize: '0.64rem' }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, fontSize: '0.66rem' }}>
                        {row.tradesCount}t
                      </Typography>
                    </Box>
                    <Typography variant="caption" sx={{ fontWeight: 900, lineHeight: 1.25 }}>
                      {row.bestScenario.name}
                    </Typography>
                    <Typography
                      variant="subtitle2"
                      sx={{
                        fontWeight: 900,
                        fontFamily: 'monospace',
                        color: row.bestScenario.simulatedTotalR >= 0 ? 'success.main' : 'error.main',
                      }}
                    >
                      {fmtR(row.bestScenario.simulatedTotalR)}{' '}
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.66rem' }}>
                        (Δ {fmtR(row.bestScenario.deltaR)})
                      </Typography>
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 0.5, mt: 'auto', pt: 0.25 }}>
                      {onSelectRegimeFilter && (
                        <Button
                          size="small"
                          variant="outlined"
                          color="secondary"
                          onClick={() => onSelectRegimeFilter(row.regime)}
                          sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.64rem', py: 0.15, px: 0.75 }}
                        >
                          Focus Phase
                        </Button>
                      )}
                      <Button
                        size="small"
                        variant="text"
                        color="secondary"
                        onClick={() => onDrillDownScenario(row.bestScenario)}
                        sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.64rem', py: 0.15, px: 0.5 }}
                      >
                        Proof →
                      </Button>
                    </Box>
                  </Box>
                </Grid>
              ))}
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* Complete RR Tier Profit Matrix (1:1 through 1:5, 1:7, 1:10) */}
      {result.rrTierMatrix.length > 0 && (
        <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.5 }}>
              <RocketLaunchRounded sx={{ color: 'warning.main', fontSize: 19 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Risk-Reward Tier Profit Matrix (1:1 → 1:5 → 1:10)
              </Typography>
              <Hint tip="Shows the highest-profit scenario inside EVERY Risk-Reward target tier — from 1:1 scalps all the way to 1:5, 1:7, and 1:10 home-run runners — so you see exactly which RR multiple produces the most profit on your trades." />
            </Box>
            <Grid container spacing={1.25}>
              {result.rrTierMatrix.map((tier) => {
                const b = tier.bestScenario;
                const isBestOverall = b.id === result.maxProfitScenario.id;
                return (
                  <Grid key={tier.rrLabel} size={{ xs: 6, sm: 4, md: 3, lg: 2 }}>
                    <Tooltip
                      title={`${b.name} — ${b.ruleSummary} | Money: ${fmtCurrencyList(b)} | Tested ${tier.scenariosTestedInTier} variants in ${tier.rrLabel} tier. Click to inspect proof.`}
                      arrow
                    >
                      <Box
                        onClick={() => onDrillDownScenario(b)}
                        sx={{
                          p: 1.25,
                          borderRadius: 2,
                          border: '1px solid',
                          borderColor: isBestOverall
                            ? 'success.main'
                            : b.simulatedTotalR > 0
                              ? alpha('#10b981', 0.35)
                              : 'divider',
                          bgcolor: isBestOverall
                            ? alpha('#10b981', isDark ? 0.14 : 0.08)
                            : 'background.default',
                          cursor: 'pointer',
                          transition: 'transform 0.15s ease',
                          '&:hover': { transform: 'translateY(-2px)', borderColor: 'secondary.main' },
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Chip
                            size="small"
                            label={tier.rrLabel}
                            color={tier.rrMultiple >= 5 ? 'warning' : 'primary'}
                            sx={{ height: 20, fontWeight: 900, fontSize: '0.7rem' }}
                          />
                          {isBestOverall && (
                            <Chip size="small" label="MAX" color="success" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 900 }} />
                          )}
                        </Box>
                        <Typography
                          variant="subtitle1"
                          sx={{
                            fontWeight: 900,
                            mt: 0.75,
                            color:
                              (result.isSingleCurrency && typeof b.simulatedPrimaryPnL === 'number'
                                ? b.simulatedPrimaryPnL >= 0
                                : b.simulatedTotalR >= 0)
                                ? 'success.main'
                                : 'error.main',
                          }}
                        >
                          {result.isSingleCurrency && typeof b.simulatedPrimaryPnL === 'number'
                            ? fmtCurrencyList(b)
                            : fmtR(b.simulatedTotalR)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.66rem' }}>
                          {fmtR(b.simulatedTotalR)} (Δ {fmtR(b.deltaR)}) · WR {b.simulatedWinRate}%
                        </Typography>
                        <Typography
                          variant="caption"
                          sx={{
                            display: 'block',
                            mt: 0.4,
                            fontSize: '0.64rem',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {b.name}
                        </Typography>
                      </Box>
                    </Tooltip>
                  </Grid>
                );
              })}
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* All 8 Scenario Families Winner Breakdown (Zero Scenarios Left Out) */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.5 }}>
            <AutoGraphRounded sx={{ color: 'secondary.main', fontSize: 19 }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
              Every Scenario Family Compared (Best Winner in All {result.categoryBest.length} Categories)
            </Typography>
            <Hint tip="Guarantees no strategy style is left untested. Compare your Actual Baseline side-by-side against the #1 performer from Pure BE, Fixed RR (1:1–1:10), High-RR Runners, Partial Ladders, Dynamic Trail, Giveback Shield, and Hybrid Pro Suites." />
          </Box>
          <Grid container spacing={1.25}>
            {result.categoryBest.map((cat) => {
              const b = cat.bestScenario;
              return (
                <Grid key={cat.category} size={{ xs: 12, sm: 6, md: 3 }}>
                  <Box
                    sx={{
                      p: 1.35,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor: cat.category === 'BASELINE' ? 'divider' : b.beatsActual ? alpha('#10b981', 0.4) : 'divider',
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 0.5,
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                      <Typography variant="caption" sx={{ fontWeight: 900, fontSize: '0.72rem' }}>
                        {cat.categoryLabel}
                      </Typography>
                      <Hint tip={`${cat.description} Tested ${cat.scenariosTested} variations (${cat.profitableCount} profitable).`} />
                    </Box>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.67rem' }}>
                      Best: <strong>{b.name}</strong>
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography
                        variant="subtitle2"
                        sx={{
                          fontWeight: 900,
                          color:
                            (result.isSingleCurrency && typeof b.simulatedPrimaryPnL === 'number'
                              ? b.simulatedPrimaryPnL >= 0
                              : b.simulatedTotalR >= 0)
                              ? 'success.main'
                              : 'error.main',
                        }}
                      >
                        {result.isSingleCurrency && typeof b.simulatedPrimaryPnL === 'number'
                          ? fmtCurrencyList(b)
                          : fmtR(b.simulatedTotalR)}
                      </Typography>
                      <Typography variant="caption" color={b.beatsActual ? 'success.main' : 'text.secondary'} sx={{ fontWeight: 700 }}>
                        ({fmtR(b.simulatedTotalR)} · {fmtR(b.deltaR)})
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                      WR {b.simulatedWinRate}% · PF {b.simulatedProfitFactor} · DD {b.simulatedMaxDrawdownR}R · {cat.scenariosTested} tested
                    </Typography>
                    {cat.category !== 'BASELINE' && (
                      <Button
                        size="small"
                        variant="text"
                        color="secondary"
                        onClick={() => onDrillDownScenario(b)}
                        sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.7rem', alignSelf: 'flex-start', p: 0, mt: 'auto' }}
                      >
                        Drill Down Proof →
                      </Button>
                    )}
                  </Box>
                </Grid>
              );
            })}
          </Grid>
        </CardContent>
      </Card>

      {/* Complete Filterable Scenario Leaderboard */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25, mb: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Complete Auto-Scan Leaderboard ({filteredScenarios.length} of {result.totalScenariosTested} Scenarios)
              </Typography>
              <Hint tip="Every tested configuration ranked by your chosen optimization objective. Pin up to 3 scenarios to overlay their Equity Curves side-by-side." />
              {onOpenComparator && (
                <Button
                  size="small"
                  variant={pinnedIds.length > 0 ? 'contained' : 'outlined'}
                  color="secondary"
                  disabled={pinnedIds.length === 0}
                  startIcon={<CompareArrowsRounded sx={{ fontSize: 15 }} />}
                  onClick={onOpenComparator}
                  sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2, ml: 0.5 }}
                >
                  Compare Pinned ({pinnedIds.length}/3)
                </Button>
              )}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <FormControl size="small" sx={{ minWidth: 165 }}>
                <InputLabel>Scenario Family</InputLabel>
                <Select label="Scenario Family" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <MenuItem value="ALL">All Families ({result.totalScenariosTested})</MenuItem>
                  {result.categoryBest
                    .filter((c) => c.category !== 'BASELINE')
                    .map((c) => (
                      <MenuItem key={c.category} value={c.category}>
                        {c.categoryLabel} ({c.scenariosTested})
                      </MenuItem>
                    ))}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 110 }}>
                <InputLabel>RR Tier</InputLabel>
                <Select label="RR Tier" value={rrFilter} onChange={(e) => setRrFilter(e.target.value)}>
                  <MenuItem value="ALL">All RR</MenuItem>
                  {result.rrTierMatrix.map((t) => (
                    <MenuItem key={t.rrLabel} value={t.rrLabel}>
                      {t.rrLabel}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                <Switch size="small" checked={profitableOnly} onChange={(e) => setProfitableOnly(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Profitable Only</Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                <Switch size="small" checked={hideSpikes} onChange={(e) => setHideSpikes(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Hide 1-Trade Spikes</Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                <Switch size="small" checked={robustOnly} onChange={(e) => setRobustOnly(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Robust Edge Only</Typography>
              </Box>
            </Box>
          </Box>

          <TableContainer sx={{ maxHeight: 460 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 800 }}>#</TableCell>
                  <TableCell sx={{ fontWeight: 800 }}>Scenario &amp; Rule Formula</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Sim Net R</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>vs Actual</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Money (Per Currency)</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>WR / PF</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Max DD</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 800 }}>Edge &amp; 70/30 Check</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visibleRows.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell sx={{ fontWeight: 800, fontFamily: 'monospace' }}>#{c.rank}</TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        <Typography variant="caption" sx={{ fontWeight: 800 }}>
                          {c.name}
                        </Typography>
                        {c.rrTierLabel && (
                          <Chip size="small" label={c.rrTierLabel} color="warning" variant="outlined" sx={{ height: 17, fontSize: '0.62rem', fontWeight: 800 }} />
                        )}
                      </Box>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.66rem' }}>
                        {c.ruleSummary}
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900, fontFamily: 'monospace', color: c.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}>
                      {fmtR(c.simulatedTotalR)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800, fontFamily: 'monospace', color: c.deltaR >= 0 ? 'success.main' : 'error.main' }}>
                      {fmtR(c.deltaR)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem', fontWeight: 700 }}>
                      {fmtCurrencyList(c)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem' }}>
                      {c.simulatedWinRate}% / {c.simulatedProfitFactor}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem' }}>
                      {c.simulatedMaxDrawdownR}R
                    </TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        <ConsistencyChip cand={c} />
                        {c.periodTelemetry && (
                          <FreshnessChip
                            freshness={c.periodTelemetry.freshness}
                            label={c.periodTelemetry.freshnessLabel}
                            reason={`${c.periodTelemetry.freshnessReason} · Days ${c.periodTelemetry.daysImproved}/${c.periodTelemetry.daysEvaluated} · Weeks ${c.periodTelemetry.weeksImproved}/${c.periodTelemetry.weeksEvaluated} · Months ${c.periodTelemetry.monthsImproved}/${c.periodTelemetry.monthsEvaluated}`}
                          />
                        )}
                        <RobustnessChip cand={c} />
                      </Box>
                    </TableCell>
                    <TableCell align="right">
                      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5 }}>
                        {onTogglePin && (
                          <Tooltip
                            title={
                              pinnedIds.includes(c.id)
                                ? 'Unpin from Side-by-Side Comparator'
                                : pinnedIds.length >= 3
                                  ? 'Max 3 scenarios pinned — unpin one first'
                                  : 'Pin to Side-by-Side Equity Curve Comparator (up to 3)'
                            }
                            arrow
                          >
                            <span>
                              <Button
                                size="small"
                                variant={pinnedIds.includes(c.id) ? 'contained' : 'outlined'}
                                color="info"
                                disabled={!pinnedIds.includes(c.id) && pinnedIds.length >= 3}
                                onClick={() => onTogglePin(c)}
                                sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.66rem', minWidth: 0, px: 0.75, py: 0.25 }}
                              >
                                <PushPinRounded sx={{ fontSize: 13, mr: 0.25 }} />
                                {pinnedIds.includes(c.id) ? 'Pinned' : 'Pin'}
                              </Button>
                            </span>
                          </Tooltip>
                        )}
                        {onStartShadowTest && (() => {
                          const activeShadow = Boolean(isScenarioShadowing?.(c));
                          return (
                            <Tooltip
                              title={
                                activeShadow
                                  ? 'Already running in Shadow-Test mode for this scope.'
                                  : 'Start a 7-day forward Shadow-Test on upcoming live trades (zero broker orders).'
                              }
                              arrow
                            >
                              <span>
                                <Button
                                  size="small"
                                  variant={activeShadow ? 'contained' : 'outlined'}
                                  color={activeShadow ? 'success' : 'info'}
                                  disabled={activeShadow}
                                  onClick={() => onStartShadowTest(c)}
                                  sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.66rem', minWidth: 0, px: 0.75, py: 0.25 }}
                                >
                                  {activeShadow ? 'Shadowing ✓' : 'Shadow'}
                                </Button>
                              </span>
                            </Tooltip>
                          );
                        })()}
                        <Tooltip title="Open interactive Drill-Down modal with Equity Curve, Symbol/Direction/Day breakdown, exact parameters, and Trade-by-Trade math proof (keeps your scan intact)." arrow>
                          <Button
                            size="small"
                            variant="outlined"
                            color="secondary"
                            onClick={() => onDrillDownScenario(c)}
                            sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.68rem', minWidth: 0, px: 1, py: 0.25 }}
                          >
                            Drill Down
                          </Button>
                        </Tooltip>
                        <Tooltip title="Load these rules into the Custom Rule Builder tab to tweak parameters." arrow>
                          <Button
                            size="small"
                            variant="text"
                            color="primary"
                            onClick={() => onInspectScenario(c.rules, c.name)}
                            sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.68rem', minWidth: 0, px: 0.75, py: 0.25 }}
                          >
                            Tweak
                          </Button>
                        </Tooltip>
                        <Tooltip title="Apply these settings to your live Auto-Execution rules." arrow>
                          <Button
                            size="small"
                            variant="contained"
                            color="success"
                            disabled={Boolean(applyingName)}
                            onClick={() => onApplyScenario(c.rules, c.name)}
                            sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.68rem', minWidth: 0, px: 1, py: 0.25 }}
                          >
                            Apply
                          </Button>
                        </Tooltip>
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {filteredScenarios.length > 25 && (
            <Box sx={{ mt: 1.25, textAlign: 'center' }}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => setShowAllRows((prev) => !prev)}
                sx={{ textTransform: 'none', fontWeight: 800 }}
              >
                {showAllRows
                  ? 'Show Top 25 Scenarios'
                  : `Show All ${filteredScenarios.length} Matching Scenarios`}
              </Button>
            </Box>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
