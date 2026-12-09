import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useOutletContext, Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import { dateToIsoWeek, getAdjacentIsoWeek } from '@tradevault/shared';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Tooltip from '@mui/material/Tooltip';
import { useTheme as useMuiTheme } from '@mui/material/styles';

// Icons
import TrendingUpIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownIcon from '@mui/icons-material/TrendingDownRounded';
import PercentIcon from '@mui/icons-material/PercentRounded';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsRounded';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import InsightsIcon from '@mui/icons-material/InsightsRounded';
import RateReviewIcon from '@mui/icons-material/RateReviewRounded';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesomeRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import CandlestickChartRoundedIcon from '@mui/icons-material/CandlestickChartRounded';
import Alert from '@mui/material/Alert';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../lib/api.js';
import { formatCurrency, formatPercent, formatR, formatDate } from '../lib/utils.js';
import { TradeInstrumentBadge } from '../components/trades/TradeInstrumentBadge.js';
import { MultiPanelEquityCurve } from '../components/dashboard/MultiPanelEquityCurve.js';
import { useTradeDrilldown } from '../context/TradeDrillContext.js';
import { useAuth } from '../context/AuthContext.js';
import { DateRangeFilter } from '../components/ui/DateRangeFilter.js';
import { useDateRange } from '../context/DateRangeContext.js';
import { useAccountScope, useAccountCapabilities } from '../context/AccountScopeContext.js';
import { LiveOpenTradeWatcher } from '../components/trades/live/LiveOpenTradeWatcher.js';
import { PropChallengePanel } from '../components/dashboard/PropChallengePanel.js';
import { LiveMarketChart } from '../components/dashboard/PropLiveMarketChart.js';
import { HelpHint } from '../components/help/index.js';
import { DashboardAiBriefingCard } from '../components/dashboard/DashboardAiBriefingCard.js';
import { QuickStartOnboardingCard } from '../components/onboarding/QuickStartOnboardingCard.js';
import { toast } from '../context/ToastContext.js';

export function DashboardPage() {
  const navigate = useNavigate();
  const outletCtx = useOutletContext<{
    selectedAccountId?: string;
    scope?: string;
    isPropMode?: boolean;
    openTradeModal?: () => void;
    openFeatureGuide?: () => void;
    openWelcomeWizard?: () => void;
    openProductTour?: () => void;
  } | null>();
  const { openDrill } = useTradeDrilldown();
  const { startDate, endDate, preset } = useDateRange();
  const { scope, isPropMode, queryParams, selectedAccountId, accounts, propAccounts, currency: scopeCurrency, isMultiCurrency, currencies } = useAccountScope();
  const caps = useAccountCapabilities();
  const { user } = useAuth();
  const [showNormalMarketChart, setShowNormalMarketChart] = useState<boolean>(() =>
    Boolean(user?.liveWatcherSettings?.displaySettings?.autoExpandCharts)
  );

  useEffect(() => {
    if (user?.liveWatcherSettings?.displaySettings?.autoExpandCharts !== undefined) {
      setShowNormalMarketChart(Boolean(user.liveWatcherSettings.displaySettings.autoExpandCharts));
    }
  }, [user?.liveWatcherSettings?.displaySettings?.autoExpandCharts]);

  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const { data: aiBriefingRes, isLoading: isBriefingLoading } = useQuery({
    queryKey: ['dashboard-ai-briefing'],
    queryFn: () => api.dashboard.aiBriefing(),
    staleTime: 5 * 60 * 1000,
  });

  const briefingMutation = useMutation({
    mutationFn: () => api.dashboard.regenerateAiBriefing(),
    onSuccess: (data: any) => {
      queryClient.setQueryData(['dashboard-ai-briefing'], data);
      toast.success('Morning AI Trading Briefing updated!');
    },
    onError: (err: any) => {
      toast.error(err.message || 'Failed to generate briefing');
    },
  });

  const aiBriefing = (aiBriefingRes as any)?.data ?? aiBriefingRes;

  useEffect(() => {
    if (searchParams.get('aiBriefing') === '1' && !briefingMutation.isPending) {
      briefingMutation.mutate();
    }
  }, [searchParams]);
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const chartGridColor = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.08)';
  const chartAxisColor = isDark ? '#94A3B8' : '#64748B';
  const chartTooltipStyle = {
    backgroundColor: muiTheme.palette.background.paper,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.15)',
    color: muiTheme.palette.text.primary,
    borderRadius: '10px',
    fontSize: '12px',
    boxShadow: isDark
      ? '0 10px 25px -5px rgba(0, 0, 0, 0.6)'
      : '0 10px 25px -5px rgba(15, 23, 42, 0.15)',
    padding: '8px 12px',
  };

  const { data: stats, isLoading } = useQuery({
    queryKey: ['dashboard-stats', queryParams, startDate, endDate],
    queryFn: () =>
      api.dashboard.stats({
        ...queryParams,
        accountId: selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : queryParams.accountId,
        startDate,
        endDate,
      }),
  });

  const activeCurrency = useMemo(() => {
    if (caps.currency.code && caps.currency.code !== 'MULTI') return caps.currency.code;
    if (stats?.primaryCurrency) return stats.primaryCurrency;
    if (scopeCurrency && scopeCurrency !== 'MULTI') return scopeCurrency;
    const breakdownKeys = Object.keys(stats?.currencyBreakdown || stats?.byCurrency || {});
    if (breakdownKeys.length === 1) return breakdownKeys[0];
    if (selectedAccountId && selectedAccountId !== 'ALL') {
      const acc = accounts.find((a: any) => a.id === selectedAccountId || a._id === selectedAccountId);
      if (acc?.baseCurrency) return acc.baseCurrency;
    }
    if (isPropMode && propAccounts.length > 0) {
      return propAccounts[0]?.baseCurrency || 'USD';
    }
    return 'USD';
  }, [caps.currency.code, stats?.primaryCurrency, stats?.currencyBreakdown, stats?.byCurrency, scopeCurrency, selectedAccountId, accounts, isPropMode, propAccounts]);

  const { data: recentTradesData } = useQuery({
    queryKey: ['recent-trades', queryParams],
    queryFn: () =>
      api.trades.list({
        ...queryParams,
        accountId: selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : queryParams.accountId,
        limit: 5,
        sortBy: 'tradeDate',
        sortOrder: 'desc',
      }),
  });

  const { data: reviewQueueData } = useQuery({
    queryKey: ['review-queue', queryParams],
    queryFn: () => api.review.queue(queryParams),
  });

  const { data: weeklyReviews } = useQuery({
    queryKey: ['weekly-reviews', queryParams],
    queryFn: () =>
      api.review.listWeekly(
        selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : queryParams
      ),
  });

  const lastCompletedIsoWeek = useMemo(() => {
    try {
      return getAdjacentIsoWeek(dateToIsoWeek(new Date()), -1);
    } catch {
      return '2026-W43';
    }
  }, []);

  const isSunday = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
      }).format(new Date());
      return parts === 'Sun';
    } catch {
      return new Date().getDay() === 0;
    }
  }, []);

  const isLastWeekFinalized = useMemo(() => {
    if (!weeklyReviews || !Array.isArray(weeklyReviews)) return false;
    return weeklyReviews.some(
      (r: any) => r.week === lastCompletedIsoWeek && r.status === 'FINALIZED'
    );
  }, [weeklyReviews, lastCompletedIsoWeek]);

  const showWeeklyReviewPrompt = isSunday || !isLastWeekFinalized;

  const { data: systemStatusResp, refetch: refetchSystemStatus } = useQuery({
    queryKey: ['system-status'],
    queryFn: () => api.settings.systemStatus(),
    staleTime: 60 * 1000,
  });
  const [isRunningBackup, setIsRunningBackup] = useState(false);

  const handleRunBackupNow = async () => {
    setIsRunningBackup(true);
    try {
      await api.settings.runBackup();
      await refetchSystemStatus();
    } catch {
      await refetchSystemStatus();
    } finally {
      setIsRunningBackup(false);
    }
  };

  const backupInfo = (systemStatusResp as any)?.data?.backup || (systemStatusResp as any)?.backup;

  const showBackupWarning = Boolean(
    backupInfo?.configured &&
      (backupInfo.result === 'FAILED' ||
        backupInfo.result === 'SUSPICIOUS' ||
        (backupInfo.lastSuccessAt &&
          Date.now() - new Date(backupInfo.lastSuccessAt).getTime() > 48 * 3600 * 1000) ||
        (!backupInfo.lastSuccessAt && backupInfo.lastRunAt))
  );

  const recentTrades = Array.isArray(recentTradesData)
    ? recentTradesData
    : recentTradesData?.data || [];

  if (isLoading) {
    return (
      <Box sx={{ maxWidth: 1400, mx: 'auto', spaceY: 3 }}>
        <Skeleton variant="rounded" height={60} sx={{ mb: 3 }} />
        <Grid container spacing={3} sx={{ mb: 3 }}>
          {[1, 2, 3, 4].map((i) => (
            <Grid key={i} size={{ xs: 12, sm: 6, lg: 3 }}>
              <Skeleton variant="rounded" height={130} />
            </Grid>
          ))}
        </Grid>
        <Grid container spacing={3}>
          <Grid size={{ xs: 12, lg: 8 }}>
            <Skeleton variant="rounded" height={360} />
          </Grid>
          <Grid size={{ xs: 12, lg: 4 }}>
            <Skeleton variant="rounded" height={360} />
          </Grid>
        </Grid>
      </Box>
    );
  }

  const isNetPositive = (stats?.netPnL || 0) >= 0;

  return (
    <Box sx={{ maxWidth: 1400, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 3.5 }}>
      {/* Morning AI Trading Readiness & Session Briefing */}
      <DashboardAiBriefingCard
        briefing={aiBriefing}
        isLoading={isBriefingLoading || briefingMutation.isPending}
        onRefresh={() => briefingMutation.mutate()}
        currency={activeCurrency}
      />

      {/* Prop Challenge Health Overview Panel in Prop Mode */}
      {caps.prop.showChallengePanel && <PropChallengePanel />}

      {/* Live Market Chart Terminal in Normal Accounts Mode */}
      {!caps.prop.isProp && (caps.marketData.fyersHistory || caps.marketData.angelOneFallback) && (
        <Card sx={{ p: 2, borderRadius: 2.5 }}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              mb: showNormalMarketChart ? 1.5 : 0,
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <CandlestickChartRoundedIcon sx={{ color: '#8B5CF6', fontSize: 22 }} />
              <Typography variant="h6" sx={{ fontWeight: 800, fontSize: '1rem', letterSpacing: '-0.01em' }}>
                Live Market Chart Terminal
              </Typography>
              <Chip
                label={caps.broker.isFyers ? "LIVE SPOT / FYERS" : "LIVE FEED"}
                size="small"
                sx={{
                  height: 20,
                  fontSize: '0.625rem',
                  fontWeight: 800,
                  bgcolor: 'rgba(16, 185, 129, 0.15)',
                  color: '#10B981',
                }}
              />
            </Box>
            <Button
              size="small"
              variant={showNormalMarketChart ? 'contained' : 'outlined'}
              startIcon={<CandlestickChartRoundedIcon sx={{ fontSize: 15 }} />}
              onClick={() => setShowNormalMarketChart((prev) => !prev)}
              sx={{
                textTransform: 'none',
                fontWeight: 700,
                fontSize: '0.75rem',
                borderRadius: 1.5,
                ...(showNormalMarketChart
                  ? { bgcolor: '#10B981', '&:hover': { bgcolor: '#059669' } }
                  : {}),
              }}
            >
              {showNormalMarketChart ? 'Hide Live Chart' : 'Show Live Chart'}
            </Button>
          </Box>
          {showNormalMarketChart && (
            <LiveMarketChart
              mode="NORMAL"
              initialSymbol={caps.currency.code === 'INR' ? "NIFTY" : undefined}
              height={380}
            />
          )}
        </Card>
      )}

      {/* Multi-Currency Scope Breakdown Notice */}
      {stats?.hasMultipleCurrencies && (
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          Multiple currencies detected across accounts in scope ({Object.keys(stats.currencyBreakdown || {}).join(', ')}).
        </Alert>
      )}
      {/* Daily Loss Breach Critical Alert Banner */}
      {reviewQueueData?.dailyLossBreach?.breached && (
        <Alert
          severity="error"
          variant="filled"
          icon={<WarningAmberIcon fontSize="inherit" />}
          onClick={() => {
            const rawDate = reviewQueueData.dailyLossBreach.date || new Date().toISOString().slice(0, 10);
            const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
            openDrill({
              kind: 'FILTER',
              filter: { date: dateStr },
              label: 'Daily Loss Breach Session Trades',
            });
          }}
          sx={{
            borderRadius: 2,
            fontWeight: 700,
            backgroundColor: '#DC2626',
            boxShadow: '0 4px 14px rgba(220, 38, 38, 0.35)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease',
            '&:hover': { transform: 'scale(1.005)' },
          }}
        >
          {reviewQueueData.dailyLossBreach.message ||
            `Risk Rule Alert: Maximum daily loss limit of ${formatCurrency(reviewQueueData.dailyLossBreach.maxDailyLoss, reviewQueueData.dailyLossBreach.currency || activeCurrency)} breached! Click to inspect today's trades.`}
        </Alert>
      )}

      {/* Weekly Review Ready Prompt Banner */}
      {showWeeklyReviewPrompt && (
        <Card
          variant="outlined"
          sx={{
            p: 2,
            borderRadius: 2.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 2,
            background: isDark
              ? 'linear-gradient(90deg, rgba(14, 165, 233, 0.12) 0%, rgba(99, 102, 241, 0.08) 100%)'
              : 'linear-gradient(90deg, #F0F9FF 0%, #EEF2FF 100%)',
            borderColor: isDark ? 'rgba(14, 165, 233, 0.3)' : 'rgba(14, 165, 233, 0.25)',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <RateReviewIcon sx={{ color: '#0EA5E9', fontSize: 28 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                Weekly Review Ready — Week {lastCompletedIsoWeek}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {isLastWeekFinalized
                  ? 'Sunday review cycle: inspect performance and evaluate focus rule adherence.'
                  : `Week ${lastCompletedIsoWeek} review is awaiting completion. Finalize your metrics and set your focus rule.`}
              </Typography>
            </Box>
          </Box>
          <Button
            variant="contained"
            size="small"
            onClick={() => navigate(`/review/weekly?week=${lastCompletedIsoWeek}`)}
            sx={{
              borderRadius: 2,
              textTransform: 'none',
              fontWeight: 700,
              backgroundColor: '#0EA5E9',
              '&:hover': { backgroundColor: '#0284C7' },
            }}
          >
            Open Weekly Review
          </Button>
        </Card>
      )}

      {/* Off-Site Backup Health Warning Banner */}
      {showBackupWarning && (
        <Alert
          severity={backupInfo?.result === 'FAILED' ? 'error' : 'warning'}
          icon={<WarningAmberIcon />}
          action={
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Button
                color="inherit"
                size="small"
                variant="outlined"
                disabled={isRunningBackup}
                onClick={handleRunBackupNow}
                sx={{ fontWeight: 700, textTransform: 'none' }}
              >
                {isRunningBackup ? 'Running Backup...' : 'Run Backup Now'}
              </Button>
              <Button
                color="inherit"
                size="small"
                onClick={() => navigate('/settings')}
                sx={{ fontWeight: 700, textTransform: 'none' }}
              >
                Inspect Settings
              </Button>
            </Box>
          }
          sx={{
            borderRadius: 2,
            fontWeight: 600,
          }}
        >
          {backupInfo?.result === 'FAILED'
            ? `Automated Off-Site Backup Failed: ${backupInfo.error || 'Check logs for details.'} Run backup to protect your records.`
            : backupInfo?.result === 'SUSPICIOUS'
            ? `Automated Off-Site Backup Alert: Suspicious data drop detected during last run (${backupInfo.error || 'check logs'}).`
            : `Automated Off-Site Backup Notice: Last successful backup was over 48 hours ago (${backupInfo?.lastSuccessAt ? new Date(backupInfo.lastSuccessAt).toLocaleString() : 'Never'}).`}
        </Alert>
      )}

      {/* Top Header & Range Filters */}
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
        <Box>
          <Typography
            variant="h5"
            sx={{
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: muiTheme.palette.text.primary,
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
            }}
          >
            Performance Overview
            <Chip
              label="Live Metrics"
              size="small"
              sx={{
                height: 20,
                fontSize: '0.625rem',
                fontWeight: 700,
                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : 'rgba(5, 150, 105, 0.12)',
                color: muiTheme.palette.primary.main,
                border: `1px solid ${isDark ? 'rgba(16, 185, 129, 0.3)' : 'rgba(5, 150, 105, 0.25)'}`,
              }}
            />
          </Typography>
          <Typography variant="body2" sx={{ color: muiTheme.palette.text.secondary, mt: 0.5 }}>
            Discretionary execution analytics, equity curve, and discipline metrics
          </Typography>
        </Box>

        {/* Date Range Selector */}
        <DateRangeFilter />
      </Box>

      {/* Live Open Trade Watcher (MTM, Unrealized R, Distance to SL/Target) */}
      {caps.live.watcher && (
        <LiveOpenTradeWatcher
          accountId={selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
        />
      )}

      {/* Quick-Start Onboarding Checklist (auto-hides once complete or dismissed) */}
      <QuickStartOnboardingCard
        totalTrades={Number(stats?.closedTradesCount || 0) + Number(stats?.openTradesCount || 0)}
        onOpenTradeModal={outletCtx?.openTradeModal}
        onOpenFeatureGuide={outletCtx?.openFeatureGuide}
        onOpenWelcomeWizard={outletCtx?.openWelcomeWizard}
        onOpenProductTour={outletCtx?.openProductTour}
      />

      {/* KPI Stats Grid */}
      <Grid container spacing={2.5}>
        {/* Card 1: Net Realized P&L */}
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <Tooltip title="Net Realized P&L: Total closed profits minus closed losses, broker commissions, and swap fees across the selected date range. Click to inspect all closed trades." arrow>
            <Card
              onClick={() =>
                openDrill({
                  kind: 'FILTER',
                  filter: { status: 'CLOSED', startDate, endDate },
                  label: 'All Closed Portfolio Trades',
                })
              }
              sx={{
                height: '100%',
                position: 'relative',
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                '&:hover': { transform: 'translateY(-2px)', boxShadow: 3 },
              }}
            >
              <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, color: muiTheme.palette.text.secondary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Net Realized P&L
                  </Typography>
                  <Box
                    sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isNetPositive ? muiTheme.palette.profit.bg : muiTheme.palette.loss.bg,
                      color: isNetPositive ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                    }}
                  >
                    {isNetPositive ? <TrendingUpIcon fontSize="small" /> : <TrendingDownIcon fontSize="small" />}
                  </Box>
                </Box>

                {stats?.byCurrency && Object.keys(stats.byCurrency).length > 1 ? (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 1.5 }}>
                    {Object.entries(stats.byCurrency).map(([curr, currStat]: [string, any]) => (
                      <Box key={curr} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Chip label={curr} size="small" sx={{ height: 18, fontSize: '0.625rem', fontWeight: 700 }} />
                        <Typography
                          variant="h6"
                          sx={{
                            fontWeight: 800,
                            fontFamily: `'JetBrains Mono', monospace`,
                            color: currStat.netPnL >= 0 ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                          }}
                        >
                          {formatCurrency(currStat.netPnL, curr)}
                        </Typography>
                      </Box>
                    ))}
                  </Box>
                ) : (
                  <Typography
                    variant="h4"
                    sx={{
                      fontWeight: 800,
                      fontFamily: `'JetBrains Mono', monospace`,
                      color: isNetPositive ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                      mb: 1.5,
                    }}
                  >
                    {formatCurrency(stats?.netPnL, activeCurrency)}
                  </Typography>
                )}

                <Divider sx={{ mb: 1.5 }} />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', color: muiTheme.palette.text.secondary }}>
                  <Tooltip title="Gross trading profits before broker commissions and exchange transaction fees" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Gross: <strong>{formatCurrency(stats?.grossPnL, activeCurrency)}</strong></Box>
                  </Tooltip>
                  <Tooltip title="Total broker commissions, exchange transaction charges, GST, and overnight swap fees deducted" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Fees: <strong>{formatCurrency(stats?.totalCosts, activeCurrency)}</strong></Box>
                  </Tooltip>
                </Box>
              </CardContent>
            </Card>
          </Tooltip>
        </Grid>

        {/* Card 2: Win Rate & Outcome */}
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <Tooltip title="Win Rate: Percentage of closed trades that resulted in a positive net profit. Click to inspect all winning trades." arrow>
            <Card
              onClick={() =>
                openDrill({
                  kind: 'FILTER',
                  filter: { outcome: 'WIN', startDate, endDate },
                  label: 'Winning Trades',
                })
              }
              sx={{
                height: '100%',
                cursor: 'pointer',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                '&:hover': { transform: 'translateY(-2px)', boxShadow: 3 },
              }}
            >
              <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: muiTheme.palette.text.secondary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Win Rate & Outcome
                    </Typography>
                    <HelpHint hintKey="metric.winRateCredible" />
                  </Box>
                  <Box
                    sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : 'rgba(37, 99, 235, 0.1)',
                      color: '#3B82F6',
                    }}
                  >
                    <PercentIcon fontSize="small" />
                  </Box>
                </Box>

                <Typography
                  variant="h4"
                  sx={{
                    fontWeight: 800,
                    fontFamily: `'JetBrains Mono', monospace`,
                    color: muiTheme.palette.text.primary,
                    mb: 1.5,
                  }}
                >
                  {formatPercent(stats?.winRate)}
                </Typography>

                <Divider sx={{ mb: 1.5 }} />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem' }}>
                  <Tooltip title="Total winning executions. Click to inspect." arrow>
                    <Box
                      component="span"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        openDrill({ kind: 'FILTER', filter: { outcome: 'WIN', startDate, endDate }, label: 'Winning Trades' });
                      }}
                      sx={{ color: muiTheme.palette.profit.main, fontWeight: 700, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                    >
                      {stats?.winningTradesCount || 0} Wins
                    </Box>
                  </Tooltip>
                  <Tooltip title="Total losing executions. Click to inspect." arrow>
                    <Box
                      component="span"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        openDrill({ kind: 'FILTER', filter: { outcome: 'LOSS', startDate, endDate }, label: 'Losing Trades' });
                      }}
                      sx={{ color: muiTheme.palette.loss.main, fontWeight: 700, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                    >
                      {stats?.losingTradesCount || 0} Losses
                    </Box>
                  </Tooltip>
                  <Tooltip title="Total closed executions in current date range. Click to inspect." arrow>
                    <Box
                      component="span"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        openDrill({ kind: 'FILTER', filter: { status: 'CLOSED', startDate, endDate }, label: 'All Closed Trades' });
                      }}
                      sx={{ color: muiTheme.palette.text.secondary, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                    >
                      {stats?.closedTradesCount || 0} Total
                    </Box>
                  </Tooltip>
                </Box>
              </CardContent>
            </Card>
          </Tooltip>
        </Grid>

        {/* Card 3: Profit Factor & Expectancy */}
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <Tooltip title="Profit Factor: Gross Profit divided by Gross Loss. Above 1.5 is a solid mathematical edge; below 1.0 means you lost more than you made. Click to inspect trades." arrow>
            <Card
              onClick={() =>
                openDrill({
                  kind: 'FILTER',
                  filter: { status: 'CLOSED', startDate, endDate },
                  label: 'Closed Trades (Expectancy Subset)',
                })
              }
              sx={{
                height: '100%',
                cursor: 'pointer',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                '&:hover': { transform: 'translateY(-2px)', boxShadow: 3 },
              }}
            >
              <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: muiTheme.palette.text.secondary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Profit Factor & Expectancy
                    </Typography>
                    <HelpHint hintKey="metric.profitFactor" />
                  </Box>
                  <Box
                    sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : 'rgba(217, 119, 6, 0.1)',
                      color: '#F59E0B',
                    }}
                  >
                    <EmojiEventsIcon fontSize="small" />
                  </Box>
                </Box>

                <Typography
                  variant="h4"
                  sx={{
                    fontWeight: 800,
                    fontFamily: `'JetBrains Mono', monospace`,
                    color: muiTheme.palette.text.primary,
                    mb: 1.5,
                  }}
                >
                  {stats?.profitFactor ? stats.profitFactor.toFixed(2) : '—'}
                </Typography>

                <Divider sx={{ mb: 1.5 }} />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', color: muiTheme.palette.text.secondary }}>
                  <Tooltip title="Expected average profit or loss per trade based on win rate and payoff ratio" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Expectancy: <strong>{formatCurrency(stats?.expectancy, activeCurrency)}</strong></Box>
                  </Tooltip>
                  <Tooltip title="Average realized Return-to-Risk multiple per trade (+1.5R means average win is 1.5x planned risk)" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Avg R: <strong>{formatR(stats?.avgRealizedR)}</strong></Box>
                  </Tooltip>
                </Box>
              </CardContent>
            </Card>
          </Tooltip>
        </Grid>

        {/* Card 4: Drawdown & Discipline */}
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <Tooltip title="Max Drawdown: Largest percentage drop in account equity from its historical high watermark. Click to inspect losing trades." arrow>
            <Card
              onClick={() =>
                openDrill({
                  kind: 'FILTER',
                  filter: { outcome: 'LOSS', startDate, endDate },
                  label: 'Drawdown / Losing Trades',
                })
              }
              sx={{
                height: '100%',
                cursor: 'pointer',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                '&:hover': { transform: 'translateY(-2px)', boxShadow: 3 },
              }}
            >
              <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: muiTheme.palette.text.secondary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Max Drawdown & Discipline
                    </Typography>
                    <HelpHint hintKey="metric.drawdown" />
                  </Box>
                  <Box
                    sx={{
                      width: 32,
                      height: 32,
                      borderRadius: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: muiTheme.palette.loss.bg,
                      color: muiTheme.palette.loss.main,
                    }}
                  >
                    <WarningAmberIcon fontSize="small" />
                  </Box>
                </Box>

                <Typography
                  variant="h4"
                  sx={{
                    fontWeight: 800,
                    fontFamily: `'JetBrains Mono', monospace`,
                    color: muiTheme.palette.loss.main,
                    mb: 1.5,
                  }}
                >
                  {stats?.maxDrawdownPercent ? `-${formatPercent(stats.maxDrawdownPercent)}` : '0.0%'}
                </Typography>

                <Divider sx={{ mb: 1.5 }} />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', color: muiTheme.palette.text.secondary }}>
                  <Tooltip title="Maximum monetary loss experienced from peak to trough in portfolio currency" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Peak DD: <strong>{formatCurrency(stats?.maxDrawdownAmount, activeCurrency)}</strong></Box>
                  </Tooltip>
                  <Tooltip title="Trading Rule Adherence: Percentage of closed trades executed without violating your trade plan or logging mistakes" arrow>
                    <Box component="span" sx={{ color: muiTheme.palette.profit.main, fontWeight: 600, cursor: 'help' }}>
                      Rules: {formatPercent(stats?.ruleAdherencePercent)}
                    </Box>
                  </Tooltip>
                </Box>
              </CardContent>
            </Card>
          </Tooltip>
        </Grid>
      </Grid>

      {/* Multi-Panel Performance Curves Row */}
      <Box sx={{ width: '100%' }}>
        <MultiPanelEquityCurve selectedAccountId={selectedAccountId} startDate={startDate} endDate={endDate} />
      </Box>

      {/* Daily Net P&L Row */}
      <Grid container spacing={3}>
        <Grid size={{ xs: 12 }}>
          <Card sx={{ p: 2.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
                  Daily Net P&L Sessions
                </Typography>
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                  Green winning / Red losing trading sessions • Click any day bar to drilldown
                </Typography>
              </Box>
            </Box>

            <Box sx={{ height: 240, width: '100%' }}>
              {stats?.dailyPnL && stats.dailyPnL.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.dailyPnL}
                    onClick={(data) => {
                      if (data?.activePayload?.[0]?.payload?.date) {
                        const rawDate = data.activePayload[0].payload.date;
                        const dateStr = typeof rawDate === 'string' && rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
                        openDrill({
                          kind: 'FILTER',
                          filter: { date: dateStr },
                          label: `Session on ${formatDate(dateStr)}`,
                        });
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                    <XAxis
                      dataKey="date"
                      stroke={chartAxisColor}
                      fontSize={10}
                      tickLine={false}
                      tickFormatter={(d: string) => formatDate(d)}
                    />
                    <YAxis stroke={chartAxisColor} fontSize={10} tickLine={false} />
                    <RechartsTooltip
                      contentStyle={chartTooltipStyle}
                      itemStyle={{ color: muiTheme.palette.text.primary }}
                      labelStyle={{ color: muiTheme.palette.text.secondary, fontWeight: 600 }}
                      formatter={(val: any) => [formatCurrency(val, activeCurrency), 'Net P&L']}
                      labelFormatter={(label) => `${formatDate(label)} • Click to inspect session trades`}
                    />
                    <Bar dataKey="netPnL" radius={[4, 4, 0, 0]} cursor="pointer">
                      {stats.dailyPnL.map((entry: any, index: number) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={entry.netPnL >= 0 ? '#10B981' : '#F43F5E'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <Box sx={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center' }}>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                    No session records found.
                  </Typography>
                </Box>
              )}
            </Box>
          </Card>
        </Grid>
      </Grid>

      {/* Breakdown Grids */}
      <Grid container spacing={3}>
        {/* By Instrument */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem', mb: 2 }}>
              Performance by Instrument
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {stats?.performanceByInstrument && stats.performanceByInstrument.length > 0 ? (
                stats.performanceByInstrument.map((inst: any) => (
                  <Box
                    key={inst.symbol}
                    onClick={() =>
                      openDrill({
                        kind: 'FILTER',
                        filter: { symbol: inst.symbol, startDate, endDate },
                        label: `${inst.symbol} Executions`,
                      })
                    }
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      py: 1,
                      px: 1.5,
                      borderRadius: 1.5,
                      border: `1px solid ${muiTheme.palette.divider}`,
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(15, 23, 42, 0.02)',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      '&:hover': {
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                        transform: 'translateX(2px)',
                      },
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace` }}>
                        {inst.symbol}
                      </Typography>
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                        ({inst.tradesCount} trades • {inst.winRate}% win)
                      </Typography>
                    </Box>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 700,
                        fontFamily: `'JetBrains Mono', monospace`,
                        color: inst.netPnL >= 0 ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                      }}
                    >
                      {formatCurrency(inst.netPnL, activeCurrency)}
                    </Typography>
                  </Box>
                ))
              ) : (
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                  No instrument data recorded yet.
                </Typography>
              )}
            </Box>
          </Card>
        </Grid>

        {/* By Strategy */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card sx={{ p: 2.5, height: '100%' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem', mb: 2 }}>
              Performance by Strategy
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {stats?.performanceByStrategy && stats.performanceByStrategy.length > 0 ? (
                stats.performanceByStrategy.map((strat: any) => (
                  <Box
                    key={strat.strategyId}
                    onClick={() =>
                      openDrill({
                        kind: 'FILTER',
                        filter: { strategyId: strat.strategyId, startDate, endDate },
                        label: `${strat.strategyName} Playbook Trades`,
                      })
                    }
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      py: 1,
                      px: 1.5,
                      borderRadius: 1.5,
                      border: `1px solid ${muiTheme.palette.divider}`,
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(15, 23, 42, 0.02)',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      '&:hover': {
                        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                        transform: 'translateX(2px)',
                      },
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {strat.strategyName}
                      </Typography>
                      <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                        ({strat.tradesCount} trades • {strat.winRate}% win)
                      </Typography>
                    </Box>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 700,
                        fontFamily: `'JetBrains Mono', monospace`,
                        color: strat.netPnL >= 0 ? muiTheme.palette.profit.main : muiTheme.palette.loss.main,
                      }}
                    >
                      {formatCurrency(strat.netPnL, activeCurrency)}
                    </Typography>
                  </Box>
                ))
              ) : (
                <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                  No strategies linked to trades yet.
                </Typography>
              )}
            </Box>
          </Card>
        </Grid>
      </Grid>

      {/* Daily Review Queue Widget */}
      <Card
        sx={{
          p: 2.5,
          borderRadius: 2,
          border: isDark
            ? '1px solid rgba(59, 130, 246, 0.25)'
            : '1px solid rgba(37, 99, 235, 0.2)',
          background: isDark
            ? 'linear-gradient(180deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.8) 100%)'
            : 'linear-gradient(180deg, #F8FAFC 0%, #F1F5F9 100%)',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            mb: 2,
            flexWrap: 'wrap',
            gap: 1.5,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box
              sx={{
                width: 36,
                height: 36,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : 'rgba(37, 99, 235, 0.1)',
                color: '#3B82F6',
              }}
            >
              <RateReviewIcon fontSize="small" />
            </Box>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="h6" sx={{ fontWeight: 800, fontSize: '1rem', letterSpacing: '-0.01em' }}>
                  Daily Review Queue
                </Typography>
                <HelpHint hintKey="dashboard.reviewQueue" />
                <Chip
                  label={`${reviewQueueData?.summary?.totalUnreviewedTrades || 0} Trades`}
                  size="small"
                  color={reviewQueueData?.summary?.totalUnreviewedTrades ? 'primary' : 'default'}
                  sx={{ height: 20, fontSize: '0.6875rem', fontWeight: 700 }}
                />
                {(reviewQueueData?.summary?.unreviewedDaysCount || 0) > 0 && (
                  <Chip
                    label={`${reviewQueueData?.summary?.unreviewedDaysCount} Unreviewed Days`}
                    size="small"
                    color="warning"
                    sx={{ height: 20, fontSize: '0.6875rem', fontWeight: 700 }}
                  />
                )}
              </Box>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                Trades missing exit, reflection, screenshots, or unreviewed trading days
              </Typography>
            </Box>
          </Box>

          <Button
            variant="contained"
            color="primary"
            size="small"
            startIcon={<AutoAwesomeIcon />}
            endIcon={<ArrowForwardIcon />}
            component={RouterLink}
            to={reviewQueueData?.unreviewedDays?.[0] ? '/journal' : '/trades'}
            sx={{
              fontWeight: 700,
              px: 2.5,
              py: 0.75,
              borderRadius: 2,
              textTransform: 'none',
              boxShadow: isDark
                ? '0 4px 14px 0 rgba(16, 185, 129, 0.35)'
                : '0 4px 14px 0 rgba(5, 150, 105, 0.25)',
            }}
          >
            Start Daily Review
          </Button>
        </Box>

        {/* Breakdown Summary Chips */}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <Chip
            size="small"
            variant="outlined"
            label={`${reviewQueueData?.summary?.missingPsychologyCount || 0} Missing Reflection`}
            color="info"
            sx={{ fontWeight: 600, fontSize: '0.75rem' }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={`${reviewQueueData?.summary?.missingScreenshotsCount || 0} Missing Screenshots`}
            color="secondary"
            sx={{ fontWeight: 600, fontSize: '0.75rem' }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={`${reviewQueueData?.summary?.missingExitCount || 0} Unclosed Trades`}
            color="warning"
            sx={{ fontWeight: 600, fontSize: '0.75rem' }}
          />
        </Box>

        {/* Table of pending review trades */}
        {reviewQueueData?.queue && reviewQueueData.queue.length > 0 ? (
          <TableContainer component={Paper} sx={{ borderRadius: 2, border: `1px solid ${muiTheme.palette.divider}` }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Date</TableCell>
                  <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Symbol</TableCell>
                  <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Status</TableCell>
                  <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Missing Items</TableCell>
                  <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Mistake Suggestions</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Net P&L</TableCell>
                  <TableCell align="center" sx={{ fontWeight: 600, fontSize: '0.75rem' }}>Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {reviewQueueData.queue.slice(0, 5).map((t: any) => (
                  <TableRow
                    key={t.id}
                    hover
                    onClick={() => openDrill({ kind: 'TRADE', tradeId: t.id, label: `${t.symbol} Review` })}
                    sx={{
                      cursor: 'pointer',
                      '&:last-child td, &:last-child th': { border: 0 },
                    }}
                  >
                    <TableCell sx={{ fontFamily: `'JetBrains Mono', monospace`, fontSize: '0.75rem' }}>
                      {t.tradeDate}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, fontFamily: `'JetBrains Mono', monospace` }}>
                      <RouterLink to={`/trades/${t.id}`} style={{ color: muiTheme.palette.text.primary, textDecoration: 'none' }}>
                        {t.symbol}
                      </RouterLink>
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={t.status}
                        size="small"
                        sx={{ height: 20, fontSize: '0.625rem', fontWeight: 600 }}
                      />
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {t.missing?.map((m: string) => (
                          <Chip
                            key={m}
                            label={
                              m === 'MISSING_EXIT'
                                ? 'Exit Missing'
                                : m === 'MISSING_PSYCHOLOGY'
                                ? 'No Reflection'
                                : m === 'SL_AMBIGUOUS'
                                ? 'SL Ambiguous'
                                : 'No Screenshot'
                            }
                            size="small"
                            variant="outlined"
                            color={m === 'MISSING_EXIT' || m === 'SL_AMBIGUOUS' ? 'warning' : 'default'}
                            sx={{ height: 18, fontSize: '0.625rem' }}
                          />
                        ))}
                      </Box>
                    </TableCell>
                    <TableCell>
                      {t.suggestedMistakes && t.suggestedMistakes.length > 0 ? (
                        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                          {t.suggestedMistakes.map((s: any, idx: number) => (
                            <Tooltip key={idx} title={s.message} arrow>
                              <Chip
                                label={`${s.rule.replace('_', ' ')}?`}
                                size="small"
                                color={s.severity === 'CRITICAL' ? 'error' : 'warning'}
                                sx={{ height: 18, fontSize: '0.625rem', fontWeight: 700, cursor: 'help' }}
                              />
                            </Tooltip>
                          ))}
                        </Box>
                      ) : (
                        <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                          None detected
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: `'JetBrains Mono', monospace`,
                        fontWeight: 700,
                        color:
                          (t.netPnL || 0) > 0
                            ? muiTheme.palette.profit.main
                            : (t.netPnL || 0) < 0
                            ? muiTheme.palette.loss.main
                            : muiTheme.palette.text.secondary,
                      }}
                    >
                      {formatCurrency(t.netPnL, t.currency || activeCurrency)}
                    </TableCell>
                    <TableCell align="center">
                      <Button
                        component={RouterLink}
                        to={`/trades/${t.id}`}
                        size="small"
                        variant="outlined"
                        sx={{ fontSize: '0.6875rem', py: 0.2, px: 1, minWidth: 'unset' }}
                      >
                        Review
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Box sx={{ p: 2, textAlign: 'center', color: muiTheme.palette.text.secondary }}>
            <CheckCircleIcon color="primary" sx={{ fontSize: 28, mb: 0.5 }} />
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              All caught up! All trades in the last 30 days have been thoroughly reviewed with reflections and screenshots.
            </Typography>
          </Box>
        )}
      </Card>

      {/* Recent Trades Table */}
      <Card sx={{ p: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.95rem' }}>
              Recent Executions
            </Typography>
            <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
              Latest trades recorded in your journal
            </Typography>
          </Box>
          <Button
            component={RouterLink}
            to="/trades"
            endIcon={<ArrowForwardIcon fontSize="small" />}
            size="small"
            sx={{ fontWeight: 600, fontSize: '0.75rem' }}
          >
            View All Trades
          </Button>
        </Box>

        <TableContainer component={Paper} sx={{ borderRadius: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>
                  <Tooltip title="Date on which the trade was executed" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Date</Box>
                  </Tooltip>
                </TableCell>
                <TableCell>
                  <Tooltip title="Traded instrument or contract ticker" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Symbol</Box>
                  </Tooltip>
                </TableCell>
                <TableCell>
                  <Tooltip title="Trade direction: LONG (buy) or SHORT (sell)" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Direction</Box>
                  </Tooltip>
                </TableCell>
                <TableCell>
                  <Tooltip title="Playbook strategy or setup model applied to this trade" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Setup</Box>
                  </Tooltip>
                </TableCell>
                <TableCell align="right">
                  <Tooltip title="Net Realized P&L after deducting broker commissions and fees" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Net P&L</Box>
                  </Tooltip>
                </TableCell>
                <TableCell align="right">
                  <Tooltip title="Realized Return-to-Risk multiple based on initial stop loss" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>R-Multiple</Box>
                  </Tooltip>
                </TableCell>
                <TableCell align="center">
                  <Tooltip title="Trade execution lifecycle status: OPEN or CLOSED" arrow>
                    <Box component="span" sx={{ cursor: 'help' }}>Status</Box>
                  </Tooltip>
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {recentTrades.map((t: any) => {
                const isWin = (t.calculated?.netPnL || 0) > 0;
                const isLoss = (t.calculated?.netPnL || 0) < 0;

                return (
                  <TableRow
                    key={t.id}
                    hover
                    onClick={() => openDrill({ kind: 'TRADE', tradeId: t.id, label: `${t.symbol} Executed Trade` })}
                    sx={{
                      cursor: 'pointer',
                      '&:last-child td, &:last-child th': { border: 0 },
                    }}
                  >
                    <TableCell sx={{ fontFamily: `'JetBrains Mono', monospace`, color: muiTheme.palette.text.secondary }}>
                      {t.tradeDate}
                    </TableCell>
                    <TableCell sx={{ minWidth: 140 }}>
                      <TradeInstrumentBadge
                        trade={t}
                        size="small"
                        showSubtitle={false}
                      />
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={t.direction}
                        size="small"
                        sx={{
                          height: 22,
                          fontSize: '0.6875rem',
                          fontWeight: 700,
                          backgroundColor:
                            t.direction === 'LONG'
                              ? muiTheme.palette.profit.bg
                              : muiTheme.palette.loss.bg,
                          color:
                            t.direction === 'LONG'
                              ? muiTheme.palette.profit.main
                              : muiTheme.palette.loss.main,
                          border: `1px solid ${
                            t.direction === 'LONG'
                              ? isDark ? 'rgba(16, 185, 129, 0.3)' : 'rgba(5, 150, 105, 0.25)'
                              : isDark ? 'rgba(244, 63, 94, 0.3)' : 'rgba(220, 38, 38, 0.25)'
                          }`,
                        }}
                      />
                    </TableCell>
                    <TableCell sx={{ color: muiTheme.palette.text.secondary }}>
                      {t.strategyName || 'Discretionary'}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: `'JetBrains Mono', monospace`,
                        fontWeight: 700,
                        color: isWin
                          ? muiTheme.palette.profit.main
                          : isLoss
                          ? muiTheme.palette.loss.main
                          : muiTheme.palette.text.secondary,
                      }}
                    >
                      {formatCurrency(t.calculated?.netPnL, t.currency || activeCurrency)}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: `'JetBrains Mono', monospace`,
                        fontWeight: 600,
                        color: muiTheme.palette.text.secondary,
                      }}
                    >
                      {formatR(t.calculated?.realizedRMultiple)}
                    </TableCell>
                    <TableCell align="center">
                      <Chip
                        label={t.status}
                        size="small"
                        sx={{
                          height: 20,
                          fontSize: '0.625rem',
                          fontWeight: 600,
                          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                          color: muiTheme.palette.text.secondary,
                        }}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
              {recentTrades.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} align="center" sx={{ py: 3, color: muiTheme.palette.text.secondary }}>
                    No executions recorded yet. Click "Log New Trade" to log your first setup.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
    </Box>
  );
}
