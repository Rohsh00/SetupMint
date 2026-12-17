import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import NotificationsActiveRounded from '@mui/icons-material/NotificationsActiveRounded';
import HealthAndSafetyRounded from '@mui/icons-material/HealthAndSafetyRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRounded from '@mui/icons-material/ExpandLessRounded';
import EmojiEventsRounded from '@mui/icons-material/EmojiEventsRounded';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import AddRounded from '@mui/icons-material/AddRounded';
import type {
  IAutoExecutionSimulationCurrencyBreakdown,
  IAutoExecutionSimulationResult,
  IEdgeDecayReport,
  IShadowManualTrade,
  IShadowTestConfig,
  IShadowTestScorecard,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';
import { FreshnessChip } from './PeriodRegimePanel.js';
import { SimulatorResultsView } from './SimulatorResultsView.js';

interface Props {
  onPromoted?: () => void;
}

function fmtR(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}R`;
}

function fmtMoneyByCurrency(
  rows: IAutoExecutionSimulationCurrencyBreakdown[]
): { shadow: string; actual: string; delta: string } {
  if (!rows || rows.length === 0) return { shadow: '—', actual: '—', delta: '—' };
  const fmt = (val: number, cur: string) => {
    const sym = cur === 'INR' ? '₹' : cur === 'USD' ? '$' : `${cur} `;
    return `${val >= 0 ? '+' : '-'}${sym}${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  };
  return {
    shadow: rows.map((r) => fmt(r.simulatedNetPnL, r.currency)).join(' · '),
    actual: rows.map((r) => fmt(r.actualNetPnL, r.currency)).join(' · '),
    delta: rows.map((r) => fmt(r.deltaPnL, r.currency)).join(' · '),
  };
}

export function ShadowTestAndDecayPanel({ onPromoted }: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();

  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [checkingDecay, setCheckingDecay] = useState(false);
  const [decayReport, setDecayReport] = useState<IEdgeDecayReport | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [handsOffMode, setHandsOffMode] = useState<boolean>(true);
  const [drilldownState, setDrilldownState] = useState<{
    open: boolean;
    loading: boolean;
    error: string | null;
    config: IShadowTestConfig | null;
    simulation: IAutoExecutionSimulationResult | null;
  }>({ open: false, loading: false, error: null, config: null, simulation: null });

  const toLocalDateTimeInput = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [addTradeTab, setAddTradeTab] = useState<'PICK_CLOSED' | 'CUSTOM'>('PICK_CLOSED');
  const [savingManualTrade, setSavingManualTrade] = useState(false);
  const [deletingManualId, setDeletingManualId] = useState<string | null>(null);
  const [candidateTrades, setCandidateTrades] = useState<
    Array<{
      id: string;
      symbol: string;
      direction: 'LONG' | 'SHORT';
      date: string;
      entryTime: string;
      exitTime: string;
      entryPrice: number;
      exitPrice: number;
      stopLoss: number | null;
      netPnL: number;
      realizedR: number | null;
      currency: string;
      hasSl: boolean;
    }>
  >([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [selectedTradeIds, setSelectedTradeIds] = useState<string[]>([]);
  const [alreadyAttachedIds, setAlreadyAttachedIds] = useState<string[]>([]);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [attachingTrades, setAttachingTrades] = useState(false);
  const [detachingTradeId, setDetachingTradeId] = useState<string | null>(null);
  const [manualForm, setManualForm] = useState<{
    shadowTestId?: string;
    applyToAllInSymbol: boolean;
    groupCount: number;
    symbol: string;
    direction: 'LONG' | 'SHORT';
    entryTime: string;
    exitTime: string;
    entryPrice: string;
    stopLoss: string;
    exitPrice: string;
    riskAmount: string;
    currency: 'USD' | 'INR';
    peakMfeR: string;
    notes: string;
  }>({
    applyToAllInSymbol: true,
    groupCount: 1,
    symbol: '',
    direction: 'LONG',
    entryTime: toLocalDateTimeInput(new Date()),
    exitTime: '',
    entryPrice: '',
    stopLoss: '',
    exitPrice: '',
    riskAmount: '10',
    currency: 'USD',
    peakMfeR: '',
    notes: '',
  });

  const openAddManualModal = (
    sym: string,
    groupCount: number,
    existingIncludedIds: string[] = [],
    shadowTestId?: string
  ) => {
    const cleanSym = sym && sym !== '__ALL_SYMBOLS__' ? sym.toUpperCase() : '';
    const isInr = /(NIFTY|BANKNIFTY|CRUDE|GOLDM|SILVER|NATURALGAS)/i.test(cleanSym);
    const now = new Date();
    setAddTradeTab('PICK_CLOSED');
    setSelectedTradeIds([]);
    setAlreadyAttachedIds(existingIncludedIds);
    setCandidateSearch('');
    setManualForm({
      shadowTestId,
      applyToAllInSymbol: !shadowTestId,
      groupCount,
      symbol: cleanSym,
      direction: 'LONG',
      entryTime: toLocalDateTimeInput(now),
      exitTime: '',
      entryPrice: '',
      stopLoss: '',
      exitPrice: '',
      riskAmount: isInr ? '3000' : '10',
      currency: isInr ? 'INR' : 'USD',
      peakMfeR: '',
      notes: '',
    });
    setManualModalOpen(true);
    setLoadingCandidates(true);
    api.autoExecution
      .listShadowCandidateTrades({ symbol: cleanSym || undefined, limit: 80 })
      .then((res) => setCandidateTrades(res.trades || []))
      .catch(() => setCandidateTrades([]))
      .finally(() => setLoadingCandidates(false));
  };

  const handleAttachSelectedTrades = async () => {
    if (selectedTradeIds.length === 0) {
      toast.error('Please select at least one closed trade.');
      return;
    }
    setAttachingTrades(true);
    try {
      const res = await api.autoExecution.attachShadowClosedTrades({
        tradeIds: selectedTradeIds,
        symbol: manualForm.symbol || undefined,
        shadowTestId: manualForm.shadowTestId,
        applyToAllInSymbol: manualForm.applyToAllInSymbol,
      });
      setManualModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      toast.success(
        `Added ${res.attachedCount} closed trade(s) to ${res.updatedShadowCount} Shadow-Test(s)!`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add closed trades.');
    } finally {
      setAttachingTrades(false);
    }
  };

  const handleDetachClosedTrade = async (tradeId: string) => {
    setDetachingTradeId(tradeId);
    try {
      await api.autoExecution.detachShadowClosedTrade(tradeId);
      setAlreadyAttachedIds((prev) => prev.filter((id) => id !== tradeId));
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      toast.info('Removed attached closed trade from Shadow-Tests.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove attached trade.');
    } finally {
      setDetachingTradeId(null);
    }
  };

  const handleSaveManualTrade = async () => {
    const entryPrice = Number(manualForm.entryPrice);
    const stopLoss = Number(manualForm.stopLoss);
    if (!manualForm.symbol.trim()) {
      toast.error('Please enter an instrument symbol.');
      return;
    }
    if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopLoss) || stopLoss <= 0) {
      toast.error('Please enter valid Entry Price and Initial Stop-Loss.');
      return;
    }
    if (manualForm.direction === 'LONG' && stopLoss >= entryPrice) {
      toast.error('For a LONG trade, Stop-Loss must be below Entry Price.');
      return;
    }
    if (manualForm.direction === 'SHORT' && stopLoss <= entryPrice) {
      toast.error('For a SHORT trade, Stop-Loss must be above Entry Price.');
      return;
    }

    setSavingManualTrade(true);
    try {
      const entryIso = new Date(manualForm.entryTime).toISOString();
      const exitIso = manualForm.exitTime ? new Date(manualForm.exitTime).toISOString() : undefined;
      const res = await api.autoExecution.addShadowManualTrade({
        shadowTestId: manualForm.shadowTestId,
        applyToAllInSymbol: manualForm.applyToAllInSymbol,
        symbol: manualForm.symbol.trim().toUpperCase(),
        direction: manualForm.direction,
        entryTime: entryIso,
        exitTime: exitIso,
        entryPrice,
        stopLoss,
        exitPrice: manualForm.exitPrice ? Number(manualForm.exitPrice) : undefined,
        riskAmount: manualForm.riskAmount ? Number(manualForm.riskAmount) : undefined,
        currency: manualForm.currency,
        peakMfeR: manualForm.peakMfeR ? Number(manualForm.peakMfeR) : undefined,
        notes: manualForm.notes.trim() || undefined,
      });
      setManualModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      toast.success(
        `Added manual ${manualForm.direction} ${manualForm.symbol.toUpperCase()} trade to ${res.updatedShadowCount} Shadow-Test(s)!`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add manual shadow trade.');
    } finally {
      setSavingManualTrade(false);
    }
  };

  const handleDeleteManualTrade = async (manualTradeId: string) => {
    setDeletingManualId(manualTradeId);
    try {
      await api.autoExecution.deleteShadowManualTrade(manualTradeId);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      toast.info('Removed manual shadow trade.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove manual shadow trade.');
    } finally {
      setDeletingManualId(null);
    }
  };

  const {
    data: shadowData,
    isLoading: loadingShadows,
    refetch: refetchShadows,
  } = useQuery({
    queryKey: ['auto-exec-shadow-tests', handsOffMode],
    queryFn: () => api.autoExecution.listShadowTests(handsOffMode),
    staleTime: 30_000,
  });

  const handleOpenDrilldown = async (sc: IShadowTestScorecard) => {
    setDrilldownState({
      open: true,
      loading: true,
      error: null,
      config: sc.config,
      simulation: null,
    });
    try {
      const res = await api.autoExecution.getShadowTestDrilldown(sc.config.id, handsOffMode);
      setDrilldownState({
        open: true,
        loading: false,
        error: null,
        config: res.config,
        simulation: res.simulation,
      });
    } catch (err: any) {
      setDrilldownState((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'Failed to load trade-by-trade shadow proof.',
      }));
    }
  };

  const scorecards: IShadowTestScorecard[] = shadowData?.scorecards || [];

  const groupedByInstrument = useMemo(() => {
    const map = new Map<string, { key: string; label: string; isGlobal: boolean; items: IShadowTestScorecard[] }>();
    for (const sc of scorecards) {
      const sym = sc.config.symbol && sc.config.symbol !== 'ALL' ? sc.config.symbol.toUpperCase() : '';
      const key = sym || '__ALL_SYMBOLS__';
      const existing = map.get(key);
      if (existing) {
        existing.items.push(sc);
      } else {
        map.set(key, {
          key,
          label: sym || 'All Symbols (Portfolio Scope)',
          isGlobal: !sym,
          items: [sc],
        });
      }
    }
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        items: [...g.items].sort((a, b) => {
          if (b.deltaR !== a.deltaR) return b.deltaR - a.deltaR;
          return b.shadowTotalR - a.shadowTotalR;
        }),
      }))
      .sort((a, b) => {
        if (a.isGlobal !== b.isGlobal) return a.isGlobal ? 1 : -1;
        if (b.items.length !== a.items.length) return b.items.length - a.items.length;
        return a.label.localeCompare(b.label);
      });
  }, [scorecards]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handlePromote = async (sc: IShadowTestScorecard) => {
    setPromotingId(sc.config.id);
    try {
      const res = await api.autoExecution.promoteShadowTest(sc.config.id);
      toast.success(res.message || `Promoted "${sc.config.name}" to Live Auto-Execution!`);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      onPromoted?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to promote shadow-test to live.');
    } finally {
      setPromotingId(null);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    setDeletingId(id);
    try {
      await api.autoExecution.deleteShadowTest(id);
      toast.info(`Removed shadow-test "${name}".`);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete shadow-test.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCheckEdgeDecay = async (sendTelegram: boolean) => {
    setCheckingDecay(true);
    try {
      const report = await api.autoExecution.checkEdgeDecay({
        lookbackDays: 30,
        sendTelegram,
      });
      setDecayReport(report);
      if (report.coolingCount > 0) {
        toast.warning(
          `Edge-Decay Alert: ${report.coolingCount} armed rule(s) are cooling recently.${report.telegramSent ? ' Telegram alert sent!' : ''}`
        );
      } else if (report.items.length === 0) {
        toast.info('No armed Global, Account, or Symbol Auto-Execution rules found to check.');
      } else {
        toast.success(`All ${report.items.length} armed rule(s) are healthy — zero edge decay detected.`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Edge-decay check failed.');
    } finally {
      setCheckingDecay(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
      {/* Live Shadow-Test Forward Scorecards */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha('#06b6d4', 0.45),
          bgcolor: alpha('#06b6d4', isDark ? 0.05 : 0.02),
        }}
      >
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <VisibilityRounded sx={{ color: 'info.main', fontSize: 22 }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  Live Shadow-Test Forward Mode (Zero-Risk Proof)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {handsOffMode
                    ? 'True Hands-Off Mode: Assumes you only opened the trade with your Initial SL and took hands off — replays past early manual exits until Initial -1R SL, Auto-BE, Partial, Trail, Giveback, or Target hits.'
                    : 'Manual-Assist Mode: Stops at your real manual exit if the auto-execution rule did not trigger earlier.'}
                </Typography>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={handsOffMode ? 'HANDS_OFF' : 'ASSIST'}
                onChange={(_, val) => {
                  if (val) setHandsOffMode(val === 'HANDS_OFF');
                }}
              >
                <ToggleButton value="HANDS_OFF" sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.72rem', px: 1.25 }}>
                  Hands-Off Auto (SL / Target)
                </ToggleButton>
                <ToggleButton value="ASSIST" sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.72rem', px: 1.25 }}>
                  Manual-Assist Overlay
                </ToggleButton>
              </ToggleButtonGroup>
              <Button
                size="small"
                variant="outlined"
                color="info"
                startIcon={<RefreshRounded />}
                onClick={() => void refetchShadows()}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                Refresh
              </Button>
            </Box>
          </Box>

          {loadingShadows ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 2 }}>
              <CircularProgress size={18} />
              <Typography variant="caption" color="text.secondary">
                Evaluating live forward shadow-tests against closed trades &amp; OHLC candles...
              </Typography>
            </Box>
          ) : scorecards.length === 0 ? (
            <Alert severity="info" sx={{ borderRadius: 2 }}>
              No active Shadow-Tests yet. Run an <strong>Auto-Edge Scan</strong> and click <strong>Shadow 7D</strong> on any winning scenario to forward-test it silently on your upcoming real trades!
            </Alert>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
              {groupedByInstrument.map((group) => {
                const isCollapsed = !expandedGroups[group.key];
                const hasMultiple = group.items.length > 1;
                const leader = group.items[0];
                const uniqueManualTrades: IShadowManualTrade[] = Array.from(
                  new Map(
                    group.items
                      .flatMap((it) => it.config.manualTrades || [])
                      .map((mt) => [mt.id, mt] as const)
                  ).values()
                );
                const uniqueIncludedTradeIds: string[] = Array.from(
                  new Set(group.items.flatMap((it) => it.config.includedTradeIds || []))
                );
                const extraTradesCount = uniqueIncludedTradeIds.length + uniqueManualTrades.length;
                return (
                  <Box
                    key={group.key}
                    sx={{
                      borderRadius: 2.25,
                      border: '1px solid',
                      borderColor: hasMultiple ? alpha('#06b6d4', 0.45) : 'divider',
                      bgcolor: isDark ? alpha('#0f172a', 0.35) : alpha('#ffffff', 0.7),
                      overflow: 'hidden',
                    }}
                  >
                    {/* Instrument Group Header */}
                    <Box
                      onClick={() => toggleGroup(group.key)}
                      sx={{
                        px: 1.75,
                        py: 1.1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 1,
                        cursor: 'pointer',
                        bgcolor: hasMultiple
                          ? alpha('#06b6d4', isDark ? 0.1 : 0.06)
                          : alpha('#64748b', isDark ? 0.08 : 0.04),
                        borderBottom: isCollapsed ? 'none' : '1px solid',
                        borderColor: 'divider',
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.85, flexWrap: 'wrap' }}>
                        <CandlestickChartRounded sx={{ fontSize: 18, color: 'info.main' }} />
                        <Chip
                          size="small"
                          color={group.isGlobal ? 'default' : 'info'}
                          label={group.label}
                          sx={{ fontWeight: 900, height: 22 }}
                        />
                        <Chip
                          size="small"
                          variant="outlined"
                          label={`${group.items.length} Shadow Rule${group.items.length > 1 ? 's' : ''}`}
                          sx={{ height: 21, fontSize: '0.67rem', fontWeight: 800 }}
                        />
                        {extraTradesCount > 0 && (
                          <Chip
                            size="small"
                            color="secondary"
                            variant="outlined"
                            label={`+${extraTradesCount} Added Trade${extraTradesCount > 1 ? 's' : ''}`}
                            sx={{ height: 21, fontSize: '0.66rem', fontWeight: 800 }}
                          />
                        )}
                        {hasMultiple && leader && (
                          <Chip
                            size="small"
                            color={leader.beatingManual ? 'success' : 'default'}
                            icon={<EmojiEventsRounded sx={{ fontSize: 13 }} />}
                            label={`Leading: ${leader.config.name} (${fmtR(leader.deltaR)} vs manual)`}
                            sx={{ height: 22, fontSize: '0.67rem', fontWeight: 800 }}
                          />
                        )}
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        <Button
                          size="small"
                          variant="outlined"
                          color="secondary"
                          startIcon={<AddRounded sx={{ fontSize: 15 }} />}
                          onClick={(e) => {
                            e.stopPropagation();
                            openAddManualModal(group.key, group.items.length, uniqueIncludedTradeIds);
                          }}
                          sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.7rem', py: 0.25, borderRadius: 1.75 }}
                        >
                          Add Closed Trade
                        </Button>
                        <IconButton size="small" aria-label="Toggle instrument shadow group">
                          {isCollapsed ? <ExpandMoreRounded fontSize="small" /> : <ExpandLessRounded fontSize="small" />}
                        </IconButton>
                      </Box>
                    </Box>

                    <Collapse in={!isCollapsed}>
                      <Box sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                        {uniqueIncludedTradeIds.length > 0 && (
                          <Box
                            sx={{
                              p: 1.1,
                              borderRadius: 1.75,
                              border: '1px dashed',
                              borderColor: alpha('#06b6d4', 0.45),
                              bgcolor: alpha('#06b6d4', isDark ? 0.08 : 0.04),
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              flexWrap: 'wrap',
                              gap: 0.75,
                            }}
                          >
                            <Typography variant="caption" sx={{ fontWeight: 900, color: 'info.main' }}>
                              {uniqueIncludedTradeIds.length} closed trade(s) manually included in this instrument&apos;s Shadow-Tests:
                            </Typography>
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                              {uniqueIncludedTradeIds.map((tid) => (
                                <Chip
                                  key={tid}
                                  size="small"
                                  variant="outlined"
                                  color="info"
                                  label={`Trade #${tid.slice(-6)}`}
                                  onDelete={
                                    detachingTradeId === tid
                                      ? undefined
                                      : () => void handleDetachClosedTrade(tid)
                                  }
                                  sx={{ fontWeight: 700, fontSize: '0.67rem' }}
                                />
                              ))}
                            </Box>
                          </Box>
                        )}
                        {uniqueManualTrades.length > 0 && (
                          <Box
                            sx={{
                              p: 1.1,
                              borderRadius: 1.75,
                              border: '1px dashed',
                              borderColor: alpha('#8b5cf6', 0.45),
                              bgcolor: alpha('#8b5cf6', isDark ? 0.08 : 0.04),
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 0.6,
                            }}
                          >
                            <Typography variant="caption" sx={{ fontWeight: 900, color: 'secondary.main' }}>
                              Manually Added Shadow Trades ({uniqueManualTrades.length}) — isolated from your real broker journal:
                            </Typography>
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                              {uniqueManualTrades.map((mt) => {
                                const currSym = mt.currency === 'INR' ? '₹' : '$';
                                return (
                                  <Chip
                                    key={mt.id}
                                    size="small"
                                    variant="outlined"
                                    color="secondary"
                                    label={`${mt.date} · ${mt.direction} ${mt.symbol} @ ${mt.entryPrice} (SL ${mt.stopLoss} · 1R ${currSym}${mt.riskAmount})`}
                                    onDelete={
                                      deletingManualId === mt.id
                                        ? undefined
                                        : () => void handleDeleteManualTrade(mt.id)
                                    }
                                    sx={{ fontWeight: 700, fontSize: '0.68rem' }}
                                  />
                                );
                              })}
                            </Box>
                          </Box>
                        )}
                        <Grid container spacing={1.5}>
                          {group.items.map((sc, idx) => {
                            const money = fmtMoneyByCurrency(sc.byCurrency);
                            const progressPct = Math.min(100, sc.progressPercent);
                            const beating = sc.beatingManual;
                            const isLeader = hasMultiple && idx === 0 && sc.tradesEvaluated > 0;
                            return (
                              <Grid key={sc.config.id} size={{ xs: 12, md: group.items.length === 1 ? 12 : 6 }}>
                                <Card
                                  variant="outlined"
                                  sx={{
                                    borderRadius: 2,
                                    borderColor: isLeader
                                      ? 'success.main'
                                      : sc.tradesEvaluated === 0
                                        ? 'divider'
                                        : beating
                                          ? alpha('#10b981', 0.65)
                                          : 'warning.main',
                                    height: '100%',
                                  }}
                                >
                                  <CardContent sx={{ p: 1.75, display: 'flex', flexDirection: 'column', gap: 1 }}>
                                    <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
                                      <Box>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
                                          {hasMultiple && (
                                            <Chip
                                              size="small"
                                              color={idx === 0 ? 'success' : 'default'}
                                              label={idx === 0 ? '#1 Leading' : `#${idx + 1}`}
                                              sx={{ height: 19, fontSize: '0.62rem', fontWeight: 900 }}
                                            />
                                          )}
                                          <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                                            {sc.config.name}
                                          </Typography>
                                          <Chip
                                            size="small"
                                            color={sc.config.status === 'ACTIVE' ? 'info' : sc.config.status === 'PROMOTED' ? 'success' : 'default'}
                                            label={sc.config.status}
                                            sx={{ height: 19, fontSize: '0.62rem', fontWeight: 900 }}
                                          />
                                          {sc.config.direction && sc.config.direction !== 'ALL' && (
                                            <Chip size="small" variant="outlined" label={sc.config.direction} sx={{ height: 19, fontSize: '0.62rem', fontWeight: 800 }} />
                                          )}
                                          {sc.config.session && sc.config.session !== 'ALL' && (
                                            <Chip size="small" variant="outlined" color="warning" label={sc.config.session} sx={{ height: 19, fontSize: '0.62rem', fontWeight: 800 }} />
                                          )}
                                        </Box>
                                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                                          {sc.config.ruleSummary}
                                        </Typography>
                                      </Box>
                                      <Tooltip title="Remove Shadow-Test">
                                        <IconButton
                                          size="small"
                                          disabled={deletingId === sc.config.id}
                                          onClick={() => handleDelete(sc.config.id, sc.config.name)}
                                        >
                                          <DeleteOutlineRounded fontSize="small" />
                                        </IconButton>
                                      </Tooltip>
                                    </Box>

                                    {/* Duration Progress */}
                                    <Box>
                                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.35 }}>
                                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                                          Day {sc.daysElapsed} / {sc.config.durationDays} ({sc.daysRemaining}d left)
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                                          {sc.tradesEvaluated} live trade(s) tracked
                                        </Typography>
                                      </Box>
                                      <LinearProgress
                                        variant="determinate"
                                        value={progressPct}
                                        color={beating ? 'success' : 'info'}
                                        sx={{ height: 6, borderRadius: 3 }}
                                      />
                                    </Box>

                                    {/* Shadow vs Manual Scorecard */}
                                    <Grid container spacing={1}>
                                      <Grid size={{ xs: 4 }}>
                                        <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha('#10b981', isDark ? 0.08 : 0.05) }}>
                                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem', fontWeight: 800 }}>
                                            SHADOW P&amp;L
                                          </Typography>
                                          <Typography variant="subtitle2" sx={{ fontWeight: 900, fontFamily: 'monospace', color: sc.shadowTotalR >= 0 ? 'success.main' : 'error.main' }}>
                                            {fmtR(sc.shadowTotalR)}
                                          </Typography>
                                          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontSize: '0.67rem' }}>
                                            {money.shadow}
                                          </Typography>
                                        </Box>
                                      </Grid>
                                      <Grid size={{ xs: 4 }}>
                                        <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha('#64748b', isDark ? 0.12 : 0.06) }}>
                                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem', fontWeight: 800 }}>
                                            YOUR MANUAL
                                          </Typography>
                                          <Typography variant="subtitle2" sx={{ fontWeight: 900, fontFamily: 'monospace' }}>
                                            {fmtR(sc.actualTotalR)}
                                          </Typography>
                                          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontSize: '0.67rem' }}>
                                            {money.actual}
                                          </Typography>
                                        </Box>
                                      </Grid>
                                      <Grid size={{ xs: 4 }}>
                                        <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha(beating ? '#10b981' : '#f59e0b', isDark ? 0.1 : 0.06) }}>
                                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.64rem', fontWeight: 800 }}>
                                            FORWARD DELTA
                                          </Typography>
                                          <Typography variant="subtitle2" sx={{ fontWeight: 900, fontFamily: 'monospace', color: beating ? 'success.main' : 'warning.main' }}>
                                            {fmtR(sc.deltaR)}
                                          </Typography>
                                          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontSize: '0.67rem' }}>
                                            {money.delta}
                                          </Typography>
                                        </Box>
                                      </Grid>
                                    </Grid>

                                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                                      {sc.verdict}
                                    </Typography>

                                    {((sc.skippedNoRiskCount || 0) > 0 || (sc.skippedNoCandleCount || 0) > 0) && (
                                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                                        {(sc.skippedNoRiskCount || 0) > 0 && (
                                          <Tooltip title="Trades without an Initial Stop-Loss or 1R risk recorded cannot be simulated for RR targets. Add an SL on those trades to include them." arrow>
                                            <Chip
                                              size="small"
                                              color="warning"
                                              variant="outlined"
                                              label={`⚠️ ${sc.skippedNoRiskCount} trade(s) skipped (missing SL)`}
                                              sx={{ height: 20, fontSize: '0.64rem', fontWeight: 800 }}
                                            />
                                          </Tooltip>
                                        )}
                                        {(sc.skippedNoCandleCount || 0) > 0 && (
                                          <Tooltip title="Trades skipped because Exact Candles Only is enabled and their 1m/5m OHLC candles are not yet in the vault. Click Backfill Missing OHLC." arrow>
                                            <Chip
                                              size="small"
                                              color="warning"
                                              variant="outlined"
                                              label={`⚠️ ${sc.skippedNoCandleCount} trade(s) awaiting OHLC`}
                                              sx={{ height: 20, fontSize: '0.64rem', fontWeight: 800 }}
                                            />
                                          </Tooltip>
                                        )}
                                      </Box>
                                    )}

                                    <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.75, mt: 'auto', pt: 0.5, flexWrap: 'wrap' }}>
                                      <Button
                                        size="small"
                                        variant="outlined"
                                        color="secondary"
                                        startIcon={<FactCheckRounded sx={{ fontSize: 15 }} />}
                                        onClick={() => void handleOpenDrilldown(sc)}
                                        sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                                      >
                                        Drill Down Proof
                                      </Button>
                                      <Button
                                        size="small"
                                        variant="contained"
                                        color="success"
                                        disabled={promotingId === sc.config.id || sc.config.status === 'PROMOTED'}
                                        startIcon={<RocketLaunchRounded sx={{ fontSize: 15 }} />}
                                        onClick={() => handlePromote(sc)}
                                        sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2 }}
                                      >
                                        {promotingId === sc.config.id
                                          ? 'Promoting...'
                                          : sc.config.status === 'PROMOTED'
                                            ? 'Already Live ✓'
                                            : 'Promote to Live'}
                                      </Button>
                                    </Box>
                                  </CardContent>
                                </Card>
                              </Grid>
                            );
                          })}
                        </Grid>
                      </Box>
                    </Collapse>
                  </Box>
                );
              })}
            </Box>
          )}
        </CardContent>
      </Card>

      {/* Automatic Edge-Decay Health Monitor & Telegram Alerting */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha('#f59e0b', 0.45),
          bgcolor: alpha('#f59e0b', isDark ? 0.05 : 0.02),
        }}
      >
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <HealthAndSafetyRounded sx={{ color: 'warning.main', fontSize: 22 }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  Automatic Edge-Decay Monitor &amp; Telegram Alerts
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Audits every armed Global, Account, and Symbol-Wise Auto-Execution rule over the last 30 days. If any rule cools off, alerts you on Telegram with the #1 fresh replacement rule.
                </Typography>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button
                size="small"
                variant="outlined"
                color="warning"
                disabled={checkingDecay}
                onClick={() => handleCheckEdgeDecay(false)}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                {checkingDecay ? 'Auditing...' : 'Audit Armed Rules'}
              </Button>
              <Button
                size="small"
                variant="contained"
                color="warning"
                disabled={checkingDecay}
                startIcon={checkingDecay ? <CircularProgress size={14} color="inherit" /> : <NotificationsActiveRounded />}
                onClick={() => handleCheckEdgeDecay(true)}
                sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2 }}
              >
                Audit &amp; Alert Telegram
              </Button>
            </Box>
          </Box>

          {decayReport && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              <Alert
                severity={decayReport.coolingCount > 0 ? 'warning' : 'success'}
                sx={{ borderRadius: 2 }}
              >
                Checked <strong>{decayReport.items.length}</strong> armed rule(s) ·{' '}
                <strong>{decayReport.coolingCount}</strong> cooling ·{' '}
                {decayReport.telegramSent ? 'Telegram alert delivered ✓' : 'No Telegram alert needed'}
              </Alert>

              {decayReport.items.length > 0 && (
                <Grid container spacing={1.25}>
                  {decayReport.items.map((item, idx) => (
                    <Grid key={`${item.scopeType}-${item.symbol || item.accountId || idx}`} size={{ xs: 12, md: 6 }}>
                      <Box
                        sx={{
                          p: 1.5,
                          borderRadius: 2,
                          border: '1px solid',
                          borderColor: item.isCooling ? 'warning.main' : 'success.main',
                          bgcolor: 'background.paper',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 0.6,
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5, flexWrap: 'wrap' }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                            <Chip size="small" label={item.scopeType} color="primary" sx={{ height: 19, fontSize: '0.62rem', fontWeight: 900 }} />
                            <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                              {item.scopeLabel}
                            </Typography>
                          </Box>
                          <FreshnessChip
                            freshness={item.freshness}
                            label={item.freshnessLabel}
                            reason={item.freshnessReason}
                          />
                        </Box>
                        <Typography variant="caption" color="text.secondary">
                          Armed: <strong>{item.armedScenarioName}</strong> · {item.tradesEvaluated} trades (30D) · Recent 14D Delta:{' '}
                          <strong style={{ color: item.recent14dDeltaR >= 0 ? '#10b981' : '#ef4444' }}>
                            {fmtR(item.recent14dDeltaR)}
                          </strong>
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                          {item.freshnessReason}
                        </Typography>

                        {item.suggestedReplacementName && (
                          <Box
                            sx={{
                              mt: 0.5,
                              p: 1,
                              borderRadius: 1.5,
                              bgcolor: alpha('#10b981', isDark ? 0.1 : 0.06),
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 1,
                              flexWrap: 'wrap',
                            }}
                          >
                            <Box>
                              <Typography variant="caption" sx={{ fontWeight: 900, color: 'success.main', display: 'block' }}>
                                Fresh Replacement: {item.suggestedReplacementName}
                                {typeof item.suggestedReplacementDeltaR === 'number'
                                  ? ` (${fmtR(item.suggestedReplacementDeltaR)} vs actual)`
                                  : ''}
                              </Typography>
                              {item.suggestedReplacementSummary && (
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                                  {item.suggestedReplacementSummary}
                                </Typography>
                              )}
                            </Box>
                          </Box>
                        )}
                      </Box>
                    </Grid>
                  ))}
                </Grid>
              )}
            </Box>
          )}
        </CardContent>
      </Card>

      {/* Add Closed Trade (or Custom Trade) to Shadow-Tests Dialog */}
      <Dialog
        open={manualModalOpen}
        onClose={() => !savingManualTrade && !attachingTrades && setManualModalOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 0.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <AddRounded color="secondary" />
            <Typography variant="h6" sx={{ fontWeight: 900 }}>
              Add Closed Trade to {manualForm.symbol || 'Shadow-Tests'}
            </Typography>
          </Box>
          <IconButton
            size="small"
            disabled={savingManualTrade || attachingTrades}
            onClick={() => setManualModalOpen(false)}
          >
            <CloseRounded />
          </IconButton>
        </DialogTitle>
        <Box sx={{ px: 2.5, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Tabs
            value={addTradeTab}
            onChange={(_, v) => setAddTradeTab(v)}
            textColor="secondary"
            indicatorColor="secondary"
          >
            <Tab
              value="PICK_CLOSED"
              label={`Pick Existing Closed Trade (${candidateTrades.length})`}
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 40 }}
            />
            <Tab
              value="CUSTOM"
              label="Enter Custom Paper Trade"
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 40 }}
            />
          </Tabs>
        </Box>
        <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {addTradeTab === 'PICK_CLOSED' ? (
            <>
              <TextField
                size="small"
                fullWidth
                placeholder="Search by date (e.g. 2026-12-12), LONG/SHORT, price, or symbol..."
                value={candidateSearch}
                onChange={(e) => setCandidateSearch(e.target.value)}
              />
              {loadingCandidates ? (
                <Box sx={{ py: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                  <CircularProgress size={20} color="secondary" />
                  <Typography variant="caption" color="text.secondary">
                    Loading your closed {manualForm.symbol || ''} trades...
                  </Typography>
                </Box>
              ) : candidateTrades.length === 0 ? (
                <Alert severity="info">No closed trades found for {manualForm.symbol || 'this scope'}.</Alert>
              ) : (
                <Box sx={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {candidateTrades
                    .filter((t) => {
                      const q = candidateSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        t.date.toLowerCase().includes(q) ||
                        t.symbol.toLowerCase().includes(q) ||
                        t.direction.toLowerCase().includes(q) ||
                        String(t.entryPrice).includes(q) ||
                        String(t.exitPrice).includes(q)
                      );
                    })
                    .map((t) => {
                      const isAttached = alreadyAttachedIds.includes(t.id);
                      const isChecked = selectedTradeIds.includes(t.id);
                      const currSym = t.currency === 'INR' ? '₹' : '$';
                      return (
                        <Box
                          key={t.id}
                          onClick={() => {
                            if (isAttached) return;
                            setSelectedTradeIds((prev) =>
                              prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                            );
                          }}
                          sx={{
                            px: 1.25,
                            py: 0.85,
                            borderRadius: 1.75,
                            border: '1px solid',
                            borderColor: isAttached
                              ? 'success.main'
                              : isChecked
                                ? 'secondary.main'
                                : 'divider',
                            bgcolor: isChecked
                              ? alpha('#8b5cf6', isDark ? 0.12 : 0.06)
                              : isAttached
                                ? alpha('#10b981', isDark ? 0.08 : 0.04)
                                : 'background.paper',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 1,
                            cursor: isAttached ? 'default' : 'pointer',
                          }}
                        >
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                            <Checkbox
                              size="small"
                              checked={isAttached || isChecked}
                              disabled={isAttached}
                              sx={{ p: 0.25 }}
                            />
                            <Typography variant="caption" sx={{ fontWeight: 900, fontFamily: 'monospace' }}>
                              {t.date}
                            </Typography>
                            <Chip
                              size="small"
                              label={t.direction}
                              color={t.direction === 'LONG' ? 'success' : 'error'}
                              sx={{ height: 19, fontSize: '0.62rem', fontWeight: 900 }}
                            />
                            <Typography variant="caption" sx={{ fontWeight: 800 }}>
                              {t.symbol}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                              {t.entryPrice} → {t.exitPrice}
                              {t.stopLoss ? ` (SL ${t.stopLoss})` : ' (No SL)'}
                            </Typography>
                          </Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                            <Typography
                              variant="caption"
                              sx={{
                                fontWeight: 900,
                                fontFamily: 'monospace',
                                color: t.netPnL >= 0 ? 'success.main' : 'error.main',
                              }}
                            >
                              {t.netPnL >= 0 ? '+' : '-'}
                              {currSym}
                              {Math.abs(t.netPnL).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                              {typeof t.realizedR === 'number' ? ` (${t.realizedR >= 0 ? '+' : ''}${t.realizedR.toFixed(2)}R)` : ''}
                            </Typography>
                            {isAttached && (
                              <Chip
                                size="small"
                                color="success"
                                label="Added ✓"
                                onDelete={() => void handleDetachClosedTrade(t.id)}
                                sx={{ height: 20, fontSize: '0.62rem', fontWeight: 900 }}
                              />
                            )}
                          </Box>
                        </Box>
                      );
                    })}
                </Box>
              )}
            </>
          ) : (
            <>
              <Alert severity="info" sx={{ borderRadius: 2, py: 0.5 }}>
                Manual shadow trades are stored <strong>only inside your Shadow-Tests</strong> (never added to your real broker journal). Stored 1m/5m OHLC candles are automatically attached for exact bar-by-bar replay!
              </Alert>

              <Grid container spacing={1.5}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    label="Symbol"
                    size="small"
                    fullWidth
                    required
                    placeholder="e.g. XAUUSD or CRUDEOILMINI"
                    value={manualForm.symbol}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, symbol: e.target.value.toUpperCase() }))}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Direction</InputLabel>
                    <Select
                      label="Direction"
                      value={manualForm.direction}
                      onChange={(e) => setManualForm((prev) => ({ ...prev, direction: e.target.value as 'LONG' | 'SHORT' }))}
                    >
                      <MenuItem value="LONG">LONG (Buy)</MenuItem>
                      <MenuItem value="SHORT">SHORT (Sell)</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    label="Entry Date & Time"
                    type="datetime-local"
                    size="small"
                    fullWidth
                    required
                    value={manualForm.entryTime}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, entryTime: e.target.value }))}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    label="Exit Date & Time (Optional)"
                    type="datetime-local"
                    size="small"
                    fullWidth
                    helperText="Defaults to +60m for Hands-Off OHLC replay"
                    value={manualForm.exitTime}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, exitTime: e.target.value }))}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="Entry Price"
                    type="number"
                    size="small"
                    fullWidth
                    required
                    value={manualForm.entryPrice}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, entryPrice: e.target.value }))}
                    slotProps={{ htmlInput: { step: 'any' } }}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="Initial Stop-Loss"
                    type="number"
                    size="small"
                    fullWidth
                    required
                    value={manualForm.stopLoss}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, stopLoss: e.target.value }))}
                    slotProps={{ htmlInput: { step: 'any' } }}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="Manual Exit Price (Opt.)"
                    type="number"
                    size="small"
                    fullWidth
                    placeholder="Blank = 0R"
                    value={manualForm.exitPrice}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, exitPrice: e.target.value }))}
                    slotProps={{ htmlInput: { step: 'any' } }}
                  />
                </Grid>

                <Grid size={{ xs: 6, sm: 4 }}>
                  <TextField
                    label="1R Risk Amount"
                    type="number"
                    size="small"
                    fullWidth
                    value={manualForm.riskAmount}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, riskAmount: e.target.value }))}
                    slotProps={{ htmlInput: { step: 'any', min: '0.01' } }}
                  />
                </Grid>
                <Grid size={{ xs: 6, sm: 4 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Currency</InputLabel>
                    <Select
                      label="Currency"
                      value={manualForm.currency}
                      onChange={(e) => setManualForm((prev) => ({ ...prev, currency: e.target.value as 'USD' | 'INR' }))}
                    >
                      <MenuItem value="USD">USD ($)</MenuItem>
                      <MenuItem value="INR">INR (₹)</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="Peak MFE R (Optional)"
                    type="number"
                    size="small"
                    fullWidth
                    placeholder="e.g. 2.5"
                    helperText="Fallback if OHLC not cached"
                    value={manualForm.peakMfeR}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, peakMfeR: e.target.value }))}
                    slotProps={{ htmlInput: { step: '0.1', min: '0' } }}
                  />
                </Grid>

                <Grid size={{ xs: 12 }}>
                  <TextField
                    label="Notes (Optional)"
                    size="small"
                    fullWidth
                    placeholder="e.g. Missed London breakout setup, testing 1:4 vs Trail"
                    value={manualForm.notes}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, notes: e.target.value }))}
                  />
                </Grid>
              </Grid>
            </>
          )}

          {manualForm.groupCount > 1 && (
            <FormControlLabel
              control={
                <Switch
                  checked={manualForm.applyToAllInSymbol}
                  onChange={(e) => setManualForm((prev) => ({ ...prev, applyToAllInSymbol: e.target.checked }))}
                />
              }
              label={
                <Typography variant="caption" sx={{ fontWeight: 800 }}>
                  Apply to all {manualForm.groupCount} active {manualForm.symbol || 'matching'} Shadow-Tests at once
                </Typography>
              }
            />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.25 }}>
          <Button
            variant="outlined"
            disabled={savingManualTrade || attachingTrades}
            onClick={() => setManualModalOpen(false)}
            sx={{ textTransform: 'none', fontWeight: 800 }}
          >
            Cancel
          </Button>
          {addTradeTab === 'PICK_CLOSED' ? (
            <Button
              variant="contained"
              color="secondary"
              disabled={attachingTrades || selectedTradeIds.length === 0}
              startIcon={attachingTrades ? <CircularProgress size={14} color="inherit" /> : <AddRounded />}
              onClick={() => void handleAttachSelectedTrades()}
              sx={{ textTransform: 'none', fontWeight: 900 }}
            >
              {attachingTrades
                ? 'Adding...'
                : `Add Selected Closed Trade${selectedTradeIds.length === 1 ? '' : 's'} (${selectedTradeIds.length})`}
            </Button>
          ) : (
            <Button
              variant="contained"
              color="secondary"
              disabled={savingManualTrade}
              startIcon={savingManualTrade ? <CircularProgress size={14} color="inherit" /> : <AddRounded />}
              onClick={() => void handleSaveManualTrade()}
              sx={{ textTransform: 'none', fontWeight: 900 }}
            >
              {savingManualTrade ? 'Adding...' : 'Add Custom Paper Trade'}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* Trade-by-Trade Shadow-Test Proof Drill-Down Dialog */}
      <Dialog
        open={drilldownState.open}
        onClose={() => setDrilldownState((prev) => ({ ...prev, open: false }))}
        maxWidth="xl"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <FactCheckRounded color="secondary" />
            <Typography variant="h6" sx={{ fontWeight: 900 }}>
              Shadow-Test Trade Proof: {drilldownState.config?.name || ''}
            </Typography>
            {drilldownState.config?.symbol && (
              <Chip size="small" color="info" label={drilldownState.config.symbol} sx={{ fontWeight: 900 }} />
            )}
            <Chip
              size="small"
              color={handsOffMode ? 'success' : 'default'}
              label={handsOffMode ? 'Hands-Off Auto (Post-Exit SL/BE/Target)' : 'Manual-Assist Overlay'}
              sx={{ fontWeight: 800 }}
            />
          </Box>
          <IconButton size="small" onClick={() => setDrilldownState((prev) => ({ ...prev, open: false }))}>
            <CloseRounded />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {drilldownState.loading ? (
            <Box sx={{ py: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.5 }}>
              <CircularProgress size={22} color="secondary" />
              <Typography variant="body2" color="text.secondary">
                Replaying exact 1m/5m OHLC candles for every live trade since {drilldownState.config?.startedAt.slice(0, 10)}...
              </Typography>
            </Box>
          ) : drilldownState.error ? (
            <Alert severity="error">{drilldownState.error}</Alert>
          ) : drilldownState.simulation ? (
            <SimulatorResultsView result={drilldownState.simulation} />
          ) : (
            <Alert severity="info">No trades tracked yet for this Shadow-Test.</Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.25 }}>
          <Button
            variant="outlined"
            onClick={() => setDrilldownState((prev) => ({ ...prev, open: false }))}
            sx={{ textTransform: 'none', fontWeight: 800 }}
          >
            Close Proof
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
