import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  LinearProgress,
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
import type {
  IAutoExecutionSimulationCurrencyBreakdown,
  IAutoExecutionSimulationResult,
  IEdgeDecayReport,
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
                      <IconButton size="small" aria-label="Toggle instrument shadow group">
                        {isCollapsed ? <ExpandMoreRounded fontSize="small" /> : <ExpandLessRounded fontSize="small" />}
                      </IconButton>
                    </Box>

                    <Collapse in={!isCollapsed}>
                      <Box sx={{ p: 1.5 }}>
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
