import React, { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  Chip,
  Collapse,
  Grid,
  IconButton,
  InputAdornment,
  Link,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import KeyboardArrowDownRounded from '@mui/icons-material/KeyboardArrowDownRounded';
import KeyboardArrowUpRounded from '@mui/icons-material/KeyboardArrowUpRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import type { IAutoExecutionSimulationResult, IAutoExecutionSimulationTradeRow } from '@tradevault/shared';
import { TradeReplayChartDialog } from './TradeReplayChartDialog.js';

function MetricHelp({ text }: { text: string }) {
  return (
    <Tooltip title={text} arrow placement="top">
      <InfoOutlined sx={{ fontSize: 14, color: 'text.secondary', cursor: 'pointer', ml: 0.5 }} />
    </Tooltip>
  );
}

interface SimulatorResultsViewProps {
  result: IAutoExecutionSimulationResult;
}

export function SimulatorResultsView({ result }: SimulatorResultsViewProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [filterMode, setFilterMode] = useState<'ALL' | 'IMPROVED' | 'HURT' | 'CANDLES' | 'MFE'>('ALL');
  const [symbolSearch, setSymbolSearch] = useState('');
  const [expandedTradeId, setExpandedTradeId] = useState<string | null>(null);
  const [replayChartTrade, setReplayChartTrade] = useState<IAutoExecutionSimulationTradeRow | null>(null);
  const [drillTab, setDrillTab] = useState<'SYMBOL' | 'DIRECTION' | 'DATE'>('SYMBOL');
  const [activeDrill, setActiveDrill] = useState<{ type: 'SYMBOL' | 'DIRECTION' | 'DATE'; key: string } | null>(null);

  const filteredRows = useMemo(() => {
    const q = symbolSearch.trim().toUpperCase();
    return result.topImpactedTrades.filter((row) => {
      if (filterMode === 'IMPROVED' && row.deltaR <= 0.02) return false;
      if (filterMode === 'HURT' && row.deltaR >= -0.02) return false;
      if (filterMode === 'CANDLES' && row.replayMethod !== 'CANDLE_REPLAY') return false;
      if (filterMode === 'MFE' && row.replayMethod !== 'MFE_ESTIMATE') return false;
      if (q && !row.symbol.toUpperCase().includes(q)) return false;
      if (activeDrill) {
        if (activeDrill.type === 'SYMBOL' && (row.symbol || 'UNKNOWN') !== activeDrill.key) return false;
        if (activeDrill.type === 'DIRECTION' && (row.direction || 'LONG') !== activeDrill.key) return false;
        if (activeDrill.type === 'DATE' && (row.date || 'Unknown') !== activeDrill.key) return false;
      }
      return true;
    });
  }, [result.topImpactedTrades, filterMode, symbolSearch, activeDrill]);

  const activeBuckets =
    drillTab === 'SYMBOL'
      ? result.bySymbol || []
      : drillTab === 'DIRECTION'
        ? result.byDirection || []
        : result.byDate || [];

  const kpiCards = [
    {
      label: 'Net R Impact',
      value: `${result.deltaR >= 0 ? '+' : ''}${result.deltaR}R`,
      sub: `Actual ${result.actualTotalR >= 0 ? '+' : ''}${result.actualTotalR}R → Sim ${result.simulatedTotalR >= 0 ? '+' : ''}${result.simulatedTotalR}R`,
      color: result.deltaR >= 0 ? '#10b981' : '#ef4444',
      tip: 'Net R-multiple difference across all evaluated trades after deducting modeled fill slippage friction.',
    },
    {
      label: 'Win Rate Shift',
      value: `${result.actualWinRate}% → ${result.simulatedWinRate}%`,
      sub: `${result.tradesImproved} improved · ${result.tradesHurt} reduced`,
      color: result.simulatedWinRate >= result.actualWinRate ? '#10b981' : '#f59e0b',
      tip: 'Percentage of trades finishing above 0R before vs. after applying your custom rules.',
    },
    {
      label: 'Profit Factor',
      value: `${result.actualProfitFactor} → ${result.simulatedProfitFactor}`,
      sub: 'Gross Winning R ÷ Gross Losing R',
      color: result.simulatedProfitFactor >= result.actualProfitFactor ? '#10b981' : '#f59e0b',
      tip: 'Ratio of gross R gained on winners to gross R lost on losers. Higher means stronger edge efficiency.',
    },
    {
      label: 'Max Drawdown (R)',
      value: `-${result.actualMaxDrawdownR}R → -${result.simulatedMaxDrawdownR}R`,
      sub: result.simulatedMaxDrawdownR <= result.actualMaxDrawdownR ? 'Smoother equity curve' : 'Deeper drawdown',
      color: result.simulatedMaxDrawdownR <= result.actualMaxDrawdownR ? '#10b981' : '#ef4444',
      tip: 'Largest peak-to-trough drop in cumulative R across the chronological equity curve.',
    },
    {
      label: 'Exact Candle Coverage',
      value: `${result.candleCoveragePercent}%`,
      sub: `${result.candleReplayedCount}/${result.tradesEvaluated} exact (${result.totalCandlesScanned.toLocaleString()} bars)`,
      color: '#6366f1',
      tip: 'Percentage of trades replayed bar-by-bar on stored OHLC candles with conservative stop-first intrabar ordering (no lookahead bias).',
    },
    {
      label: 'Diagnostics & Friction',
      value: `-${result.totalFrictionR}R`,
      sub: `${result.givebacksRescuedCount} givebacks saved · ${result.choppyBeStopOutsCount} BE stop-outs`,
      color: '#f59e0b',
      tip: 'Total slippage friction deducted across partial/stop fills, plus count of round-trip givebacks rescued and choppy winners stopped early at BE.',
    },
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* KPI Comparison Row */}
      <Grid container spacing={1.5}>
        {kpiCards.map((k) => (
          <Grid key={k.label} size={{ xs: 6, sm: 4, lg: 2 }}>
            <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
              <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
                <Box sx={{ display: 'flex', alignItems: 'center', mb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, fontSize: '0.7rem' }}>
                    {k.label}
                  </Typography>
                  <MetricHelp text={k.tip} />
                </Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 900, color: k.color, lineHeight: 1.2 }}>
                  {k.value}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.4, fontSize: '0.68rem' }}>
                  {k.sub}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* Per-Currency Monetary Impact Cards (Zero Cross-Currency Mixing) */}
      {result.byCurrency.length > 0 && (
        <Grid container spacing={1.5}>
          {result.byCurrency.map((c) => (
            <Grid key={c.currency} size={{ xs: 12, sm: 6, md: 4 }}>
              <Card
                variant="outlined"
                sx={{
                  borderRadius: 2.5,
                  borderColor: alpha(c.deltaPnL >= 0 ? '#10b981' : '#ef4444', 0.4),
                  bgcolor: alpha(c.deltaPnL >= 0 ? '#10b981' : '#ef4444', isDark ? 0.06 : 0.04),
                }}
              >
                <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center' }}>
                      <Typography variant="caption" sx={{ fontWeight: 800 }}>
                        {c.currency} NET P&amp;L IMPACT (ALL COSTS INCLUDED)
                      </Typography>
                      <MetricHelp text={`Isolated strictly to ${c.currency} trades (never blended with other currencies). Includes all brokerage, statutory taxes (STT/CTT, exchange, SEBI, stamp duty, GST), commissions, swaps, and per-order partial exit fees.`} />
                    </Box>
                    <Chip size="small" label={`${c.candleReplayedCount}/${c.tradesCount} exact`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                  </Box>
                  <Typography variant="h6" sx={{ fontWeight: 900, color: c.deltaPnL >= 0 ? 'success.main' : 'error.main' }}>
                    {c.deltaPnL >= 0 ? '+' : ''}{c.deltaPnL.toLocaleString()} {c.currency}
                    <Typography component="span" variant="caption" sx={{ ml: 1, fontWeight: 800 }}>
                      ({c.deltaR >= 0 ? '+' : ''}{c.deltaR}R net)
                    </Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    Actual Net: {c.actualNetPnL.toLocaleString()} {c.currency} → Sim Net: {c.simulatedNetPnL.toLocaleString()} {c.currency}
                  </Typography>
                  {((c.actualTotalCosts ?? 0) > 0 || (c.simulatedTotalCosts ?? 0) > 0) && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.68rem', mt: 0.25 }}>
                      All-In Costs: {(c.actualTotalCosts ?? 0).toLocaleString()} → {(c.simulatedTotalCosts ?? 0).toLocaleString()} {c.currency}
                      {(c.deltaCosts ?? 0) !== 0
                        ? ` (${(c.deltaCosts ?? 0) > 0 ? '+' : ''}${(c.deltaCosts ?? 0).toLocaleString()} ${c.currency})`
                        : ''}
                    </Typography>
                  )}
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {/* Actual vs Simulated Cumulative R Equity Curve */}
      {result.equityCurve.length > 1 && (
        <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardContent sx={{ p: 2.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 1.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Actual vs. Simulated Cumulative R Equity Curve
              </Typography>
              <MetricHelp text="Plots your real chronological cumulative R curve (gray) against the simulated cumulative R curve under your custom rules (emerald). Hover any point to inspect trade-by-trade divergence." />
            </Box>
            <Box sx={{ width: '100%', height: 290 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={result.equityCurve} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="simCurveGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={alpha(muiTheme.palette.divider, 0.6)} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}R`} />
                  <ReferenceLine y={0} stroke={muiTheme.palette.divider} strokeDasharray="4 4" />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: muiTheme.palette.background.paper,
                      borderColor: muiTheme.palette.divider,
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                    formatter={(val: any, name: string) => [`${Number(val) >= 0 ? '+' : ''}${val}R`, name]}
                    labelFormatter={(lbl, payload) => {
                      const pt = payload?.[0]?.payload;
                      return pt ? `#${pt.index} · ${lbl} (${pt.symbol})` : lbl;
                    }}
                  />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="actualCumR"
                    name="Actual Cumulative R"
                    stroke="#94a3b8"
                    strokeWidth={2}
                    fill="transparent"
                  />
                  <Area
                    type="monotone"
                    dataKey="simulatedCumR"
                    name="Simulated Rules R"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fill="url(#simCurveGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </CardContent>
        </Card>
      )}

      {/* Consistency & Anti-Single-Trade Repeatability Audit */}
      {result.consistency && (
        <Card
          variant="outlined"
          sx={{
            borderRadius: 2.5,
            borderColor:
              result.consistency.badge === 'CONSISTENT_EDGE'
                ? 'success.main'
                : result.consistency.badge === 'SINGLE_TRADE_SPIKE'
                  ? 'warning.main'
                  : 'divider',
            bgcolor:
              result.consistency.badge === 'CONSISTENT_EDGE'
                ? alpha('#10b981', isDark ? 0.06 : 0.03)
                : result.consistency.badge === 'SINGLE_TRADE_SPIKE'
                  ? alpha('#f59e0b', isDark ? 0.08 : 0.04)
                  : undefined,
          }}
        >
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.25 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  Consistency &amp; Multi-Trade Repeatability Audit
                </Typography>
                <MetricHelp text="Verifies that overall profit is earned consistently across MANY trades, days, and weeks — not carried by 1 lucky trade. All trades remain counted in your real totals." />
                <Chip
                  size="small"
                  color={
                    result.consistency.badge === 'CONSISTENT_EDGE'
                      ? 'success'
                      : result.consistency.badge === 'SINGLE_TRADE_SPIKE'
                        ? 'warning'
                        : result.consistency.badge === 'MODERATE'
                          ? 'info'
                          : 'default'
                  }
                  label={
                    result.consistency.badge === 'CONSISTENT_EDGE'
                      ? `Consistent Edge (${result.consistency.consistencyScore}/100)`
                      : result.consistency.badge === 'SINGLE_TRADE_SPIKE'
                        ? `1-Trade Spike Warning (${result.consistency.consistencyScore}/100)`
                        : `${result.consistency.badge.replace('_', ' ')} (${result.consistency.consistencyScore}/100)`
                  }
                  sx={{ fontWeight: 900, height: 22 }}
                />
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                {result.consistency.summaryReason}
              </Typography>
            </Box>

            <Grid container spacing={1.25}>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Top-1 Trade Share
                    <MetricHelp text="Percentage of this rule's net extra profit coming from its single best trade. Under 50% = healthy spread; over 65% = single-trade dependency." />
                  </Typography>
                  <Typography
                    variant="subtitle1"
                    sx={{
                      fontWeight: 900,
                      color: result.consistency.top1ContributionPercent > 65 ? 'warning.main' : 'success.main',
                    }}
                  >
                    {result.consistency.top1ContributionPercent}%
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Without #1 Trade
                    <MetricHelp text="Background stress test showing what extra gain remains if your single luckiest trade hadn't happened. Positive = real repeatable edge." />
                  </Typography>
                  <Typography
                    variant="subtitle1"
                    sx={{
                      fontWeight: 900,
                      color: result.consistency.exTop1DeltaR > 0 ? 'success.main' : 'warning.main',
                    }}
                  >
                    {result.consistency.exTop1DeltaR >= 0 ? '+' : ''}{result.consistency.exTop1DeltaR}R
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Days Improved
                    <MetricHelp text="Number of distinct trading days where this auto-execution rule beat your actual exits." />
                  </Typography>
                  <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                    {result.consistency.daysImproved}/{result.consistency.daysEvaluated} ({result.consistency.daysImprovedPercent}%)
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Weeks Improved
                    <MetricHelp text="Number of separate calendar weeks where this rule beat your actual results." />
                  </Typography>
                  <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                    {result.consistency.weeksImproved}/{result.consistency.weeksEvaluated} ({result.consistency.weeksImprovedPercent}%)
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Curve Smoothness
                    <MetricHelp text="Equity curve linearity (R² from 0-100%). Higher means steady stair-step compounding instead of flat periods with 1 giant jump." />
                  </Typography>
                  <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                    {result.consistency.equitySmoothnessPercent}%
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                <Box sx={{ p: 1.15, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                    Repeatability Prob
                    <MetricHelp text="300-run bootstrap resampling probability that this rule continues beating your actual trading over future trade sequences. 70%+ indicates reliable edge." />
                  </Typography>
                  <Typography
                    variant="subtitle1"
                    sx={{
                      fontWeight: 900,
                      color: result.consistency.bootstrapBeatActualPercent >= 65 ? 'success.main' : 'warning.main',
                    }}
                  >
                    {result.consistency.bootstrapBeatActualPercent}%
                  </Typography>
                </Box>
              </Grid>
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* Interactive Dimensional Drill-Down (By Symbol / By Direction / By Day) */}
      {((result.bySymbol?.length || 0) > 0 || (result.byDirection?.length || 0) > 0) && (
        <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
          <CardContent sx={{ p: 2.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Dimensional Drill-Down Analysis
                </Typography>
                <MetricHelp text="Click any Symbol, Direction (LONG/SHORT), or Trading Day row to filter the Trade-by-Trade Calculation Proof table below to those exact trades." />
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={drillTab}
                onChange={(_, v) => v && setDrillTab(v)}
              >
                <ToggleButton value="SYMBOL" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>
                  By Symbol ({result.bySymbol?.length || 0})
                </ToggleButton>
                <ToggleButton value="DIRECTION" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>
                  By Direction ({result.byDirection?.length || 0})
                </ToggleButton>
                <ToggleButton value="DATE" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>
                  By Day ({result.byDate?.length || 0})
                </ToggleButton>
              </ToggleButtonGroup>
            </Box>

            <TableContainer sx={{ maxHeight: 240, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 800 }}>{drillTab === 'SYMBOL' ? 'Symbol' : drillTab === 'DIRECTION' ? 'Direction' : 'Trading Day'}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800 }}>Trades</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800 }}>Win Rate Shift</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800 }}>Actual → Sim R</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800 }}>Delta R</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800 }}>Per-Currency Money Impact</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {activeBuckets.map((b) => {
                    const selected = activeDrill?.type === drillTab && activeDrill.key === b.key;
                    const moneyStr = b.byCurrency
                      .map((c) => {
                        const sym = c.currency === 'INR' ? '₹' : c.currency === 'USD' ? '$' : `${c.currency} `;
                        const sgn = c.deltaPnL >= 0 ? '+' : '-';
                        return `${sym}${c.actualNetPnL.toLocaleString()} → ${sym}${c.simulatedNetPnL.toLocaleString()} (${sgn}${sym}${Math.abs(c.deltaPnL).toLocaleString()})`;
                      })
                      .join(' · ');
                    return (
                      <TableRow
                        key={b.key}
                        hover
                        selected={selected}
                        onClick={() =>
                          setActiveDrill(selected ? null : { type: drillTab, key: b.key })
                        }
                        sx={{ cursor: 'pointer' }}
                      >
                        <TableCell sx={{ fontWeight: 800, fontSize: '0.75rem' }}>
                          {b.label} {selected ? '✓' : ''}
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem' }}>
                          {b.tradesCount} ({b.candleReplayedCount} OHLC)
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem' }}>
                          {b.actualWinRate}% → {b.simulatedWinRate}%
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem', fontFamily: 'monospace' }}>
                          {b.actualTotalR >= 0 ? '+' : ''}{b.actualTotalR}R → {b.simulatedTotalR >= 0 ? '+' : ''}{b.simulatedTotalR}R
                        </TableCell>
                        <TableCell
                          align="right"
                          sx={{
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            fontFamily: 'monospace',
                            color: b.deltaR > 0 ? 'success.main' : b.deltaR < 0 ? 'error.main' : 'text.secondary',
                          }}
                        >
                          {b.deltaR >= 0 ? '+' : ''}{b.deltaR}R
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.73rem', fontFamily: 'monospace', fontWeight: 700 }}>
                          {moneyStr}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}

      {/* Expandable Trade-by-Trade Formula Proof Table */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 2.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25, mb: 1.75 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Trade-by-Trade Exact Calculation Proof ({filteredRows.length})
              </Typography>
              <MetricHelp text="Click any trade row to expand the full mathematical proof: Entry, SL, 1R distance, 1R monetary unit, and every partial/stop/runner tranche calculation." />
              {activeDrill && (
                <Chip
                  size="small"
                  color="secondary"
                  label={`Drill-Down: ${activeDrill.type} = ${activeDrill.key}`}
                  onDelete={() => setActiveDrill(null)}
                  sx={{ fontWeight: 800, height: 22 }}
                />
              )}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <TextField
                size="small"
                placeholder="Filter symbol..."
                value={symbolSearch}
                onChange={(e) => setSymbolSearch(e.target.value)}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchRounded sx={{ fontSize: 16 }} />
                      </InputAdornment>
                    ),
                  },
                }}
                sx={{ width: 160 }}
              />
              <ToggleButtonGroup
                size="small"
                exclusive
                value={filterMode}
                onChange={(_, v) => v && setFilterMode(v)}
              >
                <ToggleButton value="ALL" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>All</ToggleButton>
                <ToggleButton value="IMPROVED" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>Improved</ToggleButton>
                <ToggleButton value="HURT" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>Reduced</ToggleButton>
                <ToggleButton value="CANDLES" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>Exact Candles</ToggleButton>
                <ToggleButton value="MFE" sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}>MFE Est.</ToggleButton>
              </ToggleButtonGroup>
            </Box>
          </Box>

          <TableContainer sx={{ maxHeight: 520, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell width={36} />
                  <TableCell>Date</TableCell>
                  <TableCell>Symbol</TableCell>
                  <TableCell>
                    Replay Method
                    <MetricHelp text="Blue badge = exact bar-by-bar OHLC candle replay (shows resolution & bar count). Outlined = MFE estimate fallback when candle history isn't stored yet." />
                  </TableCell>
                  <TableCell align="right">Peak MFE</TableCell>
                  <TableCell align="right">Actual R</TableCell>
                  <TableCell align="right">Simulated R</TableCell>
                  <TableCell align="right">Delta (R &amp; Money)</TableCell>
                  <TableCell>Formula Summary</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredRows.map((row: IAutoExecutionSimulationTradeRow) => {
                  const isOpen = expandedTradeId === row.tradeId;
                  return (
                    <React.Fragment key={row.tradeId}>
                      <TableRow
                        hover
                        onClick={() => setExpandedTradeId(isOpen ? null : row.tradeId)}
                        sx={{ cursor: 'pointer' }}
                      >
                        <TableCell>
                          <IconButton size="small">
                            {isOpen ? <KeyboardArrowUpRounded fontSize="small" /> : <KeyboardArrowDownRounded fontSize="small" />}
                          </IconButton>
                        </TableCell>
                        <TableCell sx={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>{row.date}</TableCell>
                        <TableCell sx={{ fontSize: '0.75rem', fontWeight: 800, whiteSpace: 'nowrap' }}>
                          <Link
                            component={RouterLink}
                            to={`/trades/${row.tradeId}`}
                            underline="hover"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {row.symbol}
                          </Link>
                          {row.direction && (
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                              {row.direction}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                            <Tooltip
                              title={
                                row.replayMethod === 'CANDLE_REPLAY'
                                  ? 'Click to open interactive OHLC Trade Replay Chart (Entry, SL, Manual Exit & Shadow fills)'
                                  : 'MFE estimate fallback (no stored OHLC candles yet)'
                              }
                              arrow
                            >
                              <Chip
                                size="small"
                                clickable={row.replayMethod === 'CANDLE_REPLAY'}
                                onClick={(e) => {
                                  if (row.replayMethod !== 'CANDLE_REPLAY') return;
                                  e.stopPropagation();
                                  setReplayChartTrade(row);
                                }}
                                icon={row.replayMethod === 'CANDLE_REPLAY' ? <CandlestickChartRounded sx={{ fontSize: '13px !important' }} /> : undefined}
                                label={
                                  row.replayMethod === 'CANDLE_REPLAY'
                                    ? `${row.candleResolution || '1'}m (${row.candleCount || 0}) · Chart`
                                    : 'MFE Est.'
                                }
                                color={row.replayMethod === 'CANDLE_REPLAY' ? 'primary' : 'default'}
                                variant={row.replayMethod === 'CANDLE_REPLAY' ? 'filled' : 'outlined'}
                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700 }}
                              />
                            </Tooltip>
                            {row.marketRegime && (
                              <Chip
                                size="small"
                                variant="outlined"
                                label={row.marketRegime.replace('_', ' ')}
                                sx={{ height: 18, fontSize: '0.58rem', fontWeight: 700 }}
                              />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem' }}>+{row.peakMfeR}R</TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>
                          {row.actualR >= 0 ? '+' : ''}{row.actualR}R
                        </TableCell>
                        <TableCell align="right" sx={{ fontSize: '0.74rem', fontWeight: 800, whiteSpace: 'nowrap' }}>
                          {row.simulatedR >= 0 ? '+' : ''}{row.simulatedR}R
                        </TableCell>
                        <TableCell
                          align="right"
                          sx={{
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            whiteSpace: 'nowrap',
                            color: row.deltaR > 0 ? 'success.main' : row.deltaR < 0 ? 'error.main' : 'text.secondary',
                          }}
                        >
                          {row.deltaR >= 0 ? '+' : ''}{row.deltaR}R ({row.deltaPnL >= 0 ? '+' : ''}{row.deltaPnL.toLocaleString()} {row.currency})
                        </TableCell>
                        <TableCell sx={{ fontSize: '0.7rem', color: 'text.secondary', maxWidth: 280 }}>
                          {row.formulaSummary}
                        </TableCell>
                      </TableRow>

                      {/* Expanded Exact Mathematical Breakdown Drawer */}
                      <TableRow>
                        <TableCell colSpan={9} sx={{ py: 0, borderBottom: isOpen ? undefined : 'none' }}>
                          <Collapse in={isOpen} timeout="auto" unmountOnExit>
                            <Box
                              sx={{
                                m: 1.25,
                                p: 1.75,
                                borderRadius: 2,
                                bgcolor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
                                border: '1px solid',
                                borderColor: 'divider',
                              }}
                            >
                              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 1.25 }}>
                                <Typography variant="caption">
                                  <strong>Entry:</strong> {row.entryPrice ?? '—'}
                                </Typography>
                                <Typography variant="caption">
                                  <strong>Initial SL:</strong> {row.initialStopLoss ?? '—'}
                                </Typography>
                                <Typography variant="caption">
                                  <strong>Actual Exit:</strong> {row.exitPrice ?? '—'}
                                </Typography>
                                <Typography variant="caption">
                                  <strong>1R Price Distance:</strong> {row.riskDistancePoints ?? '—'} pts
                                </Typography>
                                <Typography variant="caption">
                                  <strong>1R Monetary Unit:</strong> {row.riskUnitMoney?.toLocaleString() ?? '—'} {row.currency}
                                </Typography>
                                <Typography variant="caption">
                                  <strong>Slippage Friction:</strong> -{row.estimatedFrictionR ?? 0}R
                                </Typography>
                                {typeof row.simulatedGrossPnL === 'number' && (
                                  <Typography variant="caption">
                                    <strong>Sim Gross P&amp;L:</strong> {row.simulatedGrossPnL >= 0 ? '+' : ''}{row.simulatedGrossPnL.toLocaleString()} {row.currency}
                                  </Typography>
                                )}
                                {((row.actualTotalCosts ?? 0) > 0 || (row.simulatedTotalCosts ?? 0) > 0) && (
                                  <Typography variant="caption" color="warning.main">
                                    <strong>All-In Costs ({row.exitOrdersCount ?? row.tranches.length} exit order{(row.exitOrdersCount ?? row.tranches.length) === 1 ? '' : 's'}):</strong>{' '}
                                    {(row.actualTotalCosts ?? 0).toLocaleString()} → {(row.simulatedTotalCosts ?? 0).toLocaleString()} {row.currency}
                                  </Typography>
                                )}
                              </Box>

                              <Typography variant="caption" sx={{ fontWeight: 800, display: 'block', mb: 0.75 }}>
                                Tranche-by-Tranche Net P&amp;L &amp; Cost Proof:
                              </Typography>
                              <Table size="small">
                                <TableHead>
                                  <TableRow>
                                    <TableCell>Tranche / Rule Trigger</TableCell>
                                    <TableCell align="right">Weight</TableCell>
                                    <TableCell align="right">Trigger Price</TableCell>
                                    <TableCell align="right">Raw Exit R</TableCell>
                                    <TableCell align="right">Slippage</TableCell>
                                    <TableCell align="right">Gross P&amp;L</TableCell>
                                    <TableCell align="right">Costs</TableCell>
                                    <TableCell align="right">Net P&amp;L</TableCell>
                                    <TableCell align="right">Net R</TableCell>
                                    <TableCell>Candle Time (UTC)</TableCell>
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {(row.tranches || []).map((tr, idx) => (
                                    <TableRow key={idx}>
                                      <TableCell sx={{ fontSize: '0.72rem', fontWeight: 700 }}>{tr.label}</TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem' }}>{tr.weightPercent}%</TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem' }}>{tr.price ?? '—'}</TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem' }}>
                                        {tr.exitR >= 0 ? '+' : ''}{tr.exitR}R
                                      </TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem', color: 'warning.main' }}>
                                        {tr.frictionR > 0 ? `-${tr.frictionR}R` : '0R'}
                                      </TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem' }}>
                                        {typeof tr.grossPnL === 'number'
                                          ? `${tr.grossPnL >= 0 ? '+' : ''}${tr.grossPnL.toLocaleString()}`
                                          : '—'}
                                      </TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem', color: 'warning.main' }}>
                                        {typeof tr.costMoney === 'number' && tr.costMoney > 0
                                          ? `-${tr.costMoney.toLocaleString()}`
                                          : '0'}
                                      </TableCell>
                                      <TableCell
                                        align="right"
                                        sx={{
                                          fontSize: '0.72rem',
                                          fontWeight: 800,
                                          color: (tr.netPnL ?? 0) >= 0 ? 'success.main' : 'error.main',
                                        }}
                                      >
                                        {typeof tr.netPnL === 'number'
                                          ? `${tr.netPnL >= 0 ? '+' : ''}${tr.netPnL.toLocaleString()}`
                                          : '—'}
                                      </TableCell>
                                      <TableCell align="right" sx={{ fontSize: '0.72rem', fontWeight: 800 }}>
                                        {tr.contributionR >= 0 ? '+' : ''}{tr.contributionR}R
                                      </TableCell>
                                      <TableCell sx={{ fontSize: '0.7rem', color: 'text.secondary' }}>
                                        {tr.timestamp ? tr.timestamp.replace('T', ' ').slice(0, 19) : '—'}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>

                              <Box sx={{ mt: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                                <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                                  Formula: {row.formulaSummary}
                                </Typography>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                                    Money Proof: Actual {row.actualPnL >= 0 ? '+' : ''}{row.actualPnL.toLocaleString()} {row.currency} → Sim {row.simulatedPnL >= 0 ? '+' : ''}{row.simulatedPnL.toLocaleString()} {row.currency} (Δ {row.deltaPnL >= 0 ? '+' : ''}{row.deltaPnL.toLocaleString()} {row.currency})
                                  </Typography>
                                  <Link
                                    component={RouterLink}
                                    to={`/trades/${row.tradeId}`}
                                    underline="hover"
                                    sx={{ fontSize: '0.74rem', fontWeight: 800 }}
                                  >
                                    Open Trade Chart →
                                  </Link>
                                </Box>
                              </Box>
                            </Box>
                          </Collapse>
                        </TableCell>
                      </TableRow>
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

      <TradeReplayChartDialog
        open={Boolean(replayChartTrade)}
        onClose={() => setReplayChartTrade(null)}
        trade={replayChartTrade}
      />
    </Box>
  );
}
