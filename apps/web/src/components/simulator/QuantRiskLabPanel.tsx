import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Grid,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import SpeedRounded from '@mui/icons-material/SpeedRounded';
import AccountBalanceWalletRounded from '@mui/icons-material/AccountBalanceWalletRounded';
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
  IAutoExecutionSimulationCurrencyBreakdown,
  IPortfolioLiveSimResult,
  IRiskLabResult,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';

interface Props {
  accountId: string;
  symbol: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  startDate: string;
  endDate: string;
  onlyCandles: boolean;
}

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

function fmtCurrency(rows: IAutoExecutionSimulationCurrencyBreakdown[]): string {
  if (!rows || rows.length === 0) return '—';
  return rows
    .map((b) => {
      const sym = b.currency === 'INR' ? '₹' : b.currency === 'USD' ? '$' : `${b.currency} `;
      const sign = b.simulatedNetPnL >= 0 ? '+' : '-';
      return `${sign}${sym}${Math.abs(b.simulatedNetPnL).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    })
    .join(' · ');
}

export function QuantRiskLabPanel({
  accountId,
  symbol,
  direction = 'ALL',
  session = 'ALL',
  startDate,
  endDate,
  onlyCandles,
}: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [loadingRisk, setLoadingRisk] = useState(false);
  const [riskResult, setRiskResult] = useState<IRiskLabResult | null>(null);

  const [loadingPortfolio, setLoadingPortfolio] = useState(false);
  const [portfolioResult, setPortfolioResult] = useState<IPortfolioLiveSimResult | null>(null);

  const handleRunRiskLab = async () => {
    setLoadingRisk(true);
    try {
      const res = await api.autoExecution.runRiskLab({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol !== 'ALL' ? symbol : undefined,
        direction: direction !== 'ALL' ? direction : undefined,
        session: session !== 'ALL' ? session : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        onlyCandleReplayed: onlyCandles,
      });
      setRiskResult(res);
      toast.success(`Risk & SL Sensitivity Lab complete (${res.tradesEvaluated} trades analyzed).`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to run Risk & SL Sensitivity Lab.');
    } finally {
      setLoadingRisk(false);
    }
  };

  const handleRunPortfolioSim = async () => {
    setLoadingPortfolio(true);
    try {
      const res = await api.autoExecution.simulatePortfolio({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        allowPostExitCandles: true,
        onlyCandleReplayed: onlyCandles,
      });
      setPortfolioResult(res);
      toast.success(`Combined Live Portfolio simulation complete (${res.tradesEvaluated} trades across ${res.bySymbol.length} symbols).`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to simulate combined live portfolio.');
    } finally {
      setLoadingPortfolio(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
      {/* Stop-Loss Distance Optimizer + Daily Tilt Lock / Dynamic Sizing Lab */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha('#f59e0b', 0.45),
          bgcolor: alpha('#f59e0b', isDark ? 0.05 : 0.02),
        }}
      >
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <SpeedRounded sx={{ color: 'warning.main', fontSize: 22 }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  Stop-Loss Distance Optimizer &amp; Daily Tilt-Lock Sizing Lab
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Tests 0.75× → 2.0× Stop-Loss widths (constant dollar risk via lot sizing) to prove if you get wicked out too tight, plus Daily Loss Caps (-2R/-3R) and 0.5× Anti-Tilt loss-streak sizing.
                </Typography>
              </Box>
            </Box>
            <Button
              variant="contained"
              color="warning"
              disabled={loadingRisk}
              startIcon={loadingRisk ? <CircularProgress size={15} color="inherit" /> : <SpeedRounded />}
              onClick={() => void handleRunRiskLab()}
              sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2 }}
            >
              {loadingRisk ? 'Analyzing...' : 'Run SL & Risk Lab'}
            </Button>
          </Box>

          {riskResult ? (
            <>
              <Alert severity={riskResult.bestSlMultiplier !== 1.0 ? 'success' : 'info'} sx={{ borderRadius: 2 }}>
                <strong>SL Verdict:</strong> {riskResult.slInsight} ({riskResult.tradesEvaluated} trades · {riskResult.candleReplayedCount} OHLC replayed)
              </Alert>

              <Grid container spacing={2}>
                <Grid size={{ xs: 12, lg: 6 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 900, mb: 1 }}>
                    Stop-Loss Distance Sensitivity (Constant Dollar Risk)
                  </Typography>
                  <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 800 }}>SL Width</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>Net R</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>vs 1.0× SL</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>WR / PF</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>Max DD</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {riskResult.slSensitivity.map((row) => {
                          const isBest = row.multiplier === riskResult.bestSlMultiplier;
                          return (
                            <TableRow
                              key={row.multiplier}
                              sx={{ bgcolor: isBest ? alpha('#10b981', isDark ? 0.1 : 0.06) : undefined }}
                            >
                              <TableCell>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                                    {row.label}
                                  </Typography>
                                  {isBest && (
                                    <Chip size="small" color="success" label="BEST" sx={{ height: 17, fontSize: '0.6rem', fontWeight: 900 }} />
                                  )}
                                </Box>
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 900, color: row.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}>
                                {fmtR(row.simulatedTotalR)}
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800, color: row.deltaVsBaselineR >= 0 ? 'success.main' : 'error.main' }}>
                                {fmtR(row.deltaVsBaselineR)}
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem' }}>
                                {row.simulatedWinRate}% / {row.simulatedProfitFactor}
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem' }}>
                                {row.simulatedMaxDrawdownR}R
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>

                <Grid size={{ xs: 12, lg: 6 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 900, mb: 1 }}>
                    Daily Tilt-Lock &amp; Dynamic Risk Sizing Guards
                  </Typography>
                  <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 800 }}>Risk Guard</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>Net R</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>Max DD</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>DD Saved</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>Money</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {riskResult.sizingGuards.map((g) => {
                          const isBest = g.id === riskResult.bestSizingGuardId;
                          return (
                            <TableRow
                              key={g.id}
                              sx={{ bgcolor: isBest ? alpha('#10b981', isDark ? 0.1 : 0.06) : undefined }}
                            >
                              <TableCell>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                                    {g.label}
                                  </Typography>
                                  {isBest && (
                                    <Chip size="small" color="success" label="BEST" sx={{ height: 17, fontSize: '0.6rem', fontWeight: 900 }} />
                                  )}
                                </Box>
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem', display: 'block' }}>
                                  {g.tradesTaken} taken · {g.tradesSkippedByGuard} tilt-skipped
                                </Typography>
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 900, color: g.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}>
                                {fmtR(g.simulatedTotalR)}
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.73rem' }}>
                                {g.simulatedMaxDrawdownR}R
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800, color: g.drawdownReductionR > 0 ? 'success.main' : 'text.secondary' }}>
                                {g.drawdownReductionR > 0 ? `-${g.drawdownReductionR.toFixed(2)}R` : '0R'}
                              </TableCell>
                              <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: '0.72rem', fontWeight: 700 }}>
                                {fmtCurrency(g.byCurrency)}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>
              </Grid>
            </>
          ) : (
            <Alert severity="info" sx={{ borderRadius: 2 }}>
              Click <strong>Run SL &amp; Risk Lab</strong> to see whether wider or tighter stops beat your current SL distance, and how much drawdown a <strong>-2R Daily Tilt Lock</strong> saves.
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Combined Multi-Symbol Live Portfolio Simulator */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha('#10b981', 0.45),
          bgcolor: alpha('#10b981', isDark ? 0.05 : 0.02),
        }}
      >
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <AccountBalanceWalletRounded sx={{ color: 'success.main', fontSize: 22 }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  Combined Multi-Symbol Live Portfolio Simulator
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Replays your entire account using every symbol&apos;s actual armed 3-tier rule (Symbol → Account → Global) combined onto one unified portfolio equity &amp; drawdown curve.
                </Typography>
              </Box>
            </Box>
            <Button
              variant="contained"
              color="success"
              disabled={loadingPortfolio}
              startIcon={loadingPortfolio ? <CircularProgress size={15} color="inherit" /> : <ShieldRounded />}
              onClick={() => void handleRunPortfolioSim()}
              sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2 }}
            >
              {loadingPortfolio ? 'Simulating...' : 'Simulate Armed Portfolio'}
            </Button>
          </Box>

          {portfolioResult ? (
            <>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Chip color="default" label={`Actual: ${fmtR(portfolioResult.actualTotalR)} (DD ${portfolioResult.actualMaxDrawdownR}R)`} sx={{ fontWeight: 800 }} />
                <Chip
                  color={portfolioResult.simulatedTotalR >= portfolioResult.actualTotalR ? 'success' : 'warning'}
                  label={`Armed Portfolio: ${fmtR(portfolioResult.simulatedTotalR)} (Δ ${fmtR(portfolioResult.deltaR)} · DD ${portfolioResult.simulatedMaxDrawdownR}R)`}
                  sx={{ fontWeight: 900 }}
                />
                <Chip variant="outlined" color="info" label={`Money: ${fmtCurrency(portfolioResult.byCurrency)}`} sx={{ fontWeight: 800 }} />
              </Box>

              {portfolioResult.equityCurve.length > 0 && (
                <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, height: 280 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={portfolioResult.equityCurve} margin={{ top: 8, right: 16, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={alpha(muiTheme.palette.text.secondary, 0.16)} />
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
                      <Line type="monotone" dataKey="actualCumR" name="Actual Manual Portfolio" stroke="#94a3b8" strokeDasharray="5 5" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="simulatedCumR" name="Combined Armed Live Rules" stroke="#10b981" strokeWidth={2.5} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </Paper>
              )}

              <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 800 }}>Symbol</TableCell>
                      <TableCell sx={{ fontWeight: 800 }}>Armed Rule Source</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Trades</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Actual R</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Armed Sim R</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Delta</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {portfolioResult.bySymbol.map((s) => (
                      <TableRow key={s.symbol} hover>
                        <TableCell sx={{ fontWeight: 900 }}>{s.symbol}</TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                            <Chip size="small" color={s.ruleSource === 'SYMBOL' ? 'info' : 'default'} label={s.ruleSource} sx={{ height: 18, fontSize: '0.6rem', fontWeight: 900 }} />
                            <Typography variant="caption" sx={{ fontWeight: 800 }}>{s.ruleName}</Typography>
                          </Box>
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem' }}>
                            {s.ruleSummary}
                          </Typography>
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{s.tradesCount}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{fmtR(s.actualTotalR)}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 900, color: s.simulatedTotalR >= 0 ? 'success.main' : 'error.main' }}>
                          {fmtR(s.simulatedTotalR)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800, color: s.deltaR >= 0 ? 'success.main' : 'error.main' }}>
                          {fmtR(s.deltaR)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          ) : (
            <Alert severity="info" sx={{ borderRadius: 2 }}>
              Click <strong>Simulate Armed Portfolio</strong> to see how all of your saved Symbol-Wise, Account, and Global live rules perform together across your whole account.
            </Alert>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
