import React, { useState, useMemo } from 'react';
import { useParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Grid from '@mui/material/Grid';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Paper from '@mui/material/Paper';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Tooltip from '@mui/material/Tooltip';
import CircularProgress from '@mui/material/CircularProgress';
import LinearProgress from '@mui/material/LinearProgress';
import Alert from '@mui/material/Alert';
import TextField from '@mui/material/TextField';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';

// Icons
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import ContentCopyIcon from '@mui/icons-material/ContentCopyRounded';
import LinkIcon from '@mui/icons-material/LinkRounded';
import EditIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineRounded';
import AttachMoneyIcon from '@mui/icons-material/AttachMoneyRounded';
import SecurityIcon from '@mui/icons-material/SecurityRounded';
import PsychologyIcon from '@mui/icons-material/PsychologyRounded';
import CollectionsIcon from '@mui/icons-material/CollectionsRounded';
import CloudUploadIcon from '@mui/icons-material/CloudUploadRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import ElectricBoltRoundedIcon from '@mui/icons-material/ElectricBoltRounded';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import ShieldRoundedIcon from '@mui/icons-material/ShieldRounded';
import TrackChangesRoundedIcon from '@mui/icons-material/TrackChangesRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import moment from 'moment';
import { api } from '../lib/api.js';
import { toast } from '../context/ToastContext.js';
import { TradeInstrumentBadge } from '../components/trades/TradeInstrumentBadge.js';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.js';
import { formatCurrency, formatPrice, formatR, getCurrencySymbol } from '../lib/utils.js';
import { useCapabilities } from '../hooks/useCapabilities.js';
import { useAccountScope, useAccountCapabilities } from '../context/AccountScopeContext.js';
import { resolveAccountUiCapabilities } from '@tradevault/financial-engine';
import { TradeFormModal } from '../components/trades/TradeFormModal.js';
import { TradeScreenshotGallery } from '../components/trades/attachments/TradeScreenshotGallery.js';
import { TradeVoiceReflectionsSection } from '../components/voice/TradeVoiceReflectionsSection.js';
import { TradeInteractiveChart } from '../components/trades/TradeInteractiveChart.js';
import { TradeAiCopilotPanel } from '../components/trades/TradeAiCopilotPanel.js';
import { QuickCloseTradeDialog } from '../components/trades/QuickCloseTradeDialog.js';
import { HelpHint } from '../components/help/index.js';
import { LiveSparkline, LiveSparklinePulseCheck } from '../components/trades/live/LiveSparkline.js';

export function TradeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isQuickCloseOpen, setIsQuickCloseOpen] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isManualStopMovesOpen, setIsManualStopMovesOpen] = useState(false);
  const [manualMovesList, setManualMovesList] = useState<Array<{ stopPrice: string; reason: string }>>([]);

  const { data: rawTrade, isLoading, isError } = useQuery({
    queryKey: ['trade', id],
    queryFn: () => api.trades.get(id!),
    enabled: !!id,
    refetchInterval: (query) => {
      const t = (query.state.data as any)?.data || query.state.data;
      if (t?.status === 'CLOSED') {
        const isPendingExcursion = !t?.calculated?.excursion || t?.calculated?.excursion?.status === 'PENDING';
        const hasSnapshots = Array.isArray(t?.attachments) && t.attachments.some((a: any) => a.category === 'AUTO_CHART');
        if (isPendingExcursion || !hasSnapshots) {
          return 2000;
        }
      }
      return false;
    },
  });

  const { accounts } = useAccountScope();
  const scopeCaps = useAccountCapabilities();

  const trade = (rawTrade as any)?.data || rawTrade;

  const tradeAccount = useMemo(() => {
    const accId = typeof trade?.accountId === 'object' ? trade.accountId?.id || trade.accountId?._id : trade?.accountId;
    return accounts.find((a: any) => (a.id || a._id) === accId);
  }, [accounts, trade?.accountId]);

  const caps = useMemo(() => {
    if (!tradeAccount) return scopeCaps;
    return resolveAccountUiCapabilities(
      { mode: 'ACCOUNT', accountId: tradeAccount.id || tradeAccount._id },
      accounts
    );
  }, [tradeAccount, accounts, scopeCaps]);

  const isOpenTrade = trade?.status === 'OPEN';
  const tradeCurrency = trade?.currency || caps.currency.code || tradeAccount?.baseCurrency || trade?.accountId?.baseCurrency || 'USD';
  const currSym = caps.currency.symbol || getCurrencySymbol(tradeCurrency);

  const isMt5Trade = useMemo(() => {
    if (!trade) return false;
    const tags = Array.isArray(trade.tags) ? trade.tags : [];
    if (tags.some((t: string) => t.includes('MT5') || t.includes('ELEFIN'))) return true;
    if (trade.importBatchId?.startsWith('MT5_')) return true;
    const broker = tradeAccount?.broker || trade.broker || '';
    if (typeof broker === 'string' && (/elefin/i.test(broker) || /mt5/i.test(broker))) return true;
    return false;
  }, [trade, tradeAccount]);

  const captureMt5ScreenshotMutation = useMutation({
    mutationFn: () => api.trades.captureMt5Screenshot(id!),
    onSuccess: (res: any) => {
      if (res?.eaActive) {
        toast.success('Capture command sent to MT5! Ensure Bridge EA v2.40 is running on your terminal.');
      } else {
        toast.info(res?.message || 'Screenshot command queued for next MT5 heartbeat.');
      }
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['trade', id] });
      }, 3000);
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['trade', id] });
      }, 6000);
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to request screenshot from MT5.');
    },
  });

  const {
    data: liveMetric,
    refetch: refetchLiveMetric,
    isFetching: isFetchingLive,
  } = useQuery({
    queryKey: ['trade-live-metric', id],
    queryFn: () => api.trades.getLiveMetric(id!),
    enabled: Boolean(id && isOpenTrade),
    refetchInterval: isOpenTrade ? 5000 : false,
  });

  const { data: strategyData } = useQuery({
    queryKey: ['strategy', trade?.strategyId],
    queryFn: () => api.strategies.get(trade!.strategyId),
    enabled: Boolean(trade?.strategyId),
  });
  const strategy = (strategyData as any)?.data?.strategy || (strategyData as any)?.strategy || strategyData;
  const currentVariant = strategy?.variants?.find((v: any) => v.key === trade?.setup?.variantKey);

  const markReviewedMutation = useMutation({
    mutationFn: (nextReviewed: boolean) => api.trades.markReviewed(id!, { isReviewed: nextReviewed }),
    onSuccess: (_data, nextReviewed) => {
      toast.success(nextReviewed ? 'Trade marked as Reviewed.' : 'Trade review sign-off cleared.');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
      queryClient.invalidateQueries({ queryKey: ['trades'] });
      queryClient.invalidateQueries({ queryKey: ['discipline-challenges'] });
      queryClient.invalidateQueries({ queryKey: ['review-queue'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to update trade review status');
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: () => api.trades.duplicate(id!),
    onSuccess: (data: any) => {
      setActionError(null);
      toast.success('Trade duplicated successfully.');
      queryClient.invalidateQueries({ queryKey: ['trades'] });
      const newId = data?.id || data?.data?.id || data?._id;
      if (newId) {
        navigate(`/trades/${newId}`);
      } else {
        navigate('/trades');
      }
    },
    onError: (err: any) => {
      const msg = err.message || 'Failed to duplicate trade setup';
      setActionError(msg);
      toast.error(msg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.trades.delete(id!),
    onSuccess: () => {
      setShowDeleteConfirm(false);
      setDeleteError(null);
      toast.success('Trade deleted successfully.');
      queryClient.invalidateQueries({ queryKey: ['trades'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      navigate('/trades');
    },
    onError: (err: any) => {
      const msg = err.message || 'Failed to delete trade record';
      setDeleteError(msg);
      toast.error(msg);
    },
  });

  const uploadAttachmentMutation = useMutation({
    mutationFn: (file: File) => api.attachments.upload(id!, file),
    onSuccess: () => {
      setActionError(null);
      toast.success('Chart screenshot uploaded successfully.');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
    },
    onError: (err: any) => {
      const msg = err.message || 'Screenshot upload failed. Please try again.';
      setActionError(msg);
      toast.error(msg);
    },
  });

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attId: string) => api.attachments.delete(attId),
    onSuccess: () => {
      setActionError(null);
      toast.success('Chart screenshot deleted.');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
    },
    onError: (err: any) => {
      const msg = err.message || 'Failed to delete attachment';
      setActionError(msg);
      toast.error(msg);
    },
  });

  const autoClassifyMutation = useMutation({
    mutationFn: () => api.trades.autoClassify(id!),
    onSuccess: (res: any) => {
      toast.success(res?.message || 'Trade classified successfully!');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
      queryClient.invalidateQueries({ queryKey: ['trades'] });
    },
    onError: (err: any) => {
      toast.error(err.message || 'Auto classification failed');
    },
  });

  const generateAutoChartMutation = useMutation({
    mutationFn: () => api.trades.generateChart(id!, true),
    onSuccess: () => {
      toast.success('Auto charts generated successfully per your settings.');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
    },
    onError: (err: any) => {
      toast.error(err.message || 'Failed to generate auto charts');
    },
  });

  const computeExcursionMutation = useMutation({
    mutationFn: (options?: { provider?: 'AUTO' | 'ANGEL_ONE'; forceRefetch?: boolean }) =>
      api.trades.computeExcursion(id!, options),
    onSuccess: () => {
      setActionError(null);
      toast.success('Excursion metrics computed successfully.');
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
    },
    onError: (err: any) => {
      const msg = err.message || 'Failed to compute excursion metrics';
      setActionError(msg);
      toast.error(msg);
    },
  });


  const detectStopMovesMutation = useMutation({
    mutationFn: (manualModifications?: any[]) => api.trades.detectStopMoves(id!, manualModifications),
    onSuccess: (data: any) => {
      setActionError(null);
      const summary = data?.data?.stopMoveSummary;
      if (summary?.hasWidenedRisk) {
        toast.warning(`Detected ${summary.widenedCount} risk-widening stop modifications.`);
      } else if (summary?.trailedCount > 0) {
        toast.success(`Detected ${summary.trailedCount} favorable trailing stop modifications.`);
      } else {
        toast.success('Stop move analysis completed. No modifications detected.');
      }
      queryClient.invalidateQueries({ queryKey: ['trade', id] });
    },
    onError: (err: any) => {
      const msg = err.message || 'Failed to detect stop moves for trade';
      setActionError(msg);
      toast.error(msg);
    },
  });

  // Extract pulse check-ins recorded from Live Watcher
  const pulseCheckIns = useMemo<LiveSparklinePulseCheck[]>(() => {
    if (!trade?.auditLog || !Array.isArray(trade.auditLog)) return [];
    return trade.auditLog
      .filter((log: any) => log.action === 'LIVE_PULSE_CHECK' && log.details)
      .map((log: any) => ({
        timestamp: new Date(log.timestamp || log.createdAt).getTime(),
        emotion: log.details.emotion || 'CALM',
        notes: log.details.notes || '',
        currentLtp: log.details.currentLtp,
        floatingNetPnL: log.details.floatingNetPnL,
        unrealizedR: log.details.unrealizedR,
        pnl: log.details.floatingNetPnL,
        r: log.details.unrealizedR,
        price: log.details.currentLtp,
      }))
      .sort((a: any, b: any) => Number(a.timestamp) - Number(b.timestamp));
  }, [trade?.auditLog]);

  // Construct intra-trade MTM trajectory points for sparkline
  const trajectoryPoints = useMemo(() => {
    const liveMetricObj = (liveMetric as any)?.data || liveMetric;
    if (liveMetricObj?.sparkline && liveMetricObj.sparkline.length >= 2) {
      return liveMetricObj.sparkline;
    }

    if (!trade) return [];

    const entryTimeMs = trade.entryTime
      ? new Date(trade.entryTime).getTime()
      : trade.tradeDate
      ? new Date(trade.tradeDate).getTime()
      : 0;
    const exitTimeMs = trade.exitTime
      ? new Date(trade.exitTime).getTime()
      : entryTimeMs > 0 ? entryTimeMs + 60 * 60 * 1000 : 0;
    const entryPrice = trade.simpleExecution?.entryPrice || trade.entryPrice || 0;
    const exitPrice = trade.simpleExecution?.exitPrice || trade.exitPrice || entryPrice;
    const netPnL = trade.netPnL || trade.calculated?.netPnL || 0;
    const realizedR = trade.realizedR || trade.calculated?.realizedR || 0;

    const exc = trade.calculated?.excursion;
    const liveMfe = trade.calculated?.liveMfeSummary;

    if (!entryTimeMs || (!exc && !liveMfe && pulseCheckIns.length === 0)) {
      return [];
    }

    const duration = Math.max(exitTimeMs - entryTimeMs, 60000);
    const pts: Array<{ timestamp: number; pnl: number; r: number; price: number; isLowestMae?: boolean; isPeakMfe?: boolean }> = [
      { timestamp: entryTimeMs, pnl: 0, r: 0, price: entryPrice },
    ];

    if (exc?.maeAmount != null && exc.maeAmount > 0) {
      const maeTime = exc.timeToMaeMinutes != null
        ? entryTimeMs + exc.timeToMaeMinutes * 60000
        : entryTimeMs + Math.round(duration * 0.25);
      pts.push({
        timestamp: maeTime,
        pnl: -Math.abs(exc.maeAmount),
        r: -(exc.maeR || 0),
        price: trade.direction === 'LONG' ? entryPrice - (exc.maePoints || 0) : entryPrice + (exc.maePoints || 0),
        isLowestMae: true,
      });
    }

    pulseCheckIns.forEach((chk) => {
      pts.push({
        timestamp: Number(chk.timestamp),
        pnl: chk.floatingNetPnL ?? chk.pnl ?? 0,
        r: chk.unrealizedR ?? chk.r ?? 0,
        price: chk.currentLtp ?? chk.price ?? entryPrice,
      });
    });

    const peakPnl = liveMfe?.peakFloatingNetPnL ?? exc?.mfeAmount;
    if (peakPnl != null && peakPnl > 0) {
      const peakTime = liveMfe?.peakTimestamp
        ? new Date(liveMfe.peakTimestamp).getTime()
        : exc?.timeToMfeMinutes != null
        ? entryTimeMs + exc.timeToMfeMinutes * 60000
        : entryTimeMs + Math.round(duration * 0.7);
      pts.push({
        timestamp: peakTime,
        pnl: peakPnl,
        r: liveMfe?.peakUnrealizedR ?? exc?.mfeR ?? 0,
        price: liveMfe?.peakLtp ?? (trade.direction === 'LONG' ? entryPrice + (exc?.mfePoints || 0) : entryPrice - (exc?.mfePoints || 0)),
        isPeakMfe: true,
      });
    }

    if (trade.status === 'CLOSED') {
      pts.push({
        timestamp: exitTimeMs,
        pnl: netPnL,
        r: realizedR,
        price: exitPrice,
      });
    }

    return pts.sort((a, b) => a.timestamp - b.timestamp);
  }, [liveMetric, trade, pulseCheckIns]);

  if (isLoading) {
    return (
      <Box sx={{ display: 'flex', height: 400, alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 2 }}>
        <CircularProgress size={32} color="primary" />
        <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
          Loading trade details...
        </Typography>
      </Box>
    );
  }

  if (isError || !trade) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 400, gap: 2 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>Trade Not Found</Typography>
        <Button variant="contained" onClick={() => navigate('/trades')} startIcon={<ArrowBackIcon />}>
          Back to Trades
        </Button>
      </Box>
    );
  }

  const entryP = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice);
  const exitP = Number(trade.simpleExecution?.exitPrice ?? trade.calculated?.averageExitPrice);
  const qty = Number(trade.simpleExecution?.quantity ?? trade.calculated?.closedQuantity ?? 1);
  const mult = Number(trade.simpleExecution?.contractMultiplier || 1);
  const costs = Number(trade.calculated?.totalCosts ?? 0);

  let effectiveNetPnL = trade.calculated?.netPnL;
  if (
    trade.status === 'CLOSED' &&
    entryP > 0 &&
    exitP > 0 &&
    entryP !== exitP &&
    (trade.calculated?.grossPnL === 0 || trade.calculated?.closedQuantity === 0 || effectiveNetPnL === undefined)
  ) {
    const priceDiff = trade.direction === 'SHORT' ? entryP - exitP : exitP - entryP;
    effectiveNetPnL = Number((priceDiff * qty * mult - costs).toFixed(2));
  }

  let effectiveGrossPnL = trade.calculated?.grossPnL;
  if (
    trade.status === 'CLOSED' &&
    entryP > 0 &&
    exitP > 0 &&
    entryP !== exitP &&
    (effectiveGrossPnL === 0 || effectiveGrossPnL === undefined)
  ) {
    const priceDiff = trade.direction === 'SHORT' ? entryP - exitP : exitP - entryP;
    effectiveGrossPnL = Number((priceDiff * qty * mult).toFixed(2));
  }

  let effectiveRealizedR = trade.calculated?.realizedRMultiple;
  if (
    effectiveNetPnL !== undefined &&
    (effectiveRealizedR === undefined || effectiveRealizedR === null || (effectiveRealizedR <= 0 && effectiveNetPnL > 0)) &&
    entryP > 0 &&
    trade.risk?.initialStopLoss &&
    Number(trade.risk.initialStopLoss) > 0
  ) {
    const stopDist = Math.abs(entryP - Number(trade.risk.initialStopLoss));
    const riskBudget = stopDist * qty * mult;
    if (riskBudget > 0) {
      effectiveRealizedR = Number((effectiveNetPnL / riskBudget).toFixed(2));
    }
  }

  const isWin = (effectiveNetPnL || 0) > 0;
  const isLoss = (effectiveNetPnL || 0) < 0;

  return (
    <Box sx={{ maxWidth: 1200, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 3.5 }}>
      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {/* Top Header & Actions */}
      <Box
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { xs: 'flex-start', sm: 'center' },
          justifyContent: 'space-between',
          gap: 2,
          pb: 2,
          borderBottom: `1px solid ${muiTheme.palette.divider}`,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <IconButton
            onClick={() => navigate('/trades')}
            size="small"
            sx={{
              border: `1px solid ${muiTheme.palette.divider}`,
              borderRadius: 2,
              color: muiTheme.palette.text.secondary,
            }}
          >
            <ArrowBackIcon fontSize="small" />
          </IconButton>
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
              <TradeInstrumentBadge
                trade={trade}
                linkToTrade={false}
                size="large"
                showSubtitle={false}
              />
              <Chip
                label={trade.direction}
                size="small"
                sx={{
                  height: 22,
                  fontSize: '0.6875rem',
                  fontWeight: 700,
                  backgroundColor:
                    trade.direction === 'LONG'
                      ? muiTheme.palette.profit.bg
                      : muiTheme.palette.loss.bg,
                  color:
                    trade.direction === 'LONG'
                      ? muiTheme.palette.profit.main
                      : muiTheme.palette.loss.main,
                  border: `1px solid ${
                    trade.direction === 'LONG'
                      ? isDark ? 'rgba(16, 185, 129, 0.3)' : 'rgba(5, 150, 105, 0.25)'
                      : isDark ? 'rgba(244, 63, 94, 0.3)' : 'rgba(220, 38, 38, 0.25)'
                  }`,
                }}
              />
              <Chip
                label={trade.status}
                size="small"
                sx={{
                  height: 22,
                  fontSize: '0.6875rem',
                  fontWeight: 600,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                  color: muiTheme.palette.text.secondary,
                }}
              />
            </Box>
            <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, mt: 0.5, display: 'block', fontFamily: `'JetBrains Mono', monospace` }}>
              {trade.instrumentName && trade.instrumentName !== trade.symbol ? `${trade.instrumentName} • ` : ''}{trade.accountName} • {trade.exchange} ({trade.marketSegment}) • {trade.tradeDate}
            </Typography>
          </Box>
        </Box>

        {/* Action Buttons */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          {!caps.isArchived && (trade.status === 'OPEN' || trade.status === 'PLANNED') && (
            <Button
              variant="contained"
              color="primary"
              size="small"
              onClick={() => setIsQuickCloseOpen(true)}
              startIcon={<CheckCircleRoundedIcon fontSize="small" />}
              sx={{ fontWeight: 700, fontSize: '0.75rem', borderRadius: 2 }}
            >
              {liveMetric?.currentLtp ? `Close @ LTP (${currSym}${liveMetric.currentLtp})` : 'Close Trade'}
            </Button>
          )}
          {!caps.isArchived && trade.status === 'CLOSED' && (
            <Button
              variant="outlined"
              size="small"
              onClick={() => generateAutoChartMutation.mutate()}
              disabled={generateAutoChartMutation.isPending}
              startIcon={
                generateAutoChartMutation.isPending ? (
                  <CircularProgress size={13} color="inherit" />
                ) : (
                  <ElectricBoltRoundedIcon fontSize="small" sx={{ color: '#06b6d4' }} />
                )
              }
              sx={{
                fontWeight: 700,
                fontSize: '0.75rem',
                borderColor: 'rgba(6, 182, 212, 0.4)',
                color: '#06b6d4',
                '&:hover': {
                  borderColor: '#06b6d4',
                  bgcolor: 'rgba(6, 182, 212, 0.08)',
                },
              }}
            >
              {generateAutoChartMutation.isPending
                ? 'Generating...'
                : trade.attachments?.some((a: any) => a.category === 'AUTO_CHART')
                ? 'Regenerate Auto Chart'
                : 'Generate Auto Chart'}
            </Button>
          )}
          <Button
            variant="outlined"
            size="small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                toast.success('Copied to clipboard!');
              } catch {
                toast.error('Failed to copy to clipboard.');
              }
            }}
            startIcon={<LinkIcon fontSize="small" />}
            sx={{ fontWeight: 600, fontSize: '0.75rem' }}
          >
            Copy Link
          </Button>
          {!caps.isArchived && (
            <>
              {trade?.status === 'CLOSED' && (
                <Button
                  variant={trade?.review?.isReviewed ? 'contained' : 'outlined'}
                  color="success"
                  size="small"
                  disabled={markReviewedMutation.isPending}
                  onClick={() => markReviewedMutation.mutate(!Boolean(trade?.review?.isReviewed))}
                  startIcon={<CheckCircleRoundedIcon fontSize="small" />}
                  sx={{ fontWeight: 700, fontSize: '0.75rem' }}
                >
                  {trade?.review?.isReviewed ? 'Reviewed' : 'Mark Reviewed'}
                </Button>
              )}
              <Button
                variant="outlined"
                size="small"
                onClick={() => duplicateMutation.mutate()}
                startIcon={<ContentCopyIcon fontSize="small" />}
                sx={{ fontWeight: 600, fontSize: '0.75rem' }}
              >
                Duplicate
              </Button>
              <Button
                variant="outlined"
                size="small"
                onClick={() => setIsEditModalOpen(true)}
                startIcon={<EditIcon fontSize="small" />}
                sx={{ fontWeight: 600, fontSize: '0.75rem' }}
              >
                Edit
              </Button>
              <Button
                variant="outlined"
                color="error"
                size="small"
                onClick={() => setShowDeleteConfirm(true)}
                startIcon={<DeleteOutlineIcon fontSize="small" />}
                sx={{ fontWeight: 600, fontSize: '0.75rem' }}
              >
                Delete
              </Button>
            </>
          )}
        </Box>
      </Box>

      {/* Live Open Position Monitor Card (When Trade is OPEN) */}
      {isOpenTrade && liveMetric && caps.live.watcher && (
        <Card
          sx={{
            p: 2.5,
            borderRadius: '16px',
            border: '1px solid',
            borderColor: isDark ? alpha('#3B82F6', 0.3) : alpha('#3B82F6', 0.35),
            background: isDark
              ? 'linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 41, 59, 0.9) 100%)'
              : 'linear-gradient(135deg, #FFFFFF 0%, #F0F9FF 100%)',
            boxShadow: isDark
              ? '0 8px 32px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.05)'
              : '0 4px 20px rgba(59, 130, 246, 0.1)',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          {/* Top accent bar */}
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 3,
              background: liveMetric.floatingNetPnL >= 0
                ? 'linear-gradient(90deg, #10B981, #06B6D4)'
                : 'linear-gradient(90deg, #F43F5E, #FB923C)',
            }}
          />

          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Box
                sx={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  bgcolor: '#10B981',
                  boxShadow: '0 0 10px #10B981',
                  animation: 'pulse 1.8s infinite',
                  '@keyframes pulse': {
                    '0%': { transform: 'scale(0.95)', opacity: 0.8 },
                    '50%': { transform: 'scale(1.3)', opacity: 1 },
                    '100%': { transform: 'scale(0.95)', opacity: 0.8 },
                  },
                }}
              />
              <Typography variant="subtitle2" sx={{ fontWeight: 800, letterSpacing: -0.2 }}>
                LIVE EXECUTION MONITOR
              </Typography>
              <Chip
                label={liveMetric.provider === 'FYERS' ? 'FYERS LIVE' : liveMetric.provider === 'ANGEL_ONE' ? 'ANGEL ONE LIVE' : 'SIMULATED TICK'}
                size="small"
                sx={{
                  height: 20,
                  fontSize: '0.65rem',
                  fontWeight: 800,
                  color: liveMetric.provider === 'FYERS' ? '#10B981' : liveMetric.provider === 'ANGEL_ONE' ? '#0EA5E9' : '#F59E0B',
                  bgcolor: alpha(liveMetric.provider === 'FYERS' ? '#10B981' : liveMetric.provider === 'ANGEL_ONE' ? '#0EA5E9' : '#F59E0B', 0.12),
                  borderRadius: '4px',
                }}
              />
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Tooltip title="Refresh live quote now" arrow>
                <IconButton
                  size="small"
                  onClick={() => refetchLiveMetric()}
                  sx={{
                    animation: isFetchingLive ? 'spin 1s linear infinite' : 'none',
                    '@keyframes spin': { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } },
                  }}
                >
                  <SyncRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>

              <Button
                variant="contained"
                size="small"
                color="primary"
                startIcon={<CheckCircleRoundedIcon />}
                onClick={() => setIsQuickCloseOpen(true)}
                sx={{ fontWeight: 700, fontSize: '0.75rem', borderRadius: 2 }}
              >
                Close @ LTP ({currSym}{liveMetric.currentLtp})
              </Button>
            </Box>
          </Box>

          <Grid container spacing={2.5}>
            {/* Current LTP & Price Delta */}
            <Grid size={{ xs: 6, sm: 3 }}>
              <Tooltip title="Last Traded Price received live from market feed" arrow>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 0.5, cursor: 'help' }}>
                  CURRENT LTP
                </Typography>
              </Tooltip>
              <Typography
                variant="h5"
                sx={{
                  fontWeight: 800,
                  fontFamily: `'JetBrains Mono', monospace`,
                  color: liveMetric.priceDeltaPoints >= 0 ? '#10B981' : '#F43F5E',
                  mt: 0.5,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.5,
                }}
              >
                {currSym}{liveMetric.currentLtp}
                {liveMetric.priceDeltaPoints >= 0 ? (
                  <TrendingUpRoundedIcon fontSize="small" />
                ) : (
                  <TrendingDownRoundedIcon fontSize="small" />
                )}
              </Typography>
              <Typography variant="caption" sx={{ color: liveMetric.priceDeltaPoints >= 0 ? '#10B981' : '#F43F5E', fontWeight: 700 }}>
                {liveMetric.priceDeltaPoints >= 0 ? '+' : ''}{liveMetric.priceDeltaPoints} pts ({liveMetric.priceDeltaPercent >= 0 ? '+' : ''}{liveMetric.priceDeltaPercent}%)
              </Typography>
            </Grid>

            {/* Floating Net MTM */}
            <Grid size={{ xs: 6, sm: 3 }}>
              <Tooltip title="Mark-to-Market unrealized profit or loss if position were closed at current price" arrow>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 0.5, cursor: 'help' }}>
                  FLOATING NET MTM
                </Typography>
              </Tooltip>
              <Typography
                variant="h5"
                sx={{
                  fontWeight: 800,
                  fontFamily: `'JetBrains Mono', monospace`,
                  color: liveMetric.floatingNetPnL >= 0 ? '#10B981' : '#F43F5E',
                  mt: 0.5,
                }}
              >
                {liveMetric.floatingNetPnL >= 0 ? '+' : ''}{formatCurrency(liveMetric.floatingNetPnL, tradeCurrency)}
              </Typography>
              {liveMetric.unrealizedR !== null && (
                <Typography variant="caption" sx={{ color: liveMetric.floatingNetPnL >= 0 ? '#10B981' : '#F43F5E', fontWeight: 700 }}>
                  {liveMetric.unrealizedR >= 0 ? '+' : ''}{liveMetric.unrealizedR} R
                </Typography>
              )}
            </Grid>

            {/* Distance to Stop Loss */}
            <Grid size={{ xs: 6, sm: 3 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Tooltip title="Buffer distance in price points between current market price and Stop Loss level" arrow>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, cursor: 'help' }}>
                    DISTANCE TO SL
                  </Typography>
                </Tooltip>
                <Chip
                  label={liveMetric.stopThreatLevel}
                  size="small"
                  sx={{
                    height: 18,
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    color: liveMetric.stopThreatLevel === 'SAFE' ? '#10B981' : liveMetric.stopThreatLevel === 'ATTENTION' ? '#F59E0B' : '#EF4444',
                    bgcolor: alpha(liveMetric.stopThreatLevel === 'SAFE' ? '#10B981' : liveMetric.stopThreatLevel === 'ATTENTION' ? '#F59E0B' : '#EF4444', 0.12),
                    borderRadius: '4px',
                  }}
                />
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                {liveMetric.distanceToStopPoints !== null
                  ? `${liveMetric.distanceToStopPoints} pts`
                  : 'No Stop Set'}
              </Typography>
              {liveMetric.distanceToStopTicks !== null && (
                <Typography variant="caption" color="text.secondary">
                  {liveMetric.distanceToStopTicks} ticks buffer (SL: {currSym}{liveMetric.stopLoss})
                </Typography>
              )}
            </Grid>

            {/* Distance to Target */}
            <Grid size={{ xs: 6, sm: 3 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Tooltip title="Distance in price points between current market price and Take Profit target" arrow>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, cursor: 'help' }}>
                    DISTANCE TO TARGET
                  </Typography>
                </Tooltip>
                {liveMetric.targetProgressPercent !== null && (
                  <Typography variant="caption" sx={{ fontWeight: 700, color: '#3B82F6' }}>
                    {liveMetric.targetProgressPercent}%
                  </Typography>
                )}
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                {liveMetric.distanceToTargetPoints !== null
                  ? `${Math.abs(liveMetric.distanceToTargetPoints)} pts`
                  : 'No Target Set'}
              </Typography>
              {liveMetric.distanceToTargetTicks !== null && (
                <Typography variant="caption" color="text.secondary">
                  {Math.abs(liveMetric.distanceToTargetTicks)} ticks remaining (Target: {currSym}{liveMetric.target})
                </Typography>
              )}
            </Grid>
          </Grid>
        </Card>
      )}

      {/* Summary KPI Banner */}
      <Card sx={{ p: 2.5 }}>
        <Grid container spacing={2.5}>
          <Grid size={{ xs: 6, sm: 2.4 }}>
            <Tooltip title="Total closed profit or loss after deducting all broker fees and commissions" arrow>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', cursor: 'help' }}>
                Net Realized P&L
              </Typography>
            </Tooltip>
            <Typography
              variant="h5"
              sx={{
                fontWeight: 800,
                fontFamily: `'JetBrains Mono', monospace`,
                color: isWin ? muiTheme.palette.profit.main : isLoss ? muiTheme.palette.loss.main : muiTheme.palette.text.primary,
                mt: 0.5,
              }}
            >
              {formatCurrency(effectiveNetPnL, trade.currency)}
            </Typography>
          </Grid>

          <Grid size={{ xs: 6, sm: 2.4 }}>
            <Tooltip title="Gross profit or loss calculated purely from price difference (Exit Price minus Entry Price times Volume)" arrow>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', cursor: 'help' }}>
                Gross P&L
              </Typography>
            </Tooltip>
            <Typography variant="h6" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.text.primary, mt: 0.5 }}>
              {formatCurrency(effectiveGrossPnL, trade.currency)}
            </Typography>
          </Grid>

          <Grid size={{ xs: 6, sm: 2.4 }}>
            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <Tooltip title="Total broker commissions, exchange turnover costs, GST, and overnight swap fees deducted" arrow>
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', cursor: 'help' }}>
                  Total Costs
                </Typography>
              </Tooltip>
              <HelpHint hintKey="trade.fees.autoManual" />
            </Box>
            <Typography variant="h6" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.text.secondary, mt: 0.5 }}>
              {formatCurrency(trade.calculated?.totalCosts, trade.currency)}
            </Typography>
          </Grid>

          <Grid size={{ xs: 6, sm: 2.4 }}>
            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <Tooltip title="Realized Return-to-Risk multiple (Net P&L divided by Initial Planned Stop Loss Dollar Risk)" arrow>
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', cursor: 'help' }}>
                  Realized R
                </Typography>
              </Tooltip>
              <HelpHint hintKey="metric.rMultiple" />
            </Box>
            <Typography variant="h6" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.text.primary, mt: 0.5 }}>
              {formatR(effectiveRealizedR)}
            </Typography>
          </Grid>

          <Grid size={{ xs: 6, sm: 2.4 }}>
            <Tooltip title="Total elapsed holding time from first entry execution fill to final closing exit fill" arrow>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', cursor: 'help' }}>
                Duration
              </Typography>
            </Tooltip>
            <Typography variant="h6" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.text.primary, mt: 0.5 }}>
              {trade.calculated?.holdingTimeMinutes ? `${trade.calculated.holdingTimeMinutes}m` : '—'}
            </Typography>
          </Grid>
        </Grid>
      </Card>

      {/* Primary Interactive Candlestick Chart */}
      <TradeInteractiveChart
        trade={trade}
        attachments={trade.attachments || []}
        onRefreshTrade={() => queryClient.invalidateQueries({ queryKey: ['trade', id] })}
      />

      {/* AI Trade & Chart Copilot Panel */}
      <TradeAiCopilotPanel
        trade={trade}
        onTradeUpdated={() => {
          queryClient.invalidateQueries({ queryKey: ['trade', id] });
          queryClient.invalidateQueries({ queryKey: ['trades'] });
          queryClient.invalidateQueries({ queryKey: ['strategy'] });
        }}
      />

      {/* Playbook Strategy & Setup Variant Classification Card */}
      <Card sx={{ p: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 2, mb: 2, borderBottom: `1px solid ${muiTheme.palette.divider}`, flexWrap: 'wrap', gap: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <AccountTreeRoundedIcon sx={{ color: 'primary.main', fontSize: 22 }} />
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Typography variant="h6" sx={{ fontWeight: 800, fontSize: '1rem', lineHeight: 1.2 }}>
                  Playbook Strategy & Setup Variant
                </Typography>
                <HelpHint hintKey="strategy.edgeVerdict" />
              </Box>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                Classification, structural criteria, and post-trade execution adherence
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button
              size="small"
              variant="contained"
              color="primary"
              disabled={autoClassifyMutation.isPending}
              onClick={() => autoClassifyMutation.mutate()}
              startIcon={autoClassifyMutation.isPending ? <CircularProgress size={14} color="inherit" /> : <AutoAwesomeRoundedIcon fontSize="small" />}
              sx={{ borderRadius: 1.5, fontSize: '0.75rem', fontWeight: 700, textTransform: 'none' }}
            >
              {autoClassifyMutation.isPending ? 'Detecting 4H + 5M...' : 'Auto-Detect Setup (4H + 5M)'}
            </Button>
            {trade.strategyId && (
              <Button
                component={RouterLink}
                to={`/strategies/${trade.strategyId}/analytics`}
                state={{ from: `/trades/${trade.id || trade._id}` }}
                size="small"
                variant="outlined"
                startIcon={<InsightsRoundedIcon fontSize="small" />}
                sx={{ borderRadius: 1.5, fontSize: '0.75rem', fontWeight: 700 }}
              >
                Variant Analytics
              </Button>
            )}
            <Chip
              label={trade.setup?.variantStatus || 'UNCLASSIFIED'}
              size="small"
              color={
                trade.setup?.variantStatus === 'CLASSIFIED'
                  ? 'success'
                  : trade.setup?.variantStatus === 'NOT_APPLICABLE'
                  ? 'default'
                  : 'warning'
              }
              sx={{ fontWeight: 800, fontSize: '0.6875rem' }}
            />
          </Box>
        </Box>

        <Grid container spacing={2.5}>
          {/* Strategy Details */}
          <Grid size={{ xs: 12, md: 6 }}>
            <Box sx={{ p: 2, borderRadius: 2, bgcolor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)', border: `1px solid ${muiTheme.palette.divider}`, height: '100%' }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'text.secondary', display: 'block', mb: 1 }}>
                Parent Strategy
              </Typography>
              <Typography variant="subtitle1" sx={{ fontWeight: 800, color: 'text.primary', mb: 0.5 }}>
                {strategy?.name || trade.strategyName || 'None / Discretionary'}
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.8125rem', mb: 1.5 }}>
                {strategy?.description || 'No parent strategy description logged.'}
              </Typography>

              {strategy?.minRiskReward && (
                <Chip
                  label={`Strategy Target R:R 1:${strategy.minRiskReward}`}
                  size="small"
                  variant="outlined"
                  sx={{ height: 20, fontSize: '0.625rem', fontWeight: 600 }}
                />
              )}
            </Box>
          </Grid>

          {/* Setup Variant Details */}
          <Grid size={{ xs: 12, md: 6 }}>
            <Box sx={{ p: 2, borderRadius: 2, bgcolor: isDark ? 'rgba(99, 102, 241, 0.04)' : 'rgba(99, 102, 241, 0.02)', border: `1px solid ${isDark ? 'rgba(99, 102, 241, 0.2)' : 'rgba(99, 102, 241, 0.15)'}`, height: '100%' }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'primary.main', display: 'block', mb: 1 }}>
                Child Setup Variant
              </Typography>

              {trade.setup?.variantKey ? (
                <>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                      {currentVariant?.name || trade.setup.variantKey}
                    </Typography>
                    <Chip
                      label={trade.setup.variantKey}
                      size="small"
                      color="primary"
                      sx={{ height: 20, fontSize: '0.6875rem', fontWeight: 700 }}
                    />
                  </Box>

                  {currentVariant?.description && (
                    <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.8125rem', mb: 1.5 }}>
                      {currentVariant.description}
                    </Typography>
                  )}

                  {/* Attributes chips */}
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1 }}>
                    {trade.setup.htfBias && (
                      <Chip label={`HTF Bias: ${trade.setup.htfBias}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                    {trade.setup.executionTimeframe && (
                      <Chip label={`Execution TF: ${trade.setup.executionTimeframe}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                    {trade.setup.liquiditySide && trade.setup.liquiditySide !== 'NONE' && (
                      <Chip label={`Liquidity: ${trade.setup.liquiditySide}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                    {trade.setup.patternType && (
                      <Chip label={`Pattern: ${trade.setup.patternType}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                    {trade.setup.secondLegStatus && trade.setup.secondLegStatus !== 'NOT_APPLICABLE' && (
                      <Chip label={`Second Leg: ${trade.setup.secondLegStatus}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                    {trade.setup.entryModel && (
                      <Chip label={`Model: ${trade.setup.entryModel}`} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.625rem' }} />
                    )}
                  </Box>
                </>
              ) : (
                <Box sx={{ py: 1 }}>
                  <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1.5 }}>
                    This trade does not have an assigned setup variant.
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <Button
                      size="small"
                      variant="contained"
                      color="primary"
                      disabled={autoClassifyMutation.isPending}
                      onClick={() => autoClassifyMutation.mutate()}
                      startIcon={autoClassifyMutation.isPending ? <CircularProgress size={14} color="inherit" /> : <AutoAwesomeRoundedIcon fontSize="small" />}
                      sx={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'none' }}
                    >
                      {autoClassifyMutation.isPending ? 'Detecting 4H + 5M...' : 'Auto-Detect Setup (4H + 5M)'}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => setIsEditModalOpen(true)}
                      sx={{ fontSize: '0.75rem', fontWeight: 700 }}
                    >
                      Assign Setup Variant
                    </Button>
                  </Box>
                </Box>
              )}
            </Box>
          </Grid>
        </Grid>

        {/* Audit Log / Classification Events */}
        {(() => {
          const classificationEvents = (trade.auditLog || []).filter(
            (log: any) =>
              log.event === 'CLASSIFIED' ||
              log.action === 'CLASSIFIED' ||
              log.action === 'AUTO_CLASSIFIED'
          );
          if (classificationEvents.length === 0) return null;

          return (
            <Box sx={{ mt: 2.5, pt: 2, borderTop: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'text.secondary', display: 'block', mb: 1 }}>
                Setup Classification Audit History
              </Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 1.5 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontSize: '0.6875rem', fontWeight: 700 }}>Timestamp</TableCell>
                      <TableCell sx={{ fontSize: '0.6875rem', fontWeight: 700 }}>Action</TableCell>
                      <TableCell sx={{ fontSize: '0.6875rem', fontWeight: 700 }}>Variant Transition</TableCell>
                      <TableCell sx={{ fontSize: '0.6875rem', fontWeight: 700 }}>Status</TableCell>
                      <TableCell sx={{ fontSize: '0.6875rem', fontWeight: 700 }}>Reason / Notes</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {classificationEvents.map((evt: any, idx: number) => (
                      <TableRow key={idx}>
                        <TableCell sx={{ fontFamily: `'JetBrains Mono', monospace`, fontSize: '0.6875rem', whiteSpace: 'nowrap' }}>
                          {evt.timestamp ? new Date(evt.timestamp).toLocaleString() : '—'}
                        </TableCell>
                        <TableCell sx={{ fontSize: '0.75rem', fontWeight: 600 }}>
                          {evt.event || evt.action || 'CLASSIFIED'}
                        </TableCell>
                        <TableCell sx={{ fontFamily: `'JetBrains Mono', monospace`, fontSize: '0.75rem' }}>
                          {evt.previousVariantKey ? (
                            <span>{evt.previousVariantKey} &rarr; <strong>{evt.newVariantKey || 'None'}</strong></span>
                          ) : (
                            <strong>{evt.newVariantKey || 'Initial'}</strong>
                          )}
                        </TableCell>
                        <TableCell>
                          <Chip label={evt.newStatus || 'CLASSIFIED'} size="small" sx={{ height: 18, fontSize: '0.5625rem', fontWeight: 700 }} />
                        </TableCell>
                        <TableCell sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>
                          {evt.reason || 'Manual user classification'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          );
        })()}
      </Card>

      {/* Execution Parameters & Risk Management Row */}
      <Grid container spacing={3}>
        {/* Execution Parameters */}
        <Grid size={{ xs: 12, lg: 6 }}>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 2, mb: 2, borderBottom: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: 1 }}>
                <AttachMoneyIcon fontSize="small" sx={{ color: muiTheme.palette.primary.main }} />
                Execution Parameters
              </Typography>
              <Chip
                label={`${trade.executionMode} MODE`}
                size="small"
                sx={{ fontSize: '0.625rem', fontWeight: 700, height: 20 }}
              />
            </Box>

            <Grid container spacing={2} sx={{ mb: 2.5 }}>
              <Grid size={{ xs: 3 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Entry Price</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                    {formatPrice(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice)}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 3 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Exit Price</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                    {formatPrice(trade.simpleExecution?.exitPrice ?? trade.calculated?.averageExitPrice)}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 3 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Quantity</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                    {formatPrice(trade.simpleExecution?.quantity ?? trade.calculated?.closedQuantity)}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 3 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Multiplier</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                    x{trade.simpleExecution?.contractMultiplier || 1}
                  </Typography>
                </Box>
              </Grid>
            </Grid>

            {/* Itemized Charges */}
            <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}`, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(15, 23, 42, 0.02)' }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: muiTheme.palette.text.secondary, display: 'block', mb: 1 }}>
                Trading Costs Itemization
              </Typography>
              <Grid container spacing={2}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Brokerage</Typography>
                  <Typography variant="body2" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 600 }}>
                    {formatCurrency(trade.simpleExecution?.brokerage)}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Exchange</Typography>
                  <Typography variant="body2" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 600 }}>
                    {formatCurrency(trade.simpleExecution?.exchangeFees)}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Taxes (STT/GST)</Typography>
                  <Typography variant="body2" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 600 }}>
                    {formatCurrency(trade.simpleExecution?.taxes)}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Other Fees</Typography>
                  <Typography variant="body2" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 600 }}>
                    {formatCurrency(trade.simpleExecution?.otherFees)}
                  </Typography>
                </Grid>
              </Grid>
            </Box>
          </Card>
        </Grid>

        {/* Risk Management & Rationale */}
        <Grid size={{ xs: 12, lg: 6 }}>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 2, mb: 2, borderBottom: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: 1 }}>
                <SecurityIcon fontSize="small" sx={{ color: muiTheme.palette.primary.main }} />
                Planned Risk vs Outcome
              </Typography>
            </Box>

            <Grid container spacing={2} sx={{ mb: 2.5 }}>
              <Grid size={{ xs: 4 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Initial Stop Loss</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.75, mt: 0.5, flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.loss.main }}>
                      {trade.risk?.initialStopLoss || '—'}
                    </Typography>
                    {trade.risk?.initialStopSource === 'BROKER_ORDERBOOK' && (
                      <Tooltip title="Auto-fetched from FYERS orderbook. Click to override manually.">
                        <Chip
                          label="from broker order"
                          size="small"
                          onClick={() => setIsEditModalOpen(true)}
                          sx={{
                            height: 18,
                            fontSize: '0.625rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : 'rgba(14, 165, 233, 0.15)',
                            color: isDark ? '#38bdf8' : '#0284c7',
                            border: '1px solid rgba(56, 189, 248, 0.3)',
                            '&:hover': {
                              backgroundColor: isDark ? 'rgba(56, 189, 248, 0.25)' : 'rgba(14, 165, 233, 0.25)',
                            },
                          }}
                        />
                      </Tooltip>
                    )}
                  </Box>
                </Box>
              </Grid>
              <Grid size={{ xs: 4 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Planned Target</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.profit.main, mt: 0.5 }}>
                    {trade.risk?.plannedTarget || '—'}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 4 }}>
                <Box sx={{ p: 1.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.03)', textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Risk Budget</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                    {formatCurrency(trade.risk?.riskBudgetAmount)}
                  </Typography>
                </Box>
              </Grid>
            </Grid>

            {/* Technical Rationale */}
            <Box>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: muiTheme.palette.text.secondary, display: 'block', mb: 1 }}>
                Technical Thesis & Entry Rationale
              </Typography>
              <Box
                sx={{
                  p: 2,
                  borderRadius: 2,
                  border: `1px solid ${muiTheme.palette.divider}`,
                  backgroundColor: isDark ? 'rgba(17, 24, 39, 0.6)' : 'rgba(248, 250, 252, 0.8)',
                  color: muiTheme.palette.text.primary,
                  fontSize: '0.8125rem',
                  lineHeight: 1.6,
                }}
              >
                {trade.thesis?.entryRationale || 'No written entry rationale logged for this trade.'}
              </Box>

              {trade.thesis?.confluences && trade.thesis.confluences.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
                  {trade.thesis.confluences.map((c: string) => (
                    <Chip key={c} label={c} size="small" sx={{ fontSize: '0.6875rem', fontWeight: 600, height: 22 }} />
                  ))}
                </Box>
              )}
            </Box>
          </Card>
        </Grid>
      </Grid>

      {/* Execution Slippage & Fill Quality Card */}
      {(() => {
        const slippage = trade.calculated?.slippage;
        const hasData = Boolean(slippage?.hasSlippageData);
        const totalDrag = slippage?.totalSlippageCost || 0;
        const isNetAdverse = totalDrag > 0.01;
        const isNetFavorable = totalDrag < -0.01;

        return (
          <Card sx={{ p: 2.5, borderRadius: 2.5 }}>
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                pb: 2,
                mb: 2,
                borderBottom: `1px solid ${muiTheme.palette.divider}`,
                flexWrap: 'wrap',
                gap: 1.5,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <TrackChangesRoundedIcon sx={{ color: 'primary.main', fontSize: 22 }} />
                <Box>
                  <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
                    Execution Slippage & Fill Quality
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    Quantifies market execution latency and price fill divergence from pre-trade planned levels
                  </Typography>
                </Box>
              </Box>

              <Chip
                label={hasData ? (isNetAdverse ? `Adverse Drag: ${formatCurrency(totalDrag, tradeCurrency)}` : isNetFavorable ? `Price Improved: ${formatCurrency(Math.abs(totalDrag), tradeCurrency)}` : 'Zero Slippage') : 'No Planned Levels Logged'}
                size="small"
                sx={{
                  fontWeight: 700,
                  fontSize: '0.6875rem',
                  backgroundColor: !hasData
                    ? (isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)')
                    : isNetAdverse
                    ? muiTheme.palette.loss.bg
                    : isNetFavorable
                    ? muiTheme.palette.profit.bg
                    : (isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'),
                  color: !hasData
                    ? 'text.secondary'
                    : isNetAdverse
                    ? muiTheme.palette.loss.main
                    : isNetFavorable
                    ? muiTheme.palette.profit.main
                    : 'text.primary',
                }}
              />
            </Box>

            {hasData ? (
              <Grid container spacing={2.5}>
                {/* Entry Slippage Column */}
                <Grid size={{ xs: 12, md: 4 }}>
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      border: `1px solid ${muiTheme.palette.divider}`,
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)',
                      height: '100%',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase' }}>
                        Entry Slippage
                      </Typography>
                      {slippage?.entrySlippagePoints !== undefined && (
                        <Chip
                          label={slippage.isEntryAdverse ? 'Adverse' : slippage.entrySlippagePoints < 0 ? 'Favorable' : 'Exact'}
                          size="small"
                          sx={{
                            height: 18,
                            fontSize: '0.625rem',
                            fontWeight: 700,
                            color: slippage.isEntryAdverse ? muiTheme.palette.loss.main : slippage.entrySlippagePoints < 0 ? muiTheme.palette.profit.main : 'text.secondary',
                            backgroundColor: slippage.isEntryAdverse ? muiTheme.palette.loss.bg : slippage.entrySlippagePoints < 0 ? muiTheme.palette.profit.bg : 'transparent',
                          }}
                        />
                      )}
                    </Box>

                    <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace` }}>
                      {slippage?.entrySlippageCost !== undefined
                        ? formatCurrency(slippage.entrySlippageCost, tradeCurrency)
                        : '—'}
                    </Typography>

                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.5 }}>
                      {slippage?.entrySlippagePoints !== undefined
                        ? `${slippage.entrySlippagePoints > 0 ? '+' : ''}${slippage.entrySlippagePoints} pts (${slippage.entrySlippagePercent ?? 0}%)`
                        : 'Planned entry was not set'}
                    </Typography>

                    <Box sx={{ mt: 1.5, pt: 1, borderTop: `1px dashed ${muiTheme.palette.divider}`, fontSize: '0.75rem', color: 'text.secondary' }}>
                      Planned: <strong>{trade.risk?.plannedEntryPrice ? `${currSym}${trade.risk.plannedEntryPrice}` : 'N/A'}</strong> • Fill: <strong>{currSym}{trade.calculated?.averageEntryPrice || trade.simpleExecution?.entryPrice}</strong>
                    </Box>
                  </Box>
                </Grid>

                {/* Exit Slippage Column */}
                <Grid size={{ xs: 12, md: 4 }}>
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      border: `1px solid ${muiTheme.palette.divider}`,
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)',
                      height: '100%',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase' }}>
                        Exit Slippage
                      </Typography>
                      {slippage?.exitSlippagePoints !== undefined && (
                        <Chip
                          label={slippage.isExitAdverse ? 'Adverse' : slippage.exitSlippagePoints < 0 ? 'Favorable' : 'Exact'}
                          size="small"
                          sx={{
                            height: 18,
                            fontSize: '0.625rem',
                            fontWeight: 700,
                            color: slippage.isExitAdverse ? muiTheme.palette.loss.main : slippage.exitSlippagePoints < 0 ? muiTheme.palette.profit.main : 'text.secondary',
                            backgroundColor: slippage.isExitAdverse ? muiTheme.palette.loss.bg : slippage.exitSlippagePoints < 0 ? muiTheme.palette.profit.bg : 'transparent',
                          }}
                        />
                      )}
                    </Box>

                    <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace` }}>
                      {slippage?.exitSlippageCost !== undefined
                        ? formatCurrency(slippage.exitSlippageCost, tradeCurrency)
                        : '—'}
                    </Typography>

                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.5 }}>
                      {slippage?.exitSlippagePoints !== undefined
                        ? `${slippage.exitSlippagePoints > 0 ? '+' : ''}${slippage.exitSlippagePoints} pts (${slippage.exitSlippagePercent ?? 0}%)`
                        : trade.status === 'OPEN' ? 'Trade still open' : 'No planned stop/target'}
                    </Typography>

                    <Box sx={{ mt: 1.5, pt: 1, borderTop: `1px dashed ${muiTheme.palette.divider}`, fontSize: '0.75rem', color: 'text.secondary' }}>
                      Plan Ref: <strong>{trade.risk?.initialStopLoss ? `SL ${currSym}${trade.risk.initialStopLoss}` : trade.risk?.plannedTarget ? `TP ${currSym}${trade.risk.plannedTarget}` : 'N/A'}</strong> • Fill: <strong>{trade.calculated?.averageExitPrice ? `${currSym}${trade.calculated.averageExitPrice}` : 'N/A'}</strong>
                    </Box>
                  </Box>
                </Grid>

                {/* Total Net Impact Column */}
                <Grid size={{ xs: 12, md: 4 }}>
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      border: `1px solid ${muiTheme.palette.divider}`,
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)',
                      height: '100%',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase' }}>
                        Net P&L Drag
                      </Typography>
                    </Box>

                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 800,
                        fontFamily: `'JetBrains Mono', monospace`,
                        color: isNetAdverse ? muiTheme.palette.loss.main : isNetFavorable ? muiTheme.palette.profit.main : 'text.primary',
                      }}
                    >
                      {formatCurrency(totalDrag, tradeCurrency)}
                    </Typography>

                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.5 }}>
                      {slippage?.summaryText || (isNetAdverse ? 'Adverse execution cost' : isNetFavorable ? 'Net favorable execution' : 'Executed at exact planned prices')}
                    </Typography>

                    <Box sx={{ mt: 1.5, pt: 1, borderTop: `1px dashed ${muiTheme.palette.divider}`, fontSize: '0.75rem', color: 'text.secondary' }}>
                      Units: <strong>{trade.simpleExecution?.quantity || trade.calculated?.closedQuantity || 1}</strong> • Mult: <strong>{trade.simpleExecution?.contractMultiplier || 1}</strong>
                    </Box>
                  </Box>
                </Grid>
              </Grid>
            ) : (
              <Box
                sx={{
                  p: 2,
                  borderRadius: 2,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                }}
              >
                <TuneRoundedIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.8125rem' }}>
                  No planned entry or stop loss price was set prior to fill. Provide planned prices during trade logging or when using setup templates to measure execution slippage.
                </Typography>
              </Box>
            )}

            {/* Execution Fills Timeline */}
            {Array.isArray(trade.fills) && trade.fills.length > 0 && (
              <Box sx={{ mt: 2.5, pt: 2, borderTop: `1px solid ${muiTheme.palette.divider}` }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5, flexWrap: 'wrap', gap: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, fontSize: '0.8125rem', color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Execution Fills Timeline ({trade.fills.length} Fill{trade.fills.length > 1 ? 's' : ''})
                  </Typography>
                  <Chip
                    label={trade.executionMode === 'ADVANCED' ? 'Advanced FIFO Fills' : 'Matched Execution Fills'}
                    size="small"
                    variant="outlined"
                    sx={{ fontSize: '0.625rem', height: 20, fontWeight: 600 }}
                  />
                </Box>
                <Box sx={{ overflowX: 'auto', borderRadius: 1.5, border: `1px solid ${muiTheme.palette.divider}` }}>
                  <Table size="small">
                    <TableHead sx={{ bgcolor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)' }}>
                      <TableRow>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Type</TableCell>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Price</TableCell>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Quantity</TableCell>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Execution Time</TableCell>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Fees / Taxes</TableCell>
                        <TableCell sx={{ py: 1, fontSize: '0.6875rem', fontWeight: 700 }}>Notes</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {trade.fills.map((fill: any, idx: number) => {
                        const isEntry = String(fill.type || '').toUpperCase() === 'ENTRY';
                        const fillPrice = Number(fill.price || 0);
                        const fillQty = Number(fill.quantity || 0);
                        const fillFee = Number((fill.brokerage || 0) + (fill.exchangeFee || 0) + (fill.taxes || 0) || fill.fee || 0);
                        return (
                          <TableRow key={fill.fillId || fill._id || idx} hover>
                            <TableCell sx={{ py: 0.85 }}>
                              <Chip
                                label={isEntry ? 'BUY / ENTRY' : 'SELL / EXIT'}
                                size="small"
                                sx={{
                                  fontWeight: 800,
                                  fontSize: '0.625rem',
                                  height: 20,
                                  bgcolor: isEntry ? 'rgba(16, 185, 129, 0.15)' : 'rgba(244, 63, 94, 0.15)',
                                  color: isEntry ? '#10b981' : '#f43f5e',
                                  border: `1px solid ${isEntry ? 'rgba(16, 185, 129, 0.3)' : 'rgba(244, 63, 94, 0.3)'}`,
                                }}
                              />
                            </TableCell>
                            <TableCell sx={{ py: 0.85, fontWeight: 700, fontFamily: '"JetBrains Mono", monospace', fontSize: '0.75rem' }}>
                              {formatPrice(fillPrice, tradeCurrency)}
                            </TableCell>
                            <TableCell sx={{ py: 0.85, fontFamily: '"JetBrains Mono", monospace', fontSize: '0.75rem' }}>
                              {fillQty}
                            </TableCell>
                            <TableCell sx={{ py: 0.85, color: 'text.secondary', fontSize: '0.75rem' }}>
                              {fill.timestamp ? new Date(fill.timestamp).toLocaleString() : '—'}
                            </TableCell>
                            <TableCell sx={{ py: 0.85, color: 'text.secondary', fontSize: '0.75rem' }}>
                              {fillFee > 0 ? formatCurrency(fillFee, tradeCurrency) : '—'}
                            </TableCell>
                            <TableCell sx={{ py: 0.85, color: 'text.secondary', fontSize: '0.75rem' }}>
                              {fill.notes || '—'}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </Box>
              </Box>
            )}
          </Card>
        );
      })()}

      {/* Excursion Analytics & Execution Quality Card */}
      {(() => {
        const exc = trade.calculated?.excursion;
        const isComputed = exc?.status === 'COMPUTED';
        const isPending = exc?.status === 'PENDING';
        const isUnavailable = exc?.status === 'UNAVAILABLE';
        const isErrorState = exc?.status === 'ERROR';

        return (
          <Card sx={{ p: 2.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 2, mb: 2, borderBottom: `1px solid ${muiTheme.palette.divider}`, flexWrap: 'wrap', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <TimelineRoundedIcon sx={{ color: 'primary.main', fontSize: 22 }} />
                <Box>
                  <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
                    Excursion Analytics & Execution Quality
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    FYERS-powered Maximum Favorable Excursion (MFE), Adverse Excursion (MAE), and Exit Efficiency
                  </Typography>
                </Box>
              </Box>

              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                {exc?.provider && (
                  <Chip
                    label={
                      exc.provider === 'ANGEL_ONE'
                        ? 'ANGEL ONE'
                        : exc.isUnderlyingFallback
                        ? 'UNDERLYING PROXY'
                        : 'FYERS'
                    }
                    size="small"
                    sx={{
                      height: 22,
                      fontSize: '0.6875rem',
                      fontWeight: 700,
                      backgroundColor:
                        exc.provider === 'ANGEL_ONE'
                          ? 'rgba(245, 158, 11, 0.15)'
                          : exc.isUnderlyingFallback
                          ? 'rgba(168, 85, 247, 0.15)'
                          : 'rgba(6, 182, 212, 0.15)',
                      color:
                        exc.provider === 'ANGEL_ONE'
                          ? '#f59e0b'
                          : exc.isUnderlyingFallback
                          ? '#a855f7'
                          : '#06b6d4',
                      border: `1px solid ${
                        exc.provider === 'ANGEL_ONE'
                          ? 'rgba(245, 158, 11, 0.3)'
                          : exc.isUnderlyingFallback
                          ? 'rgba(168, 85, 247, 0.3)'
                          : 'rgba(6, 182, 212, 0.3)'
                      }`,
                    }}
                  />
                )}

                <Chip
                  label={exc?.status || (trade.status === 'CLOSED' ? 'NOT COMPUTED' : 'TRADE OPEN')}
                  size="small"
                  color={
                    isComputed ? 'success' :
                    isPending ? 'warning' :
                    isErrorState ? 'error' : 'default'
                  }
                  sx={{ fontWeight: 700, fontSize: '0.6875rem' }}
                />

                {trade.status === 'CLOSED' && (
                  <>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={generateAutoChartMutation.isPending}
                      startIcon={
                        generateAutoChartMutation.isPending ? (
                          <CircularProgress size={12} color="inherit" />
                        ) : (
                          <ElectricBoltRoundedIcon fontSize="small" sx={{ color: '#06b6d4' }} />
                        )
                      }
                      onClick={() => generateAutoChartMutation.mutate()}
                      sx={{
                        textTransform: 'none',
                        fontWeight: 600,
                        fontSize: '0.75rem',
                        borderColor: 'rgba(6, 182, 212, 0.4)',
                        color: '#06b6d4',
                        '&:hover': {
                          borderColor: '#06b6d4',
                          backgroundColor: 'rgba(6, 182, 212, 0.08)',
                        },
                      }}
                    >
                      {generateAutoChartMutation.isPending ? 'Generating...' : 'Regenerate Auto Charts'}
                    </Button>

                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={
                        computeExcursionMutation.isPending ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : (
                          <SyncRoundedIcon fontSize="small" />
                        )
                      }
                      disabled={computeExcursionMutation.isPending}
                      onClick={() => computeExcursionMutation.mutate()}
                      sx={{ textTransform: 'none', fontWeight: 600, fontSize: '0.75rem' }}
                    >
                      {isComputed ? 'Recompute' : 'Compute Excursion'}
                    </Button>
                  </>
                )}
              </Box>
            </Box>

            {isComputed && exc ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
                <Grid container spacing={2}>
                  {/* MFE */}
                  <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}`, backgroundColor: isDark ? 'rgba(16, 185, 129, 0.05)' : 'rgba(16, 185, 129, 0.04)' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center' }}>
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Max Favorable Excursion (MFE)
                        </Typography>
                        <HelpHint hintKey="metric.mfe" />
                      </Box>
                      <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.profit.main, mt: 0.5 }}>
                        +{exc.mfePoints} pts
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary', mt: 0.5, display: 'block' }}>
                        +{formatCurrency(exc.mfeAmount)} {exc.mfeR !== undefined ? `• +${exc.mfeR}R` : ''}
                      </Typography>
                      {exc.timeToMfeMinutes !== undefined && (
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.6875rem', display: 'block' }}>
                          Reached in {exc.timeToMfeMinutes}m (in trade)
                        </Typography>
                      )}
                      {exc.postExitMfePoints !== undefined ? (
                        <Typography variant="caption" sx={{ color: 'primary.main', fontSize: '0.6875rem', fontWeight: 600, display: 'block', mt: 0.5 }}>
                          Post-Exit Peak: +{exc.postExitMfePoints} pts {exc.postExitMfeR !== undefined ? `(+${exc.postExitMfeR}R)` : ''}
                        </Typography>
                      ) : exc.isPostExitPending ? (
                        <Typography variant="caption" sx={{ color: 'warning.main', fontSize: '0.6875rem', fontWeight: 600, display: 'block', mt: 0.5 }}>
                          Post-Exit Window Active (Finalizes ~60m)
                        </Typography>
                      ) : null}
                    </Box>
                  </Grid>

                  {/* MAE */}
                  <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}`, backgroundColor: isDark ? 'rgba(239, 68, 68, 0.05)' : 'rgba(239, 68, 68, 0.04)' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center' }}>
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Max Adverse Excursion (MAE)
                        </Typography>
                        <HelpHint hintKey="metric.mae" />
                      </Box>
                      <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.loss.main, mt: 0.5 }}>
                        -{exc.maePoints} pts
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary', mt: 0.5, display: 'block' }}>
                        -{formatCurrency(exc.maeAmount)} {exc.maeR !== undefined ? `• -${exc.maeR}R` : ''}
                      </Typography>
                      {exc.timeToMaeMinutes !== undefined && (
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.6875rem' }}>
                          Reached in {exc.timeToMaeMinutes}m
                        </Typography>
                      )}
                    </Box>
                  </Grid>

                  {/* Exit Efficiency */}
                  <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
                      <Box sx={{ display: 'flex', alignItems: 'center' }}>
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Exit Efficiency
                        </Typography>
                        <HelpHint hintKey="metric.exitEfficiency" />
                      </Box>
                      <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                        {exc.exitEfficiency !== undefined ? `${(exc.exitEfficiency * 100).toFixed(1)}%` : '—'}
                      </Typography>
                      <Box sx={{ mt: 1, mb: 0.5 }}>
                        <LinearProgress
                          variant="determinate"
                          value={Math.min(100, Math.max(0, (exc.exitEfficiency || 0) * 100))}
                          sx={{
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)',
                            '& .MuiLinearProgress-bar': {
                              backgroundColor:
                                (exc.exitEfficiency || 0) >= 0.7 ? muiTheme.palette.profit.main :
                                (exc.exitEfficiency || 0) >= 0.4 ? muiTheme.palette.warning.main :
                                muiTheme.palette.loss.main,
                            },
                          }}
                        />
                      </Box>
                      <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.6875rem' }}>
                        Captured % of maximum favorable run
                      </Typography>
                    </Box>
                  </Grid>

                  {/* Analysis Metadata */}
                  <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
                      <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block' }}>
                        Candle Coverage
                      </Typography>
                      <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: `'JetBrains Mono', monospace`, mt: 0.5 }}>
                        {exc.resolution}m • {exc.candleCount || 0} bars
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary', mt: 0.5, display: 'block' }}>
                        Source: {exc.source || 'FYERS_HISTORY'}
                      </Typography>
                      {exc.stopHit && (
                        <Typography variant="caption" sx={{ color: exc.reversedAfterStopHit ? 'warning.main' : 'text.secondary', fontSize: '0.6875rem', fontWeight: 600 }}>
                          {exc.reversedAfterStopHit ? 'Stop Hit (Reversed)' : 'Stop Hit'}
                        </Typography>
                      )}
                    </Box>
                  </Grid>
                </Grid>

                {/* Post-Exit Momentum & Runner Left on Table Alert */}
                {exc.postExitRunBeyondExitPoints !== undefined && exc.postExitRunBeyondExitPoints > 0 && (
                  <Alert severity="info" sx={{ fontSize: '0.8125rem' }}>
                    <strong>Post-Exit Momentum Tracking:</strong> Within {exc.postExitLookaheadMinutes || 60} minutes after your exit, market price ran an additional <strong>+{exc.postExitRunBeyondExitPoints} pts</strong> {exc.postExitRunBeyondExitR !== undefined ? `(+${exc.postExitRunBeyondExitR}R)` : ''} in your trade direction to peak at <strong>{exc.postExitPeakPrice}</strong>{exc.postExitTimeToPeakMinutes !== undefined ? ` in ${exc.postExitTimeToPeakMinutes}m` : ''}.
                    {exc.rLeftOnTable !== undefined && exc.rLeftOnTable > 0 && ` Total potential runner left on table: +${exc.rLeftOnTable}R.`}
                  </Alert>
                )}

                {/* Optimal Exit & Post-Exit Adverse Reversal */}
                {exc.excursionFlags?.includes('OPTIMAL_EXIT') && (
                  <Alert severity="success" sx={{ fontSize: '0.8125rem' }}>
                    <strong>Mastery Exit Timing:</strong> Within {exc.postExitLookaheadMinutes || 60} minutes after your exit, market price suffered an adverse drop of <strong>-{exc.postExitAdverseBeyondExitPoints} pts</strong> {exc.postExitAdverseBeyondExitR !== undefined ? `(-${exc.postExitAdverseBeyondExitR}R)` : ''} to trough at <strong>{exc.postExitTroughPrice}</strong>. Your exit locked in profits right before the reversal.
                  </Alert>
                )}

                {/* Excursion Flags & Reversal Alerts */}
                {exc.reversedAfterStopHit && (
                  <Alert severity="warning" sx={{ fontSize: '0.8125rem' }}>
                    <strong>Stop-and-Reverse Evidence Detected:</strong> After your initial stop was hit, market price subsequently reversed and pushed back past your entry price into favorable territory. Consider reviewing if your initial stop was placed inside liquidity or set too tight.
                  </Alert>
                )}

                {/* Shakeout Stop Alert */}
                {exc.excursionFlags?.includes('SHAKEOUT_STOP') && !exc.reversedAfterStopHit && (
                  <Alert severity="warning" sx={{ fontSize: '0.8125rem' }}>
                    <strong>Post-Stop Shakeout Detected:</strong> After your stop was hit, market reversed and ran {exc.postStopMfeR !== undefined ? `+${exc.postStopMfeR}R` : `+${exc.postStopMfePoints} pts`} in your original planned direction. Review if your stop was placed inside a retail liquidity sweep.
                  </Alert>
                )}

                {exc.excursionFlags && exc.excursionFlags.length > 0 && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
                      <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary' }}>
                        Diagnostic Flags:
                      </Typography>
                      <HelpHint hintKey="metric.excursionFlags" />
                    </Box>
                    {exc.excursionFlags.map((flag: string) => {
                      let label = flag;
                      let color: 'default' | 'warning' | 'info' | 'error' | 'secondary' | 'success' = 'default';
                      if (flag === 'GAVE_BACK_PROFIT') {
                        label = 'Gave Back Profit (>50% MFE surrendered)';
                        color = 'warning';
                      } else if (flag === 'STOP_TOO_TIGHT_EVIDENCE') {
                        label = 'Stop Too Tight (Post-stop reversal)';
                        color = 'secondary';
                      } else if (flag === 'EXITED_EARLY') {
                        label = 'Exited Early (<50% MFE captured)';
                        color = 'info';
                      } else if (flag === 'HELD_INTO_REVERSAL') {
                        label = 'Held Into Reversal';
                        color = 'error';
                      } else if (flag === 'RUNNER_LEFT_ON_TABLE') {
                        label = 'Runner Left on Table';
                        color = 'warning';
                      } else if (flag === 'PREMATURE_EXIT') {
                        label = 'Premature Exit (Ran ≥1.0R post-exit)';
                        color = 'info';
                      } else if (flag === 'OPTIMAL_EXIT') {
                        label = 'Optimal Exit (Top-tick precision)';
                        color = 'success';
                      } else if (flag === 'SHAKEOUT_STOP') {
                        label = 'Shakeout Stop (Hit stop then ran to target)';
                        color = 'secondary';
                      }
                      return (
                        <Chip
                          key={flag}
                          label={label}
                          size="small"
                          color={color as any}
                          sx={{ fontSize: '0.6875rem', fontWeight: 600, height: 22 }}
                        />
                      );
                    })}
                  </Box>
                )}
              </Box>
            ) : trade.status !== 'CLOSED' ? (
              <Box sx={{ p: 2.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)', textAlign: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  Excursion analysis (MAE, MFE, and Exit Efficiency) is available once the trade is closed with entry/exit timestamps.
                </Typography>
              </Box>
            ) : isUnavailable ? (
              <Box sx={{ p: 2.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)', textAlign: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1.5 }}>
                  Historical candle data unavailable for this trade lifecycle {exc?.failureReason ? `(${exc.failureReason})` : ''}.
                </Typography>
                {(caps.marketData.fyersHistory || caps.marketData.angelOneFallback) && (
                  <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center', flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => computeExcursionMutation.mutate({ provider: 'AUTO' })}
                      disabled={computeExcursionMutation.isPending}
                      sx={{ textTransform: 'none', fontWeight: 600 }}
                    >
                      Retry Fetch (Auto)
                    </Button>
                    {caps.marketData.angelOneFallback && (
                      <Button
                        size="small"
                        variant="outlined"
                        color="warning"
                        onClick={() => computeExcursionMutation.mutate({ provider: 'ANGEL_ONE' })}
                        disabled={computeExcursionMutation.isPending}
                        sx={{ textTransform: 'none', fontWeight: 600 }}
                      >
                        Retry with Angel One
                      </Button>
                    )}
                  </Box>
                )}
              </Box>
            ) : (caps.marketData.fyersHistory || caps.marketData.angelOneFallback || caps.broker.adapter === 'ELEFIN_MT5' || Boolean(caps.marketData.hasExcursionCapability)) ? (
              <Box sx={{ p: 2.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)', textAlign: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1.5 }}>
                  Excursion metrics have not been computed yet for this trade. Compute now using market data historical candles to reveal your maximum potential vs captured profit.
                </Typography>
                <Button
                  variant="contained"
                  size="small"
                  startIcon={computeExcursionMutation.isPending ? <CircularProgress size={14} color="inherit" /> : <SyncRoundedIcon fontSize="small" />}
                  onClick={() => computeExcursionMutation.mutate()}
                  disabled={computeExcursionMutation.isPending}
                  sx={{ textTransform: 'none', fontWeight: 600 }}
                >
                  Compute Excursion Metrics
                </Button>
              </Box>
            ) : (
              <Box sx={{ p: 2.5, borderRadius: 2, backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)', textAlign: 'center' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  Historical candle analysis is not supported for this account.
                </Typography>
              </Box>
            )}

            {/* Intra-Trade MTM & Excursion Trajectory with Emotional Pulse Checkpoints */}
            {trajectoryPoints.length >= 2 && (
              <Box
                sx={{
                  mt: 2.5,
                  p: 2,
                  borderRadius: 2,
                  border: `1px solid ${muiTheme.palette.divider}`,
                  backgroundColor: isDark ? 'rgba(15, 23, 42, 0.4)' : '#F8FAFC',
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    mb: 1.5,
                    flexWrap: 'wrap',
                    gap: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <TimelineRoundedIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                    <Typography variant="subtitle2" sx={{ fontWeight: 700, fontSize: '0.8125rem' }}>
                      Intra-Trade MTM & Excursion Trajectory
                    </Typography>
                    {pulseCheckIns.length > 0 && (
                      <Chip
                        label={`${pulseCheckIns.length} In-Trade Pulse${pulseCheckIns.length > 1 ? 's' : ''}`}
                        size="small"
                        sx={{
                          height: 20,
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          bgcolor: alpha('#8B5CF6', 0.15),
                          color: '#8B5CF6',
                        }}
                      />
                    )}
                  </Box>
                  <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.7rem' }}>
                    Interactive telemetry • Hover markers to view emotional state and P&L at each checkpoint
                  </Typography>
                </Box>
                <Box sx={{ width: '100%', overflowX: 'auto', py: 0.5 }}>
                  <LiveSparkline
                    points={trajectoryPoints}
                    pulseCheckIns={pulseCheckIns}
                    width={560}
                    height={60}
                    isDark={isDark}
                    currency={trade.currency}
                  />
                </Box>
              </Box>
            )}
          </Card>
        );
      })()}

      {/* Stop-Loss Modification History & Trail Tracking Card */}
      {(() => {
        const events = trade.stopLossMoveEvents || [];
        const summary = trade.calculated?.stopMoveSummary;
        const currentStop = trade.risk?.currentStopLoss;
        const initialStop = summary?.initialStop ?? trade.risk?.initialStopLoss;
        const finalStop = summary?.finalStop ?? (events.length > 0 ? events[events.length - 1].newStop : (currentStop ?? initialStop));
        const isLong = trade.direction === 'LONG';
        const isTrailed = (initialStop != null && finalStop != null && initialStop !== finalStop)
          ? (isLong ? finalStop > initialStop : finalStop < initialStop)
          : false;
        const isWidenedDirect = (initialStop != null && finalStop != null && initialStop !== finalStop)
          ? (isLong ? finalStop < initialStop : finalStop > initialStop)
          : false;
        const hasWidened = summary?.hasWidenedRisk || events.some((e: any) => e.moveType === 'WIDENED_RISK') || isWidenedDirect;
        const trailedCount = summary?.trailedCount ?? (events.filter((e: any) => e.moveType === 'TRAILED_FAVORABLY').length || (isTrailed ? 1 : 0));
        const widenedCount = summary?.widenedCount ?? (events.filter((e: any) => e.moveType === 'WIDENED_RISK').length || (isWidenedDirect ? 1 : 0));
        const totalMovesCount = summary?.totalMoves ?? (events.length > 0 ? events.length : ((isTrailed || isWidenedDirect) ? 1 : 0));
        const isScanned = !!summary || events.length > 0 || (initialStop != null && finalStop != null && initialStop !== finalStop);
        const netRiskChangePoints = summary?.netRiskChangePoints != null
          ? summary.netRiskChangePoints
          : (initialStop != null && finalStop != null)
          ? Number((isLong ? (initialStop - finalStop) : (finalStop - initialStop)).toFixed(2))
          : 0;

        return (
          <Card sx={{ p: 2.5 }}>
            <Box
              sx={{
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                alignItems: { xs: 'flex-start', sm: 'center' },
                justifyContent: 'space-between',
                pb: 2,
                mb: 2,
                borderBottom: `1px solid ${muiTheme.palette.divider}`,
                gap: 1.5,
              }}
            >
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <SecurityIcon fontSize="small" sx={{ color: '#0EA5E9' }} />
                  <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
                    Stop-Loss Modifications & Trail Tracking
                  </Typography>
                  <HelpHint hintKey="trade.stopMoves.audit" />
                </Box>
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, mt: 0.25, display: 'block' }}>
                  FYERS orderbook tracking of stop adjustments, trailing discipline, and downside risk expansion
                </Typography>
              </Box>

              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                {hasWidened ? (
                  <Chip
                    icon={<WarningRoundedIcon fontSize="small" />}
                    label={`RISK WIDENED (${widenedCount})`}
                    color="error"
                    size="small"
                    sx={{ fontWeight: 700, fontSize: '0.6875rem' }}
                  />
                ) : (trailedCount > 0 || isTrailed) ? (
                  <Chip
                    icon={<CheckCircleRoundedIcon fontSize="small" />}
                    label={`TRAILED FAVORABLY (${trailedCount || 1})`}
                    color="success"
                    size="small"
                    sx={{ fontWeight: 700, fontSize: '0.6875rem' }}
                  />
                ) : isScanned ? (
                  <Chip
                    label="STOP MAINTAINED"
                    size="small"
                    sx={{ fontWeight: 700, fontSize: '0.6875rem', backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)' }}
                  />
                ) : (
                  <Chip
                    label="NOT SCANNED"
                    variant="outlined"
                    size="small"
                    sx={{ fontWeight: 600, fontSize: '0.6875rem' }}
                  />
                )}

                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<TuneRoundedIcon fontSize="small" sx={{ color: '#0EA5E9' }} />}
                  onClick={() => {
                    const existing = trade.stopLossMoveEvents || [];
                    if (existing.length > 0) {
                      setManualMovesList(
                        existing.map((e: any) => ({
                          stopPrice: String(e.newStop),
                          reason: e.reason || '',
                        }))
                      );
                    } else if (trade.risk?.currentStopLoss && trade.risk.currentStopLoss !== trade.risk.initialStopLoss) {
                      setManualMovesList([
                        {
                          stopPrice: String(trade.risk.currentStopLoss),
                          reason: 'Trailed Stop',
                        },
                      ]);
                    } else {
                      setManualMovesList([
                        {
                          stopPrice: '',
                          reason: 'Trailed Stop',
                        },
                      ]);
                    }
                    setIsManualStopMovesOpen(true);
                  }}
                  sx={{
                    textTransform: 'none',
                    fontWeight: 600,
                    fontSize: '0.75rem',
                    borderColor: 'rgba(14, 165, 233, 0.4)',
                    color: '#0EA5E9',
                    '&:hover': {
                      borderColor: '#0EA5E9',
                      backgroundColor: 'rgba(14, 165, 233, 0.08)',
                    },
                  }}
                >
                  Log / Edit Stop Moves
                </Button>

                <Button
                  size="small"
                  variant="outlined"
                  startIcon={
                    detectStopMovesMutation.isPending ? (
                      <CircularProgress size={14} color="inherit" />
                    ) : (
                      <SyncRoundedIcon fontSize="small" sx={{ color: '#0EA5E9' }} />
                    )
                  }
                  disabled={detectStopMovesMutation.isPending}
                  onClick={() => detectStopMovesMutation.mutate(undefined)}
                  sx={{
                    textTransform: 'none',
                    fontWeight: 600,
                    fontSize: '0.75rem',
                    borderColor: 'rgba(14, 165, 233, 0.4)',
                    color: '#0EA5E9',
                    '&:hover': {
                      borderColor: '#0EA5E9',
                      backgroundColor: 'rgba(14, 165, 233, 0.08)',
                    },
                  }}
                >
                  {isScanned ? 'Rescan Orderbook' : 'Detect Stop Moves'}
                </Button>
              </Box>
            </Box>

            {/* Violation Alert Callout */}
            {hasWidened && (
              <Alert
                severity="error"
                icon={<WarningRoundedIcon />}
                sx={{
                  mb: 2,
                  borderRadius: 2,
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(254, 242, 242, 0.9)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 600, color: muiTheme.palette.loss.main }}>
                  Discipline Warning: Stop-loss was widened during this trade ({widenedCount} time{widenedCount > 1 ? 's' : ''}), increasing downside capital risk
                  {netRiskChangePoints ? ` by ${Math.abs(netRiskChangePoints).toFixed(2)} pts` : ''}. This trade has been flagged with the <strong>STOP_MOVED</strong> mistake tag.
                </Typography>
              </Alert>
            )}

            {isScanned ? (
              <>
                {/* Metric Summary Tiles */}
                <Grid container spacing={1.5} sx={{ mb: (events.length > 0 || isTrailed || isWidenedDirect) ? 2.5 : 0 }}>
                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Initial Stop Loss
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25, fontFamily: `'JetBrains Mono', monospace` }}>
                        {initialStop != null ? Number(initialStop).toFixed(2) : '—'}
                      </Typography>
                    </Box>
                  </Grid>

                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Final Stop Loss
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25, fontFamily: `'JetBrains Mono', monospace` }}>
                        {finalStop != null ? Number(finalStop).toFixed(2) : '—'}
                      </Typography>
                    </Box>
                  </Grid>

                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Modifications
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25 }}>
                        {totalMovesCount}
                      </Typography>
                    </Box>
                  </Grid>

                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Trailed Favorably
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.25, color: muiTheme.palette.profit.main }}>
                        {trailedCount}
                      </Typography>
                    </Box>
                  </Grid>

                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Risk Widened
                      </Typography>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          mt: 0.25,
                          color: widenedCount > 0 ? muiTheme.palette.loss.main : muiTheme.palette.text.secondary,
                        }}
                      >
                        {widenedCount}
                      </Typography>
                    </Box>
                  </Grid>

                  <Grid size={{ xs: 6, sm: 4, md: 2 }}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.7)',
                      }}
                    >
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block', fontSize: '0.6875rem' }}>
                        Net Risk Delta
                      </Typography>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          mt: 0.25,
                          fontFamily: `'JetBrains Mono', monospace`,
                          color:
                            netRiskChangePoints > 0
                              ? muiTheme.palette.loss.main
                              : netRiskChangePoints < 0
                              ? muiTheme.palette.profit.main
                              : 'inherit',
                        }}
                      >
                        {netRiskChangePoints !== 0
                          ? `${netRiskChangePoints > 0 ? '+' : ''}${netRiskChangePoints.toFixed(2)} pts`
                          : '0.00 pts'}
                      </Typography>
                    </Box>
                  </Grid>
                </Grid>

                {/* Event Timeline Table */}
                {events.length > 0 ? (
                  <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
                    <Table size="small">
                      <TableHead sx={{ backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.03)' }}>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>#</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Time</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Action Type</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Previous Stop</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>New Stop</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Points Delta</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Order / Reason</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {events.map((evt: any, idx: number) => {
                          const isEvtTrailed = evt.moveType === 'TRAILED_FAVORABLY';
                          const isEvtWidened = evt.moveType === 'WIDENED_RISK';
                          return (
                            <TableRow key={idx} hover>
                              <TableCell sx={{ fontSize: '0.75rem', fontWeight: 700, color: muiTheme.palette.text.secondary }}>
                                {idx + 1}
                              </TableCell>
                              <TableCell sx={{ fontSize: '0.75rem', fontFamily: `'JetBrains Mono', monospace` }}>
                                {moment(evt.movedAt).format('DD MMM YYYY, HH:mm:ss')}
                              </TableCell>
                              <TableCell>
                                <Chip
                                  size="small"
                                  label={isEvtTrailed ? 'Trailed Favorably' : isEvtWidened ? 'Widened Risk' : 'Unchanged'}
                                  sx={{
                                    height: 20,
                                    fontSize: '0.6875rem',
                                    fontWeight: 700,
                                    backgroundColor: isEvtTrailed ? muiTheme.palette.profit.bg : isEvtWidened ? muiTheme.palette.loss.bg : 'transparent',
                                    color: isEvtTrailed ? muiTheme.palette.profit.main : isEvtWidened ? muiTheme.palette.loss.main : muiTheme.palette.text.secondary,
                                  }}
                                />
                              </TableCell>
                              <TableCell sx={{ fontSize: '0.75rem', fontFamily: `'JetBrains Mono', monospace` }}>
                                {Number(evt.previousStop).toFixed(2)}
                              </TableCell>
                              <TableCell sx={{ fontSize: '0.75rem', fontWeight: 600, fontFamily: `'JetBrains Mono', monospace` }}>
                                {Number(evt.newStop).toFixed(2)}
                              </TableCell>
                              <TableCell
                                sx={{
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  fontFamily: `'JetBrains Mono', monospace`,
                                  color: isEvtTrailed ? muiTheme.palette.profit.main : isEvtWidened ? muiTheme.palette.loss.main : 'inherit',
                                }}
                              >
                                {evt.changePoints > 0 ? `+${Number(evt.changePoints).toFixed(2)}` : Number(evt.changePoints).toFixed(2)} pts ({evt.changePercent > 0 ? `+${Number(evt.changePercent).toFixed(2)}` : Number(evt.changePercent).toFixed(2)}%)
                              </TableCell>
                              <TableCell sx={{ fontSize: '0.75rem', color: muiTheme.palette.text.secondary }}>
                                {evt.reason || (evt.orderId ? `Order #${evt.orderId}` : 'FYERS Orderbook')}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                ) : (isTrailed || isWidenedDirect) ? (
                  <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
                    <Table size="small">
                      <TableHead sx={{ backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.03)' }}>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>#</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Time</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Action Type</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Initial Stop</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Active Stop</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Points Delta</TableCell>
                          <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Order / Reason</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        <TableRow hover>
                          <TableCell sx={{ fontSize: '0.75rem', fontWeight: 700 }}>1</TableCell>
                          <TableCell sx={{ fontSize: '0.75rem', fontFamily: `'JetBrains Mono', monospace` }}>
                            {moment(trade.exitTime || trade.entryTime).format('DD MMM YYYY, HH:mm:ss')}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={isTrailed ? 'Trailed Favorably' : 'Widened Risk'}
                              sx={{
                                height: 20,
                                fontSize: '0.6875rem',
                                fontWeight: 700,
                                backgroundColor: isTrailed ? muiTheme.palette.profit.bg : muiTheme.palette.loss.bg,
                                color: isTrailed ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                              }}
                            />
                          </TableCell>
                          <TableCell sx={{ fontSize: '0.75rem', fontFamily: `'JetBrains Mono', monospace` }}>
                            {Number(initialStop).toFixed(2)}
                          </TableCell>
                          <TableCell sx={{ fontSize: '0.75rem', fontWeight: 600, fontFamily: `'JetBrains Mono', monospace` }}>
                            {Number(finalStop).toFixed(2)}
                          </TableCell>
                          <TableCell
                            sx={{
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              fontFamily: `'JetBrains Mono', monospace`,
                              color: isTrailed ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                            }}
                          >
                            {Math.abs(Number(finalStop) - Number(initialStop)).toFixed(2)} pts
                          </TableCell>
                          <TableCell sx={{ fontSize: '0.75rem', color: muiTheme.palette.text.secondary }}>
                            Active Trailed Stop Loss. Click &ldquo;Log / Edit Stop Moves&rdquo; above to record intermediate moves.
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </TableContainer>
                ) : (
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      textAlign: 'center',
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.6)',
                      border: `1px solid ${muiTheme.palette.divider}`,
                    }}
                  >
                    <Typography variant="body2" sx={{ color: muiTheme.palette.text.secondary }}>
                      Stop-loss was maintained cleanly without modification throughout the trade. Zero trailing or widening adjustments were detected.
                    </Typography>
                  </Box>
                )}
              </>
            ) : (
              <Box
                sx={{
                  p: 3,
                  borderRadius: 2,
                  textAlign: 'center',
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(248, 250, 252, 0.6)',
                  border: `1px dashed ${muiTheme.palette.divider}`,
                }}
              >
                <Typography variant="body2" sx={{ color: muiTheme.palette.text.secondary, mb: 2 }}>
                  Stop-move tracking scans your FYERS orderbook modifications to detect whether your stop loss was trailed to protect capital or widened under market pressure.
                </Typography>
                <Box sx={{ display: 'flex', gap: 1.5, justifyContent: 'center' }}>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={detectStopMovesMutation.isPending ? <CircularProgress size={14} color="inherit" /> : <SyncRoundedIcon fontSize="small" />}
                    onClick={() => detectStopMovesMutation.mutate(undefined)}
                    disabled={detectStopMovesMutation.isPending}
                    sx={{ textTransform: 'none', fontWeight: 600 }}
                  >
                    Scan Orderbook Stop Moves
                  </Button>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={<TuneRoundedIcon fontSize="small" />}
                    onClick={() => {
                      setManualMovesList([{ stopPrice: '', reason: 'Trailed Stop' }]);
                      setIsManualStopMovesOpen(true);
                    }}
                    sx={{ textTransform: 'none', fontWeight: 600 }}
                  >
                    Log Stop Moves Manually
                  </Button>
                </Box>
              </Box>
            )}

            {/* Manual Stop Moves Dialog */}
            <Dialog open={isManualStopMovesOpen} onClose={() => setIsManualStopMovesOpen(false)} maxWidth="sm" fullWidth>
              <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>
                Log / Edit Stop Loss Modifications
              </DialogTitle>
              <DialogContent dividers>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Record the stop-loss levels you moved during this trade. Initial stop loss is anchored at {currSym}{initialStop != null ? Number(initialStop).toFixed(2) : '—'}.
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  {manualMovesList.map((move, idx) => (
                    <Box key={idx} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, minWidth: 24 }}>
                        #{idx + 1}
                      </Typography>
                      <TextField
                        label={`Stop Price (${currSym})`}
                        type="number"
                        size="small"
                        value={move.stopPrice}
                        onChange={(e) => {
                          const updated = [...manualMovesList];
                          updated[idx].stopPrice = e.target.value;
                          setManualMovesList(updated);
                        }}
                        sx={{ flex: 1 }}
                      />
                      <TextField
                        label="Reason / Notes"
                        size="small"
                        value={move.reason}
                        onChange={(e) => {
                          const updated = [...manualMovesList];
                          updated[idx].reason = e.target.value;
                          setManualMovesList(updated);
                        }}
                        placeholder="e.g. Trailed to BE, Locked Profit"
                        sx={{ flex: 1.5 }}
                      />
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => {
                          const updated = manualMovesList.filter((_, i) => i !== idx);
                          setManualMovesList(updated);
                        }}
                        disabled={manualMovesList.length === 1}
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  ))}
                </Box>
                <Button
                  startIcon={<AddRoundedIcon />}
                  size="small"
                  onClick={() => setManualMovesList([...manualMovesList, { stopPrice: '', reason: 'Trailed Stop' }])}
                  sx={{ mt: 2, textTransform: 'none', fontWeight: 600 }}
                >
                  Add Modification Step
                </Button>
              </DialogContent>
              <DialogActions sx={{ px: 3, py: 2 }}>
                <Button onClick={() => setIsManualStopMovesOpen(false)} sx={{ textTransform: 'none' }}>
                  Cancel
                </Button>
                <Button
                  variant="contained"
                  onClick={() => {
                    const valid = manualMovesList
                      .filter((m) => Number(m.stopPrice) > 0)
                      .map((m, i) => ({
                        stopPrice: Number(m.stopPrice),
                        modifiedAt: moment(trade.entryTime || new Date()).add(5 * (i + 1), 'minutes').toISOString(),
                        reason: m.reason || `Move #${i + 1}`,
                      }));
                    if (valid.length === 0) {
                      toast.error('Please enter at least one valid stop price.');
                      return;
                    }
                    detectStopMovesMutation.mutate(valid);
                    setIsManualStopMovesOpen(false);
                  }}
                  disabled={detectStopMovesMutation.isPending}
                  sx={{ textTransform: 'none', fontWeight: 600 }}
                >
                  {detectStopMovesMutation.isPending ? <CircularProgress size={16} color="inherit" /> : 'Apply Stop Moves'}
                </Button>
              </DialogActions>
            </Dialog>
          </Card>
        );
      })()}

      {/* Psychology & Discipline Report */}
      <Card sx={{ p: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 2, mb: 2, borderBottom: `1px solid ${muiTheme.palette.divider}` }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: 1 }}>
              <PsychologyIcon fontSize="small" sx={{ color: '#8B5CF6' }} />
              Psychology & Discipline Audit
            </Typography>
            <HelpHint hintKey="analytics.psychology.discipline" />
          </Box>
          <Chip
            label={`Discipline Rating: ${trade.psychology?.disciplineScore || 4}/5`}
            size="small"
            color="primary"
            sx={{ fontWeight: 700 }}
          />
        </Box>

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 12, sm: 4 }}>
            <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Emotion Before Entry</Typography>
              <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.5 }}>{trade.psychology?.emotionBefore || 'NEUTRAL'}</Typography>
            </Box>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Emotion During Trade</Typography>
              <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.5 }}>{trade.psychology?.emotionDuring || 'CALM'}</Typography>
            </Box>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <Box sx={{ p: 2, borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary, display: 'block' }}>Rule Adherence</Typography>
              <Typography
                variant="body2"
                sx={{
                  fontWeight: 700,
                  mt: 0.5,
                  color: trade.psychology?.rulesFollowed ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                }}
              >
                {trade.psychology?.rulesFollowed ? 'Rules Followed Cleanly' : 'Rules Violated'}
              </Typography>
            </Box>
          </Grid>
        </Grid>

        {trade.psychology?.notes && (
          <Box
            sx={{
              p: 2,
              borderRadius: 2,
              border: `1px solid ${muiTheme.palette.divider}`,
              backgroundColor: isDark ? 'rgba(17, 24, 39, 0.4)' : 'rgba(248, 250, 252, 0.6)',
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 700, color: muiTheme.palette.text.secondary, display: 'block', mb: 0.5 }}>
              Post-Trade Notes & Lessons:
            </Typography>
            <Typography variant="body2" sx={{ color: muiTheme.palette.text.primary, lineHeight: 1.6 }}>
              {trade.psychology.notes}
            </Typography>
          </Box>
        )}

        {/* Identified Tactical Mistakes & Execution Leaks */}
        {trade.psychology?.mistakes && trade.psychology.mistakes.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: muiTheme.palette.text.secondary, display: 'block', mb: 0.75 }}>
              Identified Tactical Mistakes & Execution Leaks:
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
              {trade.psychology.mistakes.map((m: string) => (
                <Chip
                  key={m}
                  label={m.replace(/_/g, ' ')}
                  size="small"
                  color="warning"
                  variant="outlined"
                  sx={{ fontSize: '0.6875rem', fontWeight: 700 }}
                />
              ))}
            </Box>
          </Box>
        )}

        {/* In-Trade Emotional Pulse History Timeline */}
        {pulseCheckIns.length > 0 && (
          <Box sx={{ mt: 2.5 }}>
            <Typography
              variant="subtitle2"
              sx={{
                fontWeight: 700,
                fontSize: '0.8125rem',
                mb: 1.5,
                display: 'flex',
                alignItems: 'center',
                gap: 1,
              }}
            >
              <PsychologyIcon fontSize="small" sx={{ color: '#8B5CF6' }} />
              In-Trade Emotional Pulse History (Live Watcher)
            </Typography>
            <Grid container spacing={1.5}>
              {pulseCheckIns.map((chk, i) => {
                const emoColors: Record<string, string> = {
                  CALM: '#10B981',
                  CONFIDENT: '#3B82F6',
                  ANXIOUS: '#EF4444',
                  FOMO: '#F59E0B',
                  GREEDY: '#EC4899',
                };
                const color = emoColors[chk.emotion] || '#8B5CF6';
                const timeStr = new Date(chk.timestamp).toLocaleTimeString('en-IN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: true,
                });

                return (
                  <Grid size={{ xs: 12, sm: 6, md: 4 }} key={i}>
                    <Box
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        border: `1px solid ${alpha(color, 0.3)}`,
                        bgcolor: isDark ? alpha(color, 0.05) : alpha(color, 0.03),
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                        <Chip
                          label={chk.emotion}
                          size="small"
                          sx={{
                            height: 20,
                            fontSize: '0.65rem',
                            fontWeight: 800,
                            bgcolor: alpha(color, 0.15),
                            color: color,
                            border: `1px solid ${alpha(color, 0.3)}`,
                          }}
                        />
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.7rem', fontFamily: 'monospace' }}>
                          {timeStr}
                        </Typography>
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 0.5 }}>
                        {chk.floatingNetPnL !== undefined && (
                          <Typography
                            variant="caption"
                            sx={{
                              fontWeight: 800,
                              fontFamily: 'monospace',
                              color: chk.floatingNetPnL >= 0 ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                            }}
                          >
                            {chk.floatingNetPnL >= 0 ? '+' : ''}{formatCurrency(chk.floatingNetPnL, tradeCurrency)}
                          </Typography>
                        )}
                        {chk.unrealizedR !== undefined && (
                          <Typography variant="caption" sx={{ color: 'text.secondary', fontFamily: 'monospace' }}>
                            ({chk.unrealizedR >= 0 ? '+' : ''}{chk.unrealizedR}R)
                          </Typography>
                        )}
                        {chk.currentLtp !== undefined && (
                          <Typography variant="caption" sx={{ color: 'text.secondary', ml: 'auto', fontFamily: 'monospace' }}>
                            LTP {currSym}{chk.currentLtp}
                          </Typography>
                        )}
                      </Box>
                      {chk.notes && (
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontStyle: 'italic', display: 'block', mt: 0.5 }}>
                          "{chk.notes}"
                        </Typography>
                      )}
                    </Box>
                  </Grid>
                );
              })}
            </Grid>
          </Box>
        )}
      </Card>



      {/* Dedicated Trade Voice Reflections Section */}
      <TradeVoiceReflectionsSection
        tradeId={id!}
        accountId={trade.accountId}
        symbol={trade.symbol}
        direction={trade.direction}
        status={trade.status}
        readOnly={caps.isArchived}
      />

      {/* Chart Screenshots & Visual Review Gallery */}
      <TradeScreenshotGallery
        tradeId={id!}
        attachments={(trade.attachments || []).filter(
          (a: any) =>
            a.category !== 'VOICE_NOTE' &&
            !String(a.mimeType || '').toLowerCase().startsWith('audio/')
        )}
        symbol={trade.symbol}
        isMt5Trade={isMt5Trade}
        onCaptureMt5={() => captureMt5ScreenshotMutation.mutate()}
        isCapturingMt5={captureMt5ScreenshotMutation.isPending}
        onRefresh={() => queryClient.invalidateQueries({ queryKey: ['trade', id] })}
      />

      {/* Edit Trade Modal */}
      <TradeFormModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        editTradeId={id}
        initialValues={trade}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete Trade Record"
        message={
          <>
            Are you sure you want to permanently delete this trade record for <strong>{trade.symbol}</strong>? This action cannot be undone.
          </>
        }
        confirmLabel="Delete Trade"
        isLoading={deleteMutation.isPending}
        error={deleteError}
        onCancel={() => {
          if (!deleteMutation.isPending) {
            setShowDeleteConfirm(false);
            setDeleteError(null);
          }
        }}
        onConfirm={() => {
          deleteMutation.mutate();
        }}
      />

      {/* Quick Close Trade Dialog */}
      <QuickCloseTradeDialog
        open={isQuickCloseOpen}
        onClose={() => setIsQuickCloseOpen(false)}
        trade={trade}
        defaultExitPrice={liveMetric?.currentLtp}
        accountBroker={trade?.accountId?.broker || trade?.accountBroker || 'ZERODHA'}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['trade', id] });
          queryClient.invalidateQueries({ queryKey: ['trade-live-metric', id] });
          queryClient.invalidateQueries({ queryKey: ['trades'] });
          queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
          queryClient.invalidateQueries({ queryKey: ['live-open-trades-watcher'] });
        }}
      />
    </Box>
  );
}
