import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CompareArrowsRounded from '@mui/icons-material/CompareArrowsRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  IAutoExecutionOptimizerCandidate,
  IAutoExecutionSimulationInput,
  IAutoExecutionSimulationResult,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { FreshnessChip } from './PeriodRegimePanel.js';

interface Props {
  open: boolean;
  onClose: () => void;
  pinnedScenarios: IAutoExecutionOptimizerCandidate[];
  accountId: string;
  symbol?: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  startDate: string;
  endDate: string;
  onRemovePinned: (id: string) => void;
  onApplyLive: (rules: IAutoExecutionSimulationInput, name: string) => void;
  onStartShadowTest?: (cand: IAutoExecutionOptimizerCandidate) => void;
  isScenarioShadowing?: (cand: IAutoExecutionOptimizerCandidate) => boolean;
  applyingName?: string | null;
}

const SERIES_COLORS = ['#10b981', '#8b5cf6', '#f59e0b'];

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

function fmtMoney(cand: IAutoExecutionOptimizerCandidate): string {
  if (!cand.byCurrency || cand.byCurrency.length === 0) return '—';
  return cand.byCurrency
    .map((b) => {
      const sym = b.currency === 'INR' ? '₹' : b.currency === 'USD' ? '$' : `${b.currency} `;
      const sign = b.simulatedNetPnL >= 0 ? '+' : '-';
      return `${sign}${sym}${Math.abs(b.simulatedNetPnL).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    })
    .join(' · ');
}

export function ScenarioComparatorDialog({
  open,
  onClose,
  pinnedScenarios,
  accountId,
  symbol,
  direction,
  session,
  startDate,
  endDate,
  onRemovePinned,
  onApplyLive,
  onStartShadowTest,
  isScenarioShadowing,
  applyingName,
}: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [simMap, setSimMap] = useState<Record<string, IAutoExecutionSimulationResult>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || pinnedScenarios.length === 0) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all(
      pinnedScenarios.map(async (cand) => {
        const res = await api.autoExecution.simulate({
          ...cand.rules,
          accountId: accountId !== 'ALL' ? accountId : undefined,
          symbol: symbol && symbol !== 'ALL' ? symbol : undefined,
          direction: direction && direction !== 'ALL' ? direction : undefined,
          session: session && session !== 'ALL' ? session : undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        });
        return [cand.id, res] as const;
      })
    )
      .then((entries) => {
        if (cancelled) return;
        const next: Record<string, IAutoExecutionSimulationResult> = {};
        for (const [id, res] of entries) next[id] = res;
        setSimMap(next);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Failed to load equity curves for pinned scenarios.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, pinnedScenarios, accountId, symbol, direction, session, startDate, endDate]);

  const chartData = useMemo(() => {
    const first = pinnedScenarios[0] ? simMap[pinnedScenarios[0].id] : undefined;
    if (!first || !first.equityCurve?.length) return [];

    return first.equityCurve.map((pt, idx) => {
      const row: Record<string, string | number> = {
        index: pt.index,
        date: pt.date,
        actualR: Number(pt.actualCumR.toFixed(2)),
      };
      pinnedScenarios.forEach((cand, cIdx) => {
        const sim = simMap[cand.id];
        const sPt = sim?.equityCurve?.[idx];
        if (sPt) {
          row[`s${cIdx}`] = Number(sPt.simulatedCumR.toFixed(2));
        }
      });
      return row;
    });
  }, [pinnedScenarios, simMap]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <CompareArrowsRounded color="secondary" />
          <Typography variant="h6" sx={{ fontWeight: 900 }}>
            Side-by-Side Scenario Comparator ({pinnedScenarios.length} Pinned vs. Actual)
          </Typography>
          {symbol && symbol !== 'ALL' && (
            <Chip size="small" color="info" label={`Symbol: ${symbol}`} sx={{ fontWeight: 800 }} />
          )}
          {direction && direction !== 'ALL' && (
            <Chip size="small" color="primary" label={`Direction: ${direction}`} sx={{ fontWeight: 800 }} />
          )}
          {session && session !== 'ALL' && (
            <Chip size="small" color="warning" label={`Session: ${session}`} sx={{ fontWeight: 800 }} />
          )}
        </Box>
        <IconButton size="small" onClick={onClose}>
          <CloseRounded />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
        {pinnedScenarios.length === 0 ? (
          <Alert severity="info">Pin up to 3 scenarios from the Auto-Scan Leaderboard to compare their equity curves side-by-side.</Alert>
        ) : (
          <>
            {/* Equity Curve Overlay Chart */}
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                borderRadius: 2.5,
                bgcolor: isDark ? alpha('#0f172a', 0.4) : alpha('#f8fafc', 0.7),
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.25, flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  Cumulative Equity Curve Overlay (R-Multiple)
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                  {pinnedScenarios.map((cand, idx) => (
                    <Chip
                      key={cand.id}
                      size="small"
                      label={`${String.fromCharCode(65 + idx)}: ${cand.name}`}
                      onDelete={() => onRemovePinned(cand.id)}
                      sx={{
                        fontWeight: 800,
                        fontSize: '0.7rem',
                        borderColor: SERIES_COLORS[idx % SERIES_COLORS.length],
                        color: SERIES_COLORS[idx % SERIES_COLORS.length],
                      }}
                      variant="outlined"
                    />
                  ))}
                </Box>
              </Box>

              {loading ? (
                <Box sx={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.5 }}>
                  <CircularProgress size={22} color="secondary" />
                  <Typography variant="body2" color="text.secondary">
                    Replaying exact OHLC equity curves for {pinnedScenarios.length} pinned scenario(s)...
                  </Typography>
                </Box>
              ) : error ? (
                <Alert severity="error">{error}</Alert>
              ) : chartData.length > 0 ? (
                <Box sx={{ width: '100%', height: 320 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={alpha(muiTheme.palette.text.secondary, 0.18)} />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}R`} />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: muiTheme.palette.background.paper,
                          borderColor: muiTheme.palette.divider,
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line
                        type="monotone"
                        dataKey="actualR"
                        name="Actual Manual Trading"
                        stroke="#94a3b8"
                        strokeWidth={2}
                        strokeDasharray="5 5"
                        dot={false}
                      />
                      {pinnedScenarios.map((cand, idx) => (
                        <Line
                          key={cand.id}
                          type="monotone"
                          dataKey={`s${idx}`}
                          name={`${String.fromCharCode(65 + idx)}: ${cand.name}`}
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          strokeWidth={2.5}
                          dot={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </Box>
              ) : (
                <Alert severity="info">No trades available in this scope to plot an equity curve.</Alert>
              )}
            </Paper>

            {/* Side-by-Side Metrics Matrix */}
            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2.5 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 900 }}>Scenario</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>Net R</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>vs Actual</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>Money</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>WR / PF</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>Max DD</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 900 }}>Consistency &amp; Freshness</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 900 }}>Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pinnedScenarios.map((cand, idx) => {
                    const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                    const sim = simMap[cand.id];
                    return (
                      <TableRow key={cand.id} hover>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
                            <Box>
                              <Typography variant="caption" sx={{ fontWeight: 900, display: 'block' }}>
                                {String.fromCharCode(65 + idx)}: {cand.name}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.67rem' }}>
                                {cand.ruleSummary}
                              </Typography>
                            </Box>
                          </Box>
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 900, color: cand.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}>
                          {fmtR(cand.simulatedTotalR)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800, color: cand.deltaR >= 0 ? 'success.main' : 'error.main' }}>
                          {fmtR(cand.deltaR)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.75rem' }}>
                          {fmtMoney(cand)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>
                          {cand.simulatedWinRate}% / {cand.simulatedProfitFactor}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>
                          {cand.simulatedMaxDrawdownR}R
                        </TableCell>
                        <TableCell align="center">
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                            {cand.consistency && (
                              <Chip
                                size="small"
                                label={`Score ${cand.consistency.consistencyScore}`}
                                color={cand.consistency.badge === 'CONSISTENT_EDGE' ? 'success' : 'default'}
                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 800 }}
                              />
                            )}
                            {(sim?.periodTelemetry || cand.periodTelemetry) && (
                              <FreshnessChip
                                freshness={(sim?.periodTelemetry || cand.periodTelemetry)!.freshness}
                                label={(sim?.periodTelemetry || cand.periodTelemetry)!.freshnessLabel}
                                reason={(sim?.periodTelemetry || cand.periodTelemetry)!.freshnessReason}
                              />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell align="right">
                          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5 }}>
                            {onStartShadowTest && (() => {
                              const activeShadow = Boolean(isScenarioShadowing?.(cand));
                              return (
                                <Tooltip
                                  title={
                                    activeShadow
                                      ? 'Already running in Shadow-Test mode for this scope.'
                                      : 'Run a zero-risk 7-day forward Shadow-Test on your real upcoming trades before arming live.'
                                  }
                                  arrow
                                >
                                  <span>
                                    <Button
                                      size="small"
                                      variant={activeShadow ? 'contained' : 'outlined'}
                                      color={activeShadow ? 'success' : 'info'}
                                      disabled={activeShadow}
                                      startIcon={<VisibilityRounded sx={{ fontSize: 14 }} />}
                                      onClick={() => onStartShadowTest(cand)}
                                      sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.68rem', py: 0.25 }}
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
                              startIcon={<CheckCircleRounded sx={{ fontSize: 14 }} />}
                              onClick={() => onApplyLive(cand.rules, cand.name)}
                              sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.68rem', py: 0.25 }}
                            >
                              {applyingName === cand.name ? 'Applying...' : 'Apply Live'}
                            </Button>
                          </Box>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1.25 }}>
        <Button onClick={onClose} variant="outlined" sx={{ textTransform: 'none', fontWeight: 800 }}>
          Close Comparator
        </Button>
      </DialogActions>
    </Dialog>
  );
}
