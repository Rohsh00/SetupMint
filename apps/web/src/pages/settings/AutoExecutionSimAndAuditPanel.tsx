import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  Grid,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import ScienceRounded from '@mui/icons-material/ScienceRounded';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import type { IAutoExecutionSimulationResult } from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';

export function AutoExecutionSimAndAuditPanel() {
  const { refreshUser } = useAuth();
  const { accounts } = useAccountScope();

  // Simulator controls — full custom rules + exact candle replay options
  const [simAccountId, setSimAccountId] = useState('ALL');
  const [simStartDate, setSimStartDate] = useState('');
  const [simEndDate, setSimEndDate] = useState('');
  const [simAutoBe, setSimAutoBe] = useState(true);
  const [simBeR, setSimBeR] = useState(1.0);
  const [simT1R, setSimT1R] = useState(1.0);
  const [simT1Ratio, setSimT1Ratio] = useState(0.5);
  const [simT1MoveBe, setSimT1MoveBe] = useState(true);
  const [simT2Enabled, setSimT2Enabled] = useState(true);
  const [simT2R, setSimT2R] = useState(2.0);
  const [simT2Ratio, setSimT2Ratio] = useState(0.25);
  const [simTrail, setSimTrail] = useState(true);
  const [simTrailTriggerR, setSimTrailTriggerR] = useState(1.5);
  const [simTrailStepR, setSimTrailStepR] = useState(0.5);
  const [simGiveback, setSimGiveback] = useState(true);
  const [simGivebackMinPeakR, setSimGivebackMinPeakR] = useState(1.5);
  const [simGivebackPct, setSimGivebackPct] = useState(35);
  const [simStagEnabled, setSimStagEnabled] = useState(false);
  const [simStagMins, setSimStagMins] = useState(45);
  const [simStagMaxR, setSimStagMaxR] = useState(0.3);
  const [simSlippageR, setSimSlippageR] = useState(0.02);
  const [simOnlyCandles, setSimOnlyCandles] = useState(false);

  const [simResult, setSimResult] = useState<IAutoExecutionSimulationResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [applyingRules, setApplyingRules] = useState(false);

  // Audit Log filters
  const [auditStatus, setAuditStatus] = useState('ALL');
  const { data: auditRes, isLoading: auditLoading, refetch: refetchAudit } = useQuery({
    queryKey: ['auto-exec-audit-logs', auditStatus],
    queryFn: () =>
      api.autoExecution.listAuditLogs({
        status: auditStatus !== 'ALL' ? auditStatus : undefined,
        limit: 25,
      }),
  });

  const handleRunSimulation = async () => {
    setSimRunning(true);
    try {
      const res = await api.autoExecution.simulate({
        accountId: simAccountId !== 'ALL' ? simAccountId : undefined,
        startDate: simStartDate || undefined,
        endDate: simEndDate || undefined,
        autoBreakevenEnabled: simAutoBe,
        autoBreakevenTriggerR: Number(simBeR),
        t1MultipleR: Number(simT1R),
        t1ExitRatio: Number(simT1Ratio),
        t1MoveSlToBe: simT1MoveBe,
        t2Enabled: simT2Enabled,
        t2MultipleR: Number(simT2R),
        t2ExitRatio: Number(simT2Ratio),
        dynamicTrailingEnabled: simTrail,
        dynamicTriggerR: Number(simTrailTriggerR),
        dynamicTrailType: 'STEP_R',
        dynamicStepR: Number(simTrailStepR),
        givebackAutoExitEnabled: simGiveback,
        givebackMinPeakR: Number(simGivebackMinPeakR),
        givebackMaxPercent: Number(simGivebackPct),
        stagnationAutoExitEnabled: simStagEnabled,
        stagnationMinutes: Number(simStagMins),
        stagnationMaxMoveR: Number(simStagMaxR),
        slippageRPerFill: Number(simSlippageR),
        onlyCandleReplayed: simOnlyCandles,
      });
      setSimResult(res);
      toast.success(
        `Simulated ${res.tradesEvaluated} trade(s) (${res.candleReplayedCount} exact candle replay, ${res.mfeEstimatedCount} MFE estimate).`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Simulation failed.');
    } finally {
      setSimRunning(false);
    }
  };

  const handleApplyRulesToLive = async () => {
    setApplyingRules(true);
    try {
      await api.settings.updateProfile({
        liveWatcherSettings: {
          autoBreakevenEnabled: simAutoBe,
          autoBreakevenTriggerR: Number(simBeR),
          t1MultipleR: Number(simT1R),
          t1ExitRatio: Number(simT1Ratio),
          t2Enabled: simT2Enabled,
          t2MultipleR: Number(simT2R),
          t2ExitRatio: Number(simT2Ratio),
          dynamicTrailingEnabled: simTrail,
          dynamicTriggerR: Number(simTrailTriggerR),
          dynamicTrailType: 'STEP_R',
          dynamicStepR: Number(simTrailStepR),
          givebackAutoExitEnabled: simGiveback,
          givebackMinPeakR: Number(simGivebackMinPeakR),
          givebackMaxPercent: Number(simGivebackPct),
          stagnationAutoExitEnabled: simStagEnabled,
          stagnationMinutes: Number(simStagMins),
          stagnationMaxMoveR: Number(simStagMaxR),
        },
      });
      await refreshUser();
      toast.success('Applied simulated custom rules to your Live Auto-Execution settings!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to apply simulated rules.');
    } finally {
      setApplyingRules(false);
    }
  };

  const logs = auditRes?.logs || [];
  const summary = auditRes?.summary;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mt: 2.5 }}>
      {/* Exact OHLC Bar-by-Bar Auto-Execution Rule Simulator */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <CandlestickChartRounded color="secondary" />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Exact OHLC Candle-Replay Rule Simulator (Test Custom Rules on Past Trades)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Replays your stored 1m/5m OHLC candles bar-by-bar with conservative stop-first ordering and realistic fill slippage (zero lookahead bias).
                </Typography>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button
                component={RouterLink}
                to="/rule-simulator"
                variant="outlined"
                color="primary"
                size="small"
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 1.5 }}
              >
                Open Full Simulator Lab →
              </Button>
              {simResult && (
                <Button
                  variant="outlined"
                  color="success"
                  size="small"
                  disabled={applyingRules}
                  startIcon={<CheckCircleRounded />}
                  onClick={handleApplyRulesToLive}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 1.5 }}
                >
                  {applyingRules ? 'Applying...' : 'Apply Rules to Live'}
                </Button>
              )}
              <Button
                variant="contained"
                color="secondary"
                size="small"
                disabled={simRunning}
                startIcon={simRunning ? <CircularProgress size={14} color="inherit" /> : <ScienceRounded />}
                onClick={handleRunSimulation}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 1.5 }}
              >
                {simRunning ? 'Replaying Candles...' : 'Run Exact Simulation'}
              </Button>
            </Box>
          </Box>

          {/* Row 1: Scope, Date Range, Slippage */}
          <Grid container spacing={1.25} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, sm: 3.5 }}>
              <FormControl size="small" fullWidth>
                <InputLabel>Account Scope</InputLabel>
                <Select label="Account Scope" value={simAccountId} onChange={(e) => setSimAccountId(e.target.value)}>
                  <MenuItem value="ALL">All Accounts (Per-Currency)</MenuItem>
                  {accounts.map((a: any) => (
                    <MenuItem key={a.id} value={a.id}>
                      {a.name} ({a.baseCurrency})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 6, sm: 2.5 }}>
              <TextField
                label="From Date"
                size="small"
                fullWidth
                type="date"
                value={simStartDate}
                onChange={(e) => setSimStartDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 2.5 }}>
              <TextField
                label="To Date"
                size="small"
                fullWidth
                type="date"
                value={simEndDate}
                onChange={(e) => setSimEndDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField
                label="Slippage (R)"
                size="small"
                fullWidth
                type="number"
                value={simSlippageR}
                onChange={(e) => setSimSlippageR(Number(e.target.value))}
                slotProps={{ htmlInput: { step: '0.01', min: '0', max: '0.2' } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Switch size="small" checked={simOnlyCandles} onChange={(e) => setSimOnlyCandles(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                  Exact Candles Only
                </Typography>
              </Box>
            </Grid>
          </Grid>

          {/* Row 2: Custom Rule Parameters */}
          <Grid container spacing={1.25} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Auto-BE R" size="small" fullWidth type="number" value={simBeR} onChange={(e) => setSimBeR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1', min: '0.3' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="T1 R" size="small" fullWidth type="number" value={simT1R} onChange={(e) => setSimT1R(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="T1 Exit Ratio" size="small" fullWidth type="number" value={simT1Ratio} onChange={(e) => setSimT1Ratio(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.05', min: '0', max: '1' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="T2 R" size="small" fullWidth type="number" value={simT2R} onChange={(e) => setSimT2R(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} disabled={!simT2Enabled} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="T2 Ratio" size="small" fullWidth type="number" value={simT2Ratio} onChange={(e) => setSimT2Ratio(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.05', min: '0', max: '1' } }} disabled={!simT2Enabled} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Trail Trig R" size="small" fullWidth type="number" value={simTrailTriggerR} onChange={(e) => setSimTrailTriggerR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} disabled={!simTrail} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Trail Step R" size="small" fullWidth type="number" value={simTrailStepR} onChange={(e) => setSimTrailStepR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} disabled={!simTrail} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Giveback %" size="small" fullWidth type="number" value={simGivebackPct} onChange={(e) => setSimGivebackPct(Number(e.target.value))} disabled={!simGiveback} />
            </Grid>
          </Grid>

          {/* Row 3: Rule Toggles */}
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simAutoBe} onChange={(e) => setSimAutoBe(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Auto-BE</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simT1MoveBe} onChange={(e) => setSimT1MoveBe(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Move SL→BE at T1</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simT2Enabled} onChange={(e) => setSimT2Enabled(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>T2 Partial</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simTrail} onChange={(e) => setSimTrail(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Step-R Trail</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simGiveback} onChange={(e) => setSimGiveback(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Giveback Exit (≥{simGivebackMinPeakR}R)</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
              <Switch size="small" checked={simStagEnabled} onChange={(e) => setSimStagEnabled(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Stagnation ({simStagMins}m / ±{simStagMaxR}R)</Typography>
            </Box>
            {simGiveback && (
              <TextField
                label="GB Min Peak R"
                size="small"
                type="number"
                value={simGivebackMinPeakR}
                onChange={(e) => setSimGivebackMinPeakR(Number(e.target.value))}
                slotProps={{ htmlInput: { step: '0.25' } }}
                sx={{ width: 120 }}
              />
            )}
            {simStagEnabled && (
              <>
                <TextField
                  label="Stag Mins"
                  size="small"
                  type="number"
                  value={simStagMins}
                  onChange={(e) => setSimStagMins(Number(e.target.value))}
                  sx={{ width: 95 }}
                />
                <TextField
                  label="Stag ±R"
                  size="small"
                  type="number"
                  value={simStagMaxR}
                  onChange={(e) => setSimStagMaxR(Number(e.target.value))}
                  slotProps={{ htmlInput: { step: '0.1' } }}
                  sx={{ width: 90 }}
                />
              </>
            )}
          </Box>

          {/* Simulation Results */}
          {simResult && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75, pt: 1 }}>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  color="primary"
                  icon={<CandlestickChartRounded sx={{ fontSize: '15px !important' }} />}
                  label={`Exact Candle Replay: ${simResult.candleReplayedCount}`}
                  sx={{ fontWeight: 800 }}
                />
                <Chip
                  size="small"
                  variant="outlined"
                  label={`MFE Fallback Est.: ${simResult.mfeEstimatedCount}`}
                  sx={{ fontWeight: 700 }}
                />
                <Chip label={`Improved: ${simResult.tradesImproved}`} color="success" size="small" sx={{ fontWeight: 700 }} />
                <Chip label={`Reduced: ${simResult.tradesHurt}`} color="warning" size="small" sx={{ fontWeight: 700 }} />
                <Chip label={`Friction Deducted: -${simResult.totalFrictionR}R`} size="small" variant="outlined" sx={{ fontWeight: 700 }} />
                <Chip
                  label={`Net R Delta: ${simResult.deltaR >= 0 ? '+' : ''}${simResult.deltaR}R (${simResult.actualTotalR}R → ${simResult.simulatedTotalR}R)`}
                  color={simResult.deltaR >= 0 ? 'success' : 'error'}
                  size="small"
                  sx={{ fontWeight: 800 }}
                />
              </Box>

              {simResult.byCurrency.length > 0 && (
                <Grid container spacing={1}>
                  {simResult.byCurrency.map((c) => (
                    <Grid key={c.currency} size={{ xs: 12, sm: 4 }}>
                      <Box sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="caption" sx={{ fontWeight: 800 }}>
                          {c.currency} ({c.tradesCount} trades · {c.candleReplayedCount} exact replay)
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 800, color: c.deltaPnL >= 0 ? 'success.main' : 'error.main' }}>
                          {c.deltaPnL >= 0 ? '+' : ''}{c.deltaPnL.toLocaleString()} {c.currency} ({c.deltaR >= 0 ? '+' : ''}{c.deltaR}R)
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Actual: {c.actualNetPnL.toLocaleString()} → Sim: {c.simulatedNetPnL.toLocaleString()}
                        </Typography>
                      </Box>
                    </Grid>
                  ))}
                </Grid>
              )}

              {/* Trade-by-Trade Replay Breakdown Table */}
              {simResult.topImpactedTrades.length > 0 && (
                <TableContainer sx={{ maxHeight: 340, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Date</TableCell>
                        <TableCell>Symbol</TableCell>
                        <TableCell>Method</TableCell>
                        <TableCell align="right">Peak MFE</TableCell>
                        <TableCell align="right">Actual</TableCell>
                        <TableCell align="right">Simulated</TableCell>
                        <TableCell align="right">Delta</TableCell>
                        <TableCell>Chronological Events</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {simResult.topImpactedTrades.map((row) => (
                        <TableRow key={row.tradeId}>
                          <TableCell sx={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>{row.date}</TableCell>
                          <TableCell sx={{ fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            <Link component={RouterLink} to={`/trades/${row.tradeId}`} underline="hover">
                              {row.symbol}
                            </Link>
                            {row.direction && (
                              <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                                {row.direction}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={
                                row.replayMethod === 'CANDLE_REPLAY'
                                  ? `${row.candleResolution || '1'}m (${row.candleCount || 0} bars)`
                                  : 'MFE Est.'
                              }
                              color={row.replayMethod === 'CANDLE_REPLAY' ? 'primary' : 'default'}
                              variant={row.replayMethod === 'CANDLE_REPLAY' ? 'filled' : 'outlined'}
                              sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700 }}
                            />
                          </TableCell>
                          <TableCell align="right" sx={{ fontSize: '0.72rem' }}>+{row.peakMfeR}R</TableCell>
                          <TableCell align="right" sx={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>
                            {row.actualR >= 0 ? '+' : ''}{row.actualR}R
                          </TableCell>
                          <TableCell align="right" sx={{ fontSize: '0.72rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {row.simulatedR >= 0 ? '+' : ''}{row.simulatedR}R
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              color: row.deltaR > 0 ? 'success.main' : row.deltaR < 0 ? 'error.main' : 'text.secondary',
                            }}
                          >
                            {row.deltaR >= 0 ? '+' : ''}{row.deltaR}R ({row.deltaPnL >= 0 ? '+' : ''}{row.deltaPnL.toLocaleString()} {row.currency})
                          </TableCell>
                          <TableCell sx={{ fontSize: '0.7rem', color: 'text.secondary' }}>
                            {row.triggeredRules.length > 0 ? row.triggeredRules.join(' → ') : 'Unchanged'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          )}
        </CardContent>
      </Card>

      {/* Execution Audit Trail */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <HistoryRounded color="primary" />
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Auto-Execution Audit Log &amp; Resilience Monitor
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <Select value={auditStatus} onChange={(e) => setAuditStatus(e.target.value)}>
                  <MenuItem value="ALL">All Statuses</MenuItem>
                  <MenuItem value="EXECUTED">Executed</MenuItem>
                  <MenuItem value="BLOCKED">Blocked by Guard</MenuItem>
                  <MenuItem value="PENDING_APPROVAL">Pending Approval</MenuItem>
                  <MenuItem value="RETRIED_MARKET">Market Fallback</MenuItem>
                  <MenuItem value="FAILED">Failed</MenuItem>
                </Select>
              </FormControl>
              <Button size="small" variant="outlined" onClick={() => refetchAudit()} sx={{ textTransform: 'none', fontWeight: 700 }}>
                Refresh
              </Button>
            </Box>
          </Box>

          {summary && (
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Chip size="small" color="success" label={`Executed: ${summary.executed}`} sx={{ fontWeight: 700 }} />
              <Chip size="small" color="warning" label={`Blocked: ${summary.blocked}`} sx={{ fontWeight: 700 }} />
              <Chip size="small" color="info" label={`Market Fallbacks: ${summary.retriedMarket}`} sx={{ fontWeight: 700 }} />
              <Chip size="small" color="error" label={`Failed: ${summary.failed}`} sx={{ fontWeight: 700 }} />
            </Box>
          )}

          {auditLoading ? (
            <Box sx={{ py: 2, display: 'flex', justifyContent: 'center' }}>
              <CircularProgress size={22} />
            </Box>
          ) : logs.length === 0 ? (
            <Typography variant="caption" color="text.secondary">
              No automated execution events logged yet. Every trailing SL move, kill-switch action, webhook guard check, and market fallback appears here.
            </Typography>
          ) : (
            <TableContainer sx={{ maxHeight: 280 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Time</TableCell>
                    <TableCell>Symbol</TableCell>
                    <TableCell>Rule</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Detail</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {logs.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell sx={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>
                        {new Date(row.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 700, fontSize: '0.74rem' }}>{row.symbol || '—'}</TableCell>
                      <TableCell sx={{ fontSize: '0.72rem' }}>{row.category}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={row.status}
                          color={
                            row.status === 'EXECUTED' || row.status === 'APPROVED'
                              ? 'success'
                              : row.status === 'BLOCKED' || row.status === 'FAILED'
                                ? 'error'
                                : 'warning'
                          }
                          sx={{ height: 20, fontSize: '0.65rem', fontWeight: 800 }}
                        />
                      </TableCell>
                      <TableCell sx={{ fontSize: '0.72rem' }}>{row.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
