import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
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
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CancelRounded from '@mui/icons-material/CancelRounded';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import ScienceRounded from '@mui/icons-material/ScienceRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { api } from '../../../lib/api.js';
import { toast } from '../../../context/ToastContext.js';

interface QueueAndAuditTabProps {
  selectedAccountId?: string;
}

export function QueueAndAuditTab({ selectedAccountId }: QueueAndAuditTabProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();

  const [auditStatus, setAuditStatus] = useState('ALL');

  const { data: pendingRes, refetch: refetchPending } = useQuery({
    queryKey: ['auto-exec-pending-approvals'],
    queryFn: () => api.autoExecution.listPendingApprovals(),
    refetchInterval: 10000,
  });

  const {
    data: auditRes,
    isLoading: auditLoading,
    refetch: refetchAudit,
  } = useQuery({
    queryKey: ['auto-exec-audit-logs', auditStatus, selectedAccountId],
    queryFn: () =>
      api.autoExecution.listAuditLogs({
        accountId: selectedAccountId && selectedAccountId !== 'GLOBAL' ? selectedAccountId : undefined,
        status: auditStatus !== 'ALL' ? auditStatus : undefined,
        limit: 30,
      }),
  });

  const pendingApprovals = pendingRes?.approvals || [];
  const logs = auditRes?.logs || [];

  const handleResolvePending = async (id: string, decision: 'APPROVE' | 'SKIP' | 'CANCEL') => {
    try {
      const res = await api.autoExecution.resolveApproval(id, decision);
      toast.success(res.message);
      refetchPending();
      queryClient.invalidateQueries({ queryKey: ['auto-exec-audit-logs'] });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to resolve action.');
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* Rule Simulator Launcher Banner (replaces old duplicate simulator!) */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha(muiTheme.palette.secondary.main, 0.4),
          bgcolor: alpha(muiTheme.palette.secondary.main, isDark ? 0.09 : 0.04),
        }}
      >
        <CardContent sx={{ p: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <ScienceRounded color="secondary" sx={{ fontSize: 26 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Backtest &amp; Auto-Find Your Best Rules in the Rule Simulator Lab
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Replay your real 1m/5m OHLC candles, compare Fixed 1:X vs. Partial Ladders vs. Free Runners per symbol, and apply the winning scenario directly back here in 1 click.
              </Typography>
            </Box>
          </Box>
          <Button
            component={RouterLink}
            to="/rule-simulator"
            variant="contained"
            color="secondary"
            size="small"
            startIcon={<ScienceRounded />}
            sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
          >
            Open Rule Simulator Lab →
          </Button>
        </CardContent>
      </Card>

      {/* Pending Semi-Auto Approvals */}
      {pendingApprovals.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: 2.5 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 900, mb: 1 }}>
            Pending Semi-Auto Execution Actions ({pendingApprovals.length})
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {pendingApprovals.map((item) => (
              <Box
                key={item.id}
                sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
              >
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {item.symbol} — {item.summary}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.reason} · Mode: {item.mode}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 0.75 }}>
                  <Button
                    size="small"
                    variant="contained"
                    color="success"
                    startIcon={<CheckCircleRounded />}
                    onClick={() => handleResolvePending(item.id, 'APPROVE')}
                    sx={{ textTransform: 'none', fontWeight: 700 }}
                  >
                    Execute
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    startIcon={<CancelRounded />}
                    onClick={() => handleResolvePending(item.id, item.mode === 'COUNTDOWN_ABORT' ? 'CANCEL' : 'SKIP')}
                    sx={{ textTransform: 'none', fontWeight: 700 }}
                  >
                    {item.mode === 'COUNTDOWN_ABORT' ? 'Cancel' : 'Skip'}
                  </Button>
                </Box>
              </Box>
            ))}
          </Box>
        </Alert>
      )}

      {/* Execution Audit Log */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <HistoryRounded color="primary" />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Live Auto-Execution Audit Trail
              </Typography>
              {auditRes?.summary && (
                <Chip
                  size="small"
                  label={`${auditRes.summary.executed ?? 0} Executed · ${auditRes.summary.failed ?? 0} Failed`}
                  sx={{ fontWeight: 700, fontSize: '0.68rem' }}
                />
              )}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel>Status</InputLabel>
                <Select label="Status" value={auditStatus} onChange={(e) => setAuditStatus(e.target.value)}>
                  <MenuItem value="ALL">All Events</MenuItem>
                  <MenuItem value="EXECUTED">Executed</MenuItem>
                  <MenuItem value="FAILED">Failed</MenuItem>
                  <MenuItem value="SKIPPED">Skipped</MenuItem>
                  <MenuItem value="CANCELLED">Cancelled</MenuItem>
                </Select>
              </FormControl>
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshRounded />}
                onClick={() => refetchAudit()}
                sx={{ textTransform: 'none', fontWeight: 700 }}
              >
                Refresh
              </Button>
            </Box>
          </Box>

          {auditLoading ? (
            <Box sx={{ py: 4, display: 'flex', justifyContent: 'center' }}>
              <CircularProgress size={24} />
            </Box>
          ) : logs.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
              No auto-execution events recorded for this scope yet.
            </Typography>
          ) : (
            <TableContainer sx={{ maxHeight: 420 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 800 }}>Time</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Symbol</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Category</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Status</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Details</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {logs.map((log: any) => (
                    <TableRow key={log._id || log.id} hover>
                      <TableCell sx={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 800, fontSize: '0.78rem' }}>{log.symbol || '—'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={log.category} sx={{ fontWeight: 700, fontSize: '0.66rem' }} />
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={log.status}
                          color={
                            log.status === 'EXECUTED'
                              ? 'success'
                              : log.status === 'FAILED'
                                ? 'error'
                                : log.status === 'PENDING'
                                  ? 'warning'
                                  : 'default'
                          }
                          sx={{ fontWeight: 800, fontSize: '0.66rem' }}
                        />
                      </TableCell>
                      <TableCell sx={{ fontSize: '0.76rem', color: 'text.secondary' }}>
                        {log.reason || log.errorMessage || log.summary || '—'}
                      </TableCell>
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
