import React, { useState } from 'react';
import {
  Box,
  Card,
  CardContent,
  Chip,
  Grid,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import CalendarMonthRounded from '@mui/icons-material/CalendarMonthRounded';
import WhatshotRounded from '@mui/icons-material/WhatshotRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import type {
  EdgeFreshnessBadge,
  IAutoExecutionDrilldownBucket,
  IAutoExecutionPeriodBestRow,
  IAutoExecutionPeriodTelemetry,
  IAutoExecutionSimulationCurrencyBreakdown,
} from '@tradevault/shared';

function fmtCurrMoney(list?: IAutoExecutionSimulationCurrencyBreakdown[], field: 'actualNetPnL' | 'simulatedNetPnL' | 'deltaPnL' = 'simulatedNetPnL'): string {
  if (!list || list.length === 0) return '—';
  return list
    .map((b) => {
      const val = b[field];
      const sym = b.currency === 'INR' ? '₹' : b.currency === 'USD' ? '$' : `${b.currency} `;
      return `${val >= 0 ? '+' : '-'}${sym}${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    })
    .join(' · ');
}

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

export function FreshnessChip({
  freshness,
  label,
  reason,
}: {
  freshness?: EdgeFreshnessBadge;
  label?: string;
  reason?: string;
}) {
  if (!freshness) return null;
  const color =
    freshness === 'HOT_NOW'
      ? 'success'
      : freshness === 'STEADY'
        ? 'info'
        : freshness === 'RECENT_SURGE'
          ? 'secondary'
          : freshness === 'COOLING'
            ? 'warning'
            : 'default';

  const icon =
    freshness === 'HOT_NOW' ? (
      <WhatshotRounded sx={{ fontSize: 14 }} />
    ) : freshness === 'STEADY' ? (
      <CheckCircleRounded sx={{ fontSize: 14 }} />
    ) : freshness === 'RECENT_SURGE' ? (
      <BoltRounded sx={{ fontSize: 14 }} />
    ) : (
      <WarningAmberRounded sx={{ fontSize: 14 }} />
    );

  const chip = (
    <Chip
      size="small"
      color={color}
      icon={icon}
      label={label || freshness}
      sx={{ fontWeight: 900, fontSize: '0.68rem', height: 22 }}
    />
  );

  return reason ? (
    <Tooltip title={reason} arrow placement="top">
      {chip}
    </Tooltip>
  ) : (
    chip
  );
}

/**
 * Cross-Scenario "Best Scenario By Period" Regime Map (By Month / By Week / By Day)
 */
export function BestByPeriodCard({
  bestByPeriod,
  overallBestName,
}: {
  bestByPeriod?: {
    byMonth: IAutoExecutionPeriodBestRow[];
    byWeek: IAutoExecutionPeriodBestRow[];
    byDay: IAutoExecutionPeriodBestRow[];
  };
  overallBestName: string;
}) {
  const [granularity, setGranularity] = useState<'MONTH' | 'WEEK' | 'DAY'>('WEEK');

  if (!bestByPeriod) return null;
  const rows =
    granularity === 'MONTH'
      ? bestByPeriod.byMonth
      : granularity === 'WEEK'
        ? bestByPeriod.byWeek
        : bestByPeriod.byDay;

  if (bestByPeriod.byMonth.length === 0 && bestByPeriod.byWeek.length === 0 && bestByPeriod.byDay.length === 0) {
    return null;
  }

  return (
    <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
      <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            <CalendarMonthRounded sx={{ color: 'info.main', fontSize: 20 }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
              Best Scenario By Period (Regime Consistency Map)
            </Typography>
            <Chip
              size="small"
              variant="outlined"
              color="info"
              label={`Overall #1: ${overallBestName}`}
              sx={{ fontWeight: 700, fontSize: '0.68rem', height: 21 }}
            />
          </Box>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={granularity}
            onChange={(_, v) => v && setGranularity(v)}
            sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 800, px: 1.5, py: 0.35, fontSize: '0.72rem' } }}
          >
            <ToggleButton value="MONTH">By Month ({bestByPeriod.byMonth.length})</ToggleButton>
            <ToggleButton value="WEEK">By Week ({bestByPeriod.byWeek.length})</ToggleButton>
            <ToggleButton value="DAY">By Day ({bestByPeriod.byDay.length})</ToggleButton>
          </ToggleButtonGroup>
        </Box>

        <Typography variant="caption" color="text.secondary">
          Compares every period&apos;s #1 winning rule side-by-side against your Overall #1 rule so you can spot whether one rule works across all weeks/months or if the market shifted regimes recently.
        </Typography>

        <TableContainer sx={{ maxHeight: 360 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 800 }}>Period</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Trades</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Actual P&amp;L</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Best Scenario For This Period</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Period Best Sim</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Overall #1 In Period</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => {
                const ovDelta =
                  r.isSingleCurrency && r.overallBestByCurrency.length === 1
                    ? r.overallBestByCurrency[0].deltaPnL
                    : r.overallBestDeltaR;
                const ovBeat = ovDelta > 0.01;
                return (
                  <TableRow key={r.periodKey} hover>
                    <TableCell sx={{ fontWeight: 800, fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                      {r.periodLabel}
                    </TableCell>
                    <TableCell align="right" sx={{ fontSize: '0.76rem' }}>
                      {r.tradesCount}
                    </TableCell>
                    <TableCell align="right" sx={{ fontSize: '0.76rem', fontFamily: 'monospace' }}>
                      {r.isSingleCurrency ? fmtCurrMoney(r.actualByCurrency, 'actualNetPnL') : fmtR(r.actualTotalR)}
                    </TableCell>
                    <TableCell sx={{ fontSize: '0.76rem' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        <Tooltip title={r.bestRuleSummary} arrow>
                          <Typography variant="caption" sx={{ fontWeight: 800, cursor: 'pointer' }}>
                            {r.bestScenarioName}
                          </Typography>
                        </Tooltip>
                        {r.overallMatchesBest && (
                          <Chip size="small" color="success" label="#1 Match" sx={{ height: 17, fontSize: '0.6rem', fontWeight: 900 }} />
                        )}
                      </Box>
                    </TableCell>
                    <TableCell align="right" sx={{ fontSize: '0.76rem', fontFamily: 'monospace', fontWeight: 800, color: 'success.main' }}>
                      {r.isSingleCurrency ? fmtCurrMoney(r.bestByCurrency, 'simulatedNetPnL') : fmtR(r.bestSimulatedR)}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: '0.76rem',
                        fontFamily: 'monospace',
                        fontWeight: 800,
                        color: ovBeat ? 'success.main' : ovDelta < -0.01 ? 'warning.main' : 'text.secondary',
                      }}
                    >
                      {r.isSingleCurrency ? fmtCurrMoney(r.overallBestByCurrency, 'simulatedNetPnL') : fmtR(r.overallBestSimulatedR)}{' '}
                      <Typography component="span" variant="caption" color="text.secondary">
                        ({r.isSingleCurrency ? fmtCurrMoney(r.overallBestByCurrency, 'deltaPnL') : fmtR(r.overallBestDeltaR)})
                      </Typography>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </Card>
  );
}

/**
 * Per-Scenario Interactive Period Breakdown (Recent Rolling Windows + Daily / Weekly / Monthly Table)
 */
export function ScenarioPeriodBreakdownView({
  telemetry,
  byDate,
}: {
  telemetry?: IAutoExecutionPeriodTelemetry;
  byDate?: IAutoExecutionDrilldownBucket[];
}) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const [periodTab, setPeriodTab] = useState<'MONTH' | 'WEEK' | 'DAY'>('WEEK');

  if (!telemetry) return null;

  const tableRows: IAutoExecutionDrilldownBucket[] =
    periodTab === 'MONTH'
      ? telemetry.byMonth
      : periodTab === 'WEEK'
        ? telemetry.byWeek
        : byDate || [];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Edge Freshness Banner */}
      <Box
        sx={{
          p: 1.5,
          borderRadius: 2,
          border: '1px solid',
          borderColor:
            telemetry.freshness === 'HOT_NOW'
              ? alpha('#10B981', 0.45)
              : telemetry.freshness === 'COOLING'
                ? alpha('#F59E0B', 0.45)
                : 'divider',
          bgcolor:
            telemetry.freshness === 'HOT_NOW'
              ? alpha('#10B981', isDark ? 0.1 : 0.05)
              : telemetry.freshness === 'COOLING'
                ? alpha('#F59E0B', isDark ? 0.1 : 0.05)
                : 'action.hover',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <FreshnessChip
            freshness={telemetry.freshness}
            label={telemetry.freshnessLabel}
            reason={telemetry.freshnessReason}
          />
          <Typography variant="caption" sx={{ fontWeight: 700 }}>
            {telemetry.freshnessReason}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
          <Chip
            size="small"
            variant="outlined"
            label={`Days Won: ${telemetry.daysImproved}/${telemetry.daysEvaluated} (${telemetry.daysImprovedPercent}%)`}
            sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={`Weeks Won: ${telemetry.weeksImproved}/${telemetry.weeksEvaluated} (${telemetry.weeksImprovedPercent}%)`}
            sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={`Months Won: ${telemetry.monthsImproved}/${telemetry.monthsEvaluated} (${telemetry.monthsImprovedPercent}%)`}
            sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
          />
          {telemetry.redDaysTurnedGreen > 0 && (
            <Chip
              size="small"
              color="success"
              variant="outlined"
              label={`Red→Green Days: +${telemetry.redDaysTurnedGreen}`}
              sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
            />
          )}
        </Box>
      </Box>

      {/* Rolling Recent Windows Strip (7D / 14D / 30D / 90D / All Time) */}
      <Grid container spacing={1.25}>
        {telemetry.recentWindows.map((w) => {
          const isSingle = w.byCurrency.length === 1;
          return (
            <Grid key={w.windowKey} size={{ xs: 6, sm: 4, md: 2.4 }}>
              <Box
                sx={{
                  p: 1.25,
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: w.tradesCount === 0 ? 'divider' : w.beatsActual ? alpha('#10B981', 0.45) : alpha('#F59E0B', 0.35),
                  bgcolor:
                    w.tradesCount === 0
                      ? 'background.paper'
                      : w.beatsActual
                        ? alpha('#10B981', isDark ? 0.09 : 0.04)
                        : alpha('#F59E0B', isDark ? 0.06 : 0.03),
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 0.35,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="caption" sx={{ fontWeight: 900, textTransform: 'uppercase' }}>
                    {w.label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                    {w.tradesCount}t
                  </Typography>
                </Box>
                <Typography
                  variant="subtitle2"
                  sx={{
                    fontWeight: 900,
                    fontFamily: 'monospace',
                    color: w.beatsActual ? 'success.main' : 'text.primary',
                  }}
                >
                  {w.tradesCount === 0
                    ? '—'
                    : isSingle
                      ? fmtCurrMoney(w.byCurrency, 'simulatedNetPnL')
                      : fmtR(w.simulatedTotalR)}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 800,
                    fontSize: '0.68rem',
                    color: w.beatsActual ? 'success.main' : 'text.secondary',
                  }}
                >
                  {w.tradesCount === 0
                    ? 'No trades'
                    : `Δ ${isSingle ? fmtCurrMoney(w.byCurrency, 'deltaPnL') : fmtR(w.deltaR)} · WR ${w.simulatedWinRate}%`}
                </Typography>
              </Box>
            </Grid>
          );
        })}
      </Grid>

      {/* Switchable Monthly / Weekly / Daily Table */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
          Period-by-Period Proof Table
        </Typography>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={periodTab}
          onChange={(_, v) => v && setPeriodTab(v)}
          sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 800, px: 1.5, py: 0.3, fontSize: '0.72rem' } }}
        >
          <ToggleButton value="MONTH">Monthly ({telemetry.byMonth.length})</ToggleButton>
          <ToggleButton value="WEEK">Weekly ({telemetry.byWeek.length})</ToggleButton>
          <ToggleButton value="DAY">Daily ({byDate?.length || 0})</ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <TableContainer sx={{ maxHeight: 340 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 800 }}>Period</TableCell>
              <TableCell align="right" sx={{ fontWeight: 800 }}>Trades</TableCell>
              <TableCell align="right" sx={{ fontWeight: 800 }}>Actual</TableCell>
              <TableCell align="right" sx={{ fontWeight: 800 }}>Simulated</TableCell>
              <TableCell align="right" sx={{ fontWeight: 800 }}>Delta</TableCell>
              <TableCell align="right" sx={{ fontWeight: 800 }}>Win Rate</TableCell>
              <TableCell align="center" sx={{ fontWeight: 800 }}>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {tableRows.map((row) => {
              const isSingle = row.byCurrency.length === 1;
              const deltaNum = isSingle ? row.byCurrency[0].deltaPnL : row.deltaR;
              const beat = deltaNum > 0.01;
              const hurt = deltaNum < -0.01;
              return (
                <TableRow key={row.key} hover>
                  <TableCell sx={{ fontWeight: 800, fontSize: '0.76rem' }}>{row.label}</TableCell>
                  <TableCell align="right" sx={{ fontSize: '0.75rem' }}>{row.tradesCount}</TableCell>
                  <TableCell align="right" sx={{ fontSize: '0.75rem', fontFamily: 'monospace' }}>
                    {isSingle ? fmtCurrMoney(row.byCurrency, 'actualNetPnL') : fmtR(row.actualTotalR)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontSize: '0.75rem', fontFamily: 'monospace', fontWeight: 800 }}>
                    {isSingle ? fmtCurrMoney(row.byCurrency, 'simulatedNetPnL') : fmtR(row.simulatedTotalR)}
                  </TableCell>
                  <TableCell
                    align="right"
                    sx={{
                      fontSize: '0.75rem',
                      fontFamily: 'monospace',
                      fontWeight: 900,
                      color: beat ? 'success.main' : hurt ? 'error.main' : 'text.secondary',
                    }}
                  >
                    {isSingle ? fmtCurrMoney(row.byCurrency, 'deltaPnL') : fmtR(row.deltaR)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontSize: '0.74rem' }}>
                    {row.actualWinRate}% → <strong>{row.simulatedWinRate}%</strong>
                  </TableCell>
                  <TableCell align="center">
                    <Chip
                      size="small"
                      color={beat ? 'success' : hurt ? 'warning' : 'default'}
                      label={beat ? 'Beat Actual ✓' : hurt ? 'Lagged' : 'Flat'}
                      sx={{ height: 20, fontSize: '0.64rem', fontWeight: 800 }}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
