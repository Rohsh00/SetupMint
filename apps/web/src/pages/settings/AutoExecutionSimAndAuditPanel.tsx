import React, { useState } from 'react';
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
import type { IAutoExecutionSimulationResult } from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';

export function AutoExecutionSimAndAuditPanel() {
  const { accounts } = useAccountScope();

  // Simulator controls (Feature #8A)
  const [simAccountId, setSimAccountId] = useState('ALL');
  const [simAutoBe, setSimAutoBe] = useState(true);
  const [simBeR, setSimBeR] = useState(1.0);
  const [simT1R, setSimT1R] = useState(1.0);
  const [simT1Ratio, setSimT1Ratio] = useState(0.5);
  const [simTrail, setSimTrail] = useState(true);
  const [simTrailStepR, setSimTrailStepR] = useState(0.5);
  const [simGiveback, setSimGiveback] = useState(true);
  const [simGivebackPct, setSimGivebackPct] = useState(35);
  const [simResult, setSimResult] = useState<IAutoExecutionSimulationResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);

  // Audit Log filters (Feature #8B)
  const [auditStatus, setAuditStatus] = useState('ALL');
  const { data: auditRes, isLoading: auditLoading, refetch: refetchAudit } = useQuery({
    queryKey: ['auto-exec-audit-logs', auditStatus],
    queryFn: () => api.autoExecution.listAuditLogs({ status: auditStatus !== 'ALL' ? auditStatus : undefined, limit: 25 }),
  });

  const handleRunSimulation = async () => {
    setSimRunning(true);
    try {
      const res = await api.autoExecution.simulate({
        accountId: simAccountId !== 'ALL' ? simAccountId : undefined,
        autoBreakevenEnabled: simAutoBe,
        autoBreakevenTriggerR: Number(simBeR),
        t1MultipleR: Number(simT1R),
        t1ExitRatio: Number(simT1Ratio),
        dynamicTrailingEnabled: simTrail,
        dynamicTriggerR: 1.5,
        dynamicStepR: Number(simTrailStepR),
        givebackAutoExitEnabled: simGiveback,
        givebackMinPeakR: 1.5,
        givebackMaxPercent: Number(simGivebackPct),
      });
      setSimResult(res);
      toast.success(`Simulated rules across ${res.tradesEvaluated} closed trade(s)!`);
    } catch (err: any) {
      toast.error(err?.message || 'Simulation failed.');
    } finally {
      setSimRunning(false);
    }
  };

  const logs = auditRes?.logs || [];
  const summary = auditRes?.summary;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mt: 2.5 }}>
      {/* What-If Auto-Execution Simulator */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ScienceRounded color="secondary" />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Auto-Execution Rule Simulator (Test on Your Past Trades)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Replay Auto-BE, T1 partial booking, dynamic trailing, and giveback protection on closed history before arming live.
                </Typography>
              </Box>
            </Box>
            <Button
              variant="contained"
              color="secondary"
              disabled={simRunning}
              startIcon={simRunning ? <CircularProgress size={14} color="inherit" /> : <ScienceRounded />}
              onClick={handleRunSimulation}
              sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 1.5 }}
            >
              {simRunning ? 'Simulating...' : 'Run Historical Simulation'}
            </Button>
          </Box>

          <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, sm: 3 }}>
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
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField label="Auto-BE R" size="small" fullWidth type="number" value={simBeR} onChange={(e) => setSimBeR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField label="T1 R" size="small" fullWidth type="number" value={simT1R} onChange={(e) => setSimT1R(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 2 }}>
              <TextField label="T1 Exit Ratio" size="small" fullWidth type="number" value={simT1Ratio} onChange={(e) => setSimT1Ratio(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1', min: '0', max: '1' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Step R" size="small" fullWidth type="number" value={simTrailStepR} onChange={(e) => setSimTrailStepR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.5 }}>
              <TextField label="Giveback %" size="small" fullWidth type="number" value={simGivebackPct} onChange={(e) => setSimGivebackPct(Number(e.target.value))} />
            </Grid>
          </Grid>

          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Switch size="small" checked={simAutoBe} onChange={(e) => setSimAutoBe(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Auto-BE</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Switch size="small" checked={simTrail} onChange={(e) => setSimTrail(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Step-R Trail</Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Switch size="small" checked={simGiveback} onChange={(e) => setSimGiveback(e.target.checked)} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>Giveback Exit</Typography>
            </Box>
          </Box>

          {simResult && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Chip label={`Evaluated: ${simResult.tradesEvaluated} trades`} size="small" sx={{ fontWeight: 700 }} />
                <Chip label={`Improved: ${simResult.tradesImproved}`} color="success" size="small" sx={{ fontWeight: 700 }} />
                <Chip label={`Reduced: ${simResult.tradesHurt}`} color="warning" size="small" sx={{ fontWeight: 700 }} />
                <Chip
                  label={`Net R Delta: ${simResult.deltaR >= 0 ? '+' : ''}${simResult.deltaR}R (${simResult.actualTotalR}R -> ${simResult.simulatedTotalR}R)`}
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
                          {c.currency} ({c.tradesCount} trades)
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
