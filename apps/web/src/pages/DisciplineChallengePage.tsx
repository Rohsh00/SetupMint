import React, { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import LinearProgress from '@mui/material/LinearProgress';
import Divider from '@mui/material/Divider';
import Drawer from '@mui/material/Drawer';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Alert from '@mui/material/Alert';
import Collapse from '@mui/material/Collapse';
import CircularProgress from '@mui/material/CircularProgress';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import { alpha, useTheme } from '@mui/material/styles';

import TrackChangesRoundedIcon from '@mui/icons-material/TrackChangesRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CancelRoundedIcon from '@mui/icons-material/CancelRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import LocalFireDepartmentRoundedIcon from '@mui/icons-material/LocalFireDepartmentRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';

import {
  EMOTIONS,
  IDisciplineChallenge,
  IDisciplineCustomRule,
  IDisciplinePrepItem,
  IDisciplineTradeSlot,
} from '@tradevault/shared';
import { api } from '../lib/api.js';
import { useAccountScope } from '../context/AccountScopeContext.js';
import { toast } from '../context/ToastContext.js';
import {
  ChallengeBuilderDialog,
  ChallengeBuilderSubmitPayload,
} from '../components/challenge/ChallengeBuilderDialog.js';
import { ChallengeRuleEditor } from '../components/challenge/ChallengeRuleEditor.js';
import { ChallengeTradeAttachDialog } from '../components/challenge/ChallengeTradeAttachDialog.js';
import { ChallengeAnalyticsCharts } from '../components/challenge/ChallengeAnalyticsCharts.js';
import { ChallengeBreakdownsPanel } from '../components/challenge/ChallengeBreakdownsPanel.js';

function formatCurrencyValue(amount: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    const sign = amount < 0 ? '-' : '';
    return `${sign}${code} ${Math.abs(amount).toFixed(2)}`;
  }
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getProcessVisual(status: IDisciplineTradeSlot['processStatus']) {
  switch (status) {
    case 'CLEAN':
      return { label: 'Clean Process', short: 'CLEAN', color: '#10B981', chipColor: 'success' as const };
    case 'PENDING_REVIEW':
      return { label: 'Pending Item', short: 'PENDING', color: '#38BDF8', chipColor: 'info' as const };
    case 'PARTIAL':
      return { label: '1 Rule Leak', short: '1 LEAK', color: '#F59E0B', chipColor: 'warning' as const };
    case 'BROKEN':
      return { label: 'Broken Rules', short: 'BROKEN', color: '#EF4444', chipColor: 'error' as const };
  }
}

export function DisciplineChallengePage() {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const queryClient = useQueryClient();
  const { selectedAccountId, accounts } = useAccountScope();

  const scopedAccountId =
    selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined;

  const [activeTab, setActiveTab] = useState<'GRID' | 'ANALYTICS' | 'ACCOUNTS' | 'RULES'>('GRID');
  const [selectedChallengeId, setSelectedChallengeId] = useState<string | null>(null);
  const [filterAccountId, setFilterAccountId] = useState<string | null>(null);
  const [selectedSlotTradeId, setSelectedSlotTradeId] = useState<string | null>(null);
  const [syncGuardsOnStart, setSyncGuardsOnStart] = useState(true);
  const [showPrepInActive, setShowPrepInActive] = useState(false);

  // Dialogs
  const [builderMode, setBuilderMode] = useState<'CREATE' | 'EDIT_SCOPE' | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completionNotes, setCompletionNotes] = useState('');
  const [nextCycleFocusRule, setNextCycleFocusRule] = useState('');

  // Quick review state in slot drawer
  const [quickEmotionBefore, setQuickEmotionBefore] = useState('');
  const [quickEmotionAfter, setQuickEmotionAfter] = useState('');
  const [quickLesson, setQuickLesson] = useState('');

  const listQuery = useQuery({
    queryKey: ['discipline-challenges', 'list', scopedAccountId || 'ALL'],
    queryFn: () => api.disciplineChallenges.list({ accountId: scopedAccountId }),
  });

  const cycleAnalyticsQuery = useQuery({
    queryKey: ['discipline-challenges', 'cycle-analytics'],
    queryFn: () => api.disciplineChallenges.cycleAnalytics(),
  });

  const activeQuery = useQuery({
    queryKey: [
      'discipline-challenges',
      selectedChallengeId ? 'byId' : 'active',
      selectedChallengeId || scopedAccountId || 'ALL',
      filterAccountId || 'ALL_SLICE',
    ],
    queryFn: () =>
      selectedChallengeId
        ? api.disciplineChallenges.get(selectedChallengeId, filterAccountId || undefined)
        : api.disciplineChallenges.active({
            accountId: scopedAccountId,
            filterAccountId: filterAccountId || undefined,
          }),
  });

  const challenge: IDisciplineChallenge | null = activeQuery.data ?? null;
  const challengeList = listQuery.data ?? [];
  const cycleHistory = cycleAnalyticsQuery.data ?? [];

  const selectedSlot = useMemo(() => {
    if (!challenge || !selectedSlotTradeId) return null;
    return challenge.slots.find((s) => s.tradeId === selectedSlotTradeId) || null;
  }, [challenge, selectedSlotTradeId]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['discipline-challenges'] });
    queryClient.invalidateQueries({ queryKey: ['trades'] });
    queryClient.invalidateQueries({ queryKey: ['review-queue'] });
  };

  const createMutation = useMutation({
    mutationFn: (payload: ChallengeBuilderSubmitPayload) =>
      api.disciplineChallenges.create({
        title: payload.title,
        templateKey: payload.templateKey,
        targetTrades: payload.targetTrades,
        accountMode: payload.accountMode,
        accountIds: payload.accountIds,
        excludeDemoAccounts: payload.excludeDemoAccounts,
        filters: payload.filters,
        startedAt: payload.startedAt,
        startImmediately: payload.startImmediately,
      }),
    onSuccess: (created) => {
      setBuilderMode(null);
      setSelectedChallengeId(created.id);
      setFilterAccountId(null);
      invalidateAll();
      toast.success(`Created ${created.title} (Cycle #${created.cycleNumber})`);
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to create challenge'),
  });

  const updateScopeMutation = useMutation({
    mutationFn: (payload: ChallengeBuilderSubmitPayload) =>
      api.disciplineChallenges.updateScope(challenge!.id, {
        title: payload.title,
        targetTrades: payload.targetTrades,
        accountMode: payload.accountMode,
        accountIds: payload.accountIds,
        excludeDemoAccounts: payload.excludeDemoAccounts,
        filters: payload.filters,
        startedAt: payload.startedAt,
      }),
    onSuccess: () => {
      setBuilderMode(null);
      setFilterAccountId(null);
      invalidateAll();
      toast.success('Challenge scope and accounts updated.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to update scope'),
  });

  const updateRulesMutation = useMutation({
    mutationFn: (rules: IDisciplineCustomRule[]) =>
      api.disciplineChallenges.updateRules(challenge!.id, rules),
    onSuccess: () => {
      invalidateAll();
      toast.success('Custom challenge rules saved & trades re-graded.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save rules'),
  });

  const updatePrepListMutation = useMutation({
    mutationFn: (prepChecklist: IDisciplinePrepItem[]) =>
      api.disciplineChallenges.updatePrepList(challenge!.id, prepChecklist),
    onSuccess: () => {
      invalidateAll();
      toast.success('Custom preparation checklist saved.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save preparation checklist'),
  });

  const togglePrepMutation = useMutation({
    mutationFn: (payload: { id?: string; checked: boolean; all?: boolean }) =>
      api.disciplineChallenges.togglePrep(challenge!.id, payload),
    onSuccess: () => invalidateAll(),
    onError: (err: any) => toast.error(err?.message || 'Failed to update checklist'),
  });

  const startMutation = useMutation({
    mutationFn: () =>
      api.disciplineChallenges.start(challenge!.id, {
        syncChecklistGuards: syncGuardsOnStart,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success(
        syncGuardsOnStart
          ? 'Challenge started & custom rules synced to Pre-Trade Checklist!'
          : 'Discipline Challenge is now ACTIVE!'
      );
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to start challenge'),
  });

  const overrideMutation = useMutation({
    mutationFn: (payload: {
      tradeId: string;
      ruleKey: string;
      status: 'PASS' | 'FAIL' | null;
      note?: string;
    }) => api.disciplineChallenges.setOverride(challenge!.id, payload),
    onSuccess: () => {
      invalidateAll();
      toast.success('Self-audit rule updated.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save override'),
  });

  const excludeTradeMutation = useMutation({
    mutationFn: (tradeId: string) =>
      api.disciplineChallenges.updateLinkedTrades(challenge!.id, { excludeTradeIds: [tradeId] }),
    onSuccess: () => {
      setSelectedSlotTradeId(null);
      invalidateAll();
      toast.info('Trade excluded from this challenge.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to exclude trade'),
  });

  const markReviewedMutation = useMutation({
    mutationFn: (payload: {
      tradeId: string;
      isReviewed: boolean;
      emotionBefore?: string;
      emotionAfter?: string;
      lessonsLearned?: string;
    }) =>
      api.trades.markReviewed(payload.tradeId, {
        isReviewed: payload.isReviewed,
        emotionBefore: payload.emotionBefore || undefined,
        emotionAfter: payload.emotionAfter || undefined,
        lessonsLearned: payload.lessonsLearned || undefined,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Trade review & emotional state saved!');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to mark trade reviewed'),
  });

  const completeMutation = useMutation({
    mutationFn: () =>
      api.disciplineChallenges.complete(challenge!.id, {
        completionNotes,
        nextCycleFocusRule,
      }),
    onSuccess: () => {
      setCompleteOpen(false);
      invalidateAll();
      toast.success('Challenge finalized and saved to cycle history!');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to complete challenge'),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.disciplineChallenges.archive(id),
    onSuccess: () => {
      setSelectedChallengeId(null);
      setFilterAccountId(null);
      invalidateAll();
      toast.info('Challenge archived.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to archive challenge'),
  });

  const openSlotDrawer = (slot: IDisciplineTradeSlot) => {
    setSelectedSlotTradeId(slot.tradeId);
    setQuickEmotionBefore(slot.emotionBefore || '');
    setQuickEmotionAfter(slot.emotionAfter || '');
    setQuickLesson(slot.lessonsLearned || '');
  };

  const gridCount = useMemo(() => {
    if (!challenge) return 20;
    if (challenge.targetTrades !== null) return challenge.targetTrades;
    return Math.max(challenge.slots.length + 2, 10);
  }, [challenge]);

  const isLoading = activeQuery.isLoading;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pb: 4 }}>
      {/* HEADER CARD */}
      <Paper
        elevation={0}
        sx={{
          p: 2.5,
          borderRadius: 3,
          border: '1px solid',
          borderColor: 'divider',
          background: isDark
            ? 'linear-gradient(135deg, rgba(16,185,129,0.08) 0%, rgba(15,23,42,0.5) 60%)'
            : 'linear-gradient(135deg, rgba(16,185,129,0.07) 0%, rgba(255,255,255,0.9) 60%)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75 }}>
            <Box
              sx={{
                width: 44,
                height: 44,
                borderRadius: 2.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: alpha('#10B981', 0.14),
                color: '#10B981',
                border: '1px solid',
                borderColor: alpha('#10B981', 0.3),
              }}
            >
              <TrackChangesRoundedIcon />
            </Box>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="h5" sx={{ fontWeight: 800, letterSpacing: '-0.02em' }}>
                  {challenge ? challenge.title : 'Discipline Challenge Tracker'}
                </Typography>
                {challenge && (
                  <>
                    <Chip size="small" label={`Cycle #${challenge.cycleNumber}`} variant="outlined" sx={{ fontWeight: 700, fontFamily: 'monospace' }} />
                    <Chip
                      size="small"
                      label={challenge.status}
                      color={
                        challenge.status === 'ACTIVE'
                          ? 'success'
                          : challenge.status === 'PREPARING'
                          ? 'warning'
                          : 'primary'
                      }
                      sx={{ fontWeight: 700 }}
                    />
                    <Chip
                      size="small"
                      variant="outlined"
                      label={challenge.accountName || 'All Accounts'}
                      sx={{ fontSize: '0.72rem', fontWeight: 600 }}
                    />
                  </>
                )}
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                Fully customizable multi-account discipline tracker &amp; quantitative analytics — track Elefin, FYERS, The5ers, or any combination with your own rules.
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            {challengeList.length > 1 && (
              <FormControl size="small" sx={{ minWidth: 185 }}>
                <InputLabel>Cycle History</InputLabel>
                <Select
                  label="Cycle History"
                  value={challenge?.id || ''}
                  onChange={(e) => {
                    setSelectedChallengeId(e.target.value);
                    setFilterAccountId(null);
                  }}
                >
                  {challengeList.map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      #{item.cycleNumber} · {item.title} ({item.completedTradesCount}
                      {item.targetTrades ? `/${item.targetTrades}` : ''})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}

            {challenge && (
              <>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<TuneRoundedIcon />}
                  onClick={() => setBuilderMode('EDIT_SCOPE')}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Accounts &amp; Scope
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<PushPinRoundedIcon />}
                  onClick={() => setAttachOpen(true)}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Attach Trades
                </Button>
              </>
            )}

            {challenge && challenge.status === 'ACTIVE' && (
              <Button
                size="small"
                variant="outlined"
                color="primary"
                startIcon={<FlagRoundedIcon />}
                onClick={() => {
                  setCompletionNotes(challenge.completionNotes || '');
                  setNextCycleFocusRule(
                    challenge.nextCycleFocusRule ||
                      (challenge.metrics.weakestRule
                        ? `Fix weakest rule: ${challenge.metrics.weakestRule.label}`
                        : '')
                  );
                  setCompleteOpen(true);
                }}
                sx={{ textTransform: 'none', fontWeight: 700 }}
              >
                Finish Cycle
              </Button>
            )}

            <Button
              size="small"
              variant="contained"
              color="success"
              startIcon={<AddRoundedIcon />}
              onClick={() => setBuilderMode('CREATE')}
              sx={{ textTransform: 'none', fontWeight: 800 }}
            >
              New Challenge
            </Button>
          </Box>
        </Box>

        {/* SUB-ACCOUNT QUICK FILTER PILLS (When tracking multiple accounts) */}
        {challenge && challenge.accounts.length > 1 && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', mt: 2, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', mr: 0.5 }}>
              SLICE BY ACCOUNT:
            </Typography>
            <Chip
              size="small"
              clickable
              label={`All ${challenge.accounts.length} Accounts`}
              color={!filterAccountId ? 'success' : 'default'}
              variant={!filterAccountId ? 'filled' : 'outlined'}
              onClick={() => setFilterAccountId(null)}
              sx={{ fontWeight: 700 }}
            />
            {challenge.accounts.map((acc) => {
              const active = filterAccountId === acc.id;
              return (
                <Chip
                  key={acc.id}
                  size="small"
                  clickable
                  label={`${acc.name} (${acc.baseCurrency})`}
                  color={active ? 'success' : 'default'}
                  variant={active ? 'filled' : 'outlined'}
                  onClick={() => setFilterAccountId(active ? null : acc.id)}
                  sx={{ fontWeight: 700 }}
                />
              );
            })}
          </Box>
        )}
      </Paper>

      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress color="success" />
        </Box>
      ) : !challenge ? (
        <Paper
          elevation={0}
          sx={{
            p: 5,
            borderRadius: 3,
            border: '1px dashed',
            borderColor: 'divider',
            textAlign: 'center',
            maxWidth: 680,
            mx: 'auto',
            mt: 2,
          }}
        >
          <Box
            sx={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              bgcolor: alpha('#10B981', 0.12),
              color: '#10B981',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              mx: 'auto',
              mb: 2,
            }}
          >
            <TrackChangesRoundedIcon sx={{ fontSize: 34 }} />
          </Box>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>
            Build Your Custom Discipline Challenge
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3, lineHeight: 1.65 }}>
            Pick a single account (like Elefin or FYERS) or combine multiple accounts, choose any trade count or open-ended tracking, customize every rule, attach existing trades, and analyze full process vs. P&amp;L analytics.
          </Typography>
          <Button
            variant="contained"
            color="success"
            size="large"
            startIcon={<PlayArrowRoundedIcon />}
            onClick={() => setBuilderMode('CREATE')}
            sx={{ fontWeight: 800, textTransform: 'none', px: 3.5, py: 1.25, borderRadius: 2 }}
          >
            Create Custom Challenge
          </Button>
        </Paper>
      ) : (
        <>
          {/* NAVIGATION TABS */}
          <Paper elevation={0} sx={{ borderRadius: 2.5, border: '1px solid', borderColor: 'divider', px: 1 }}>
            <Tabs
              value={activeTab}
              onChange={(_, val) => setActiveTab(val)}
              variant="scrollable"
              scrollButtons="auto"
            >
              <Tab value="GRID" label={`Scorecard Grid (${challenge.metrics.completedTradesCount}${challenge.targetTrades ? `/${challenge.targetTrades}` : ''})`} sx={{ fontWeight: 800, textTransform: 'none' }} />
              <Tab value="ANALYTICS" label="Full Analytics" sx={{ fontWeight: 800, textTransform: 'none' }} />
              <Tab value="ACCOUNTS" label={`By Account (${challenge.analytics.byAccount.length})`} sx={{ fontWeight: 800, textTransform: 'none' }} />
              <Tab value="RULES" label={`Rules & Prep (${challenge.rules.filter((r) => r.active).length} rules)`} sx={{ fontWeight: 800, textTransform: 'none' }} />
            </Tabs>
          </Paper>

          {/* TAB 1: OVERVIEW & SCORECARD GRID */}
          {activeTab === 'GRID' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
              {/* Preparation Checklist Card */}
              {(challenge.prepChecklist.length > 0 || challenge.status === 'PREPARING') && (
                <Paper
                  elevation={0}
                  sx={{
                    p: 2.5,
                    borderRadius: 3,
                    border: '1px solid',
                    borderColor: challenge.status === 'PREPARING' ? alpha('#F59E0B', 0.45) : 'divider',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                        Preparation Checklist
                      </Typography>
                      <Chip
                        size="small"
                        label={`${challenge.prepCompletedCount}/${challenge.prepTotalCount}`}
                        color={
                          challenge.prepTotalCount > 0 &&
                          challenge.prepCompletedCount === challenge.prepTotalCount
                            ? 'success'
                            : 'warning'
                        }
                        sx={{ fontWeight: 800, fontFamily: 'monospace' }}
                      />
                      {challenge.startedAt && (
                        <Typography variant="caption" color="text.secondary">
                          Started {formatShortDate(challenge.startedAt)}
                        </Typography>
                      )}
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => setActiveTab('RULES')}
                        sx={{ textTransform: 'none', fontWeight: 700 }}
                      >
                        Customize Items
                      </Button>
                      {challenge.status === 'PREPARING' && challenge.prepTotalCount > 0 && (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() =>
                            togglePrepMutation.mutate({
                              all: true,
                              checked: challenge.prepCompletedCount < challenge.prepTotalCount,
                            })
                          }
                          sx={{ textTransform: 'none', fontWeight: 700 }}
                        >
                          {challenge.prepCompletedCount < challenge.prepTotalCount ? 'Check All' : 'Uncheck All'}
                        </Button>
                      )}
                      {challenge.status !== 'PREPARING' && (
                        <Button
                          size="small"
                          variant="text"
                          endIcon={showPrepInActive ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
                          onClick={() => setShowPrepInActive((v) => !v)}
                          sx={{ textTransform: 'none', fontWeight: 700 }}
                        >
                          {showPrepInActive ? 'Hide' : 'Show'}
                        </Button>
                      )}
                    </Box>
                  </Box>

                  {challenge.prepTotalCount > 0 && (
                    <LinearProgress
                      variant="determinate"
                      value={(challenge.prepCompletedCount / challenge.prepTotalCount) * 100}
                      color={challenge.prepCompletedCount === challenge.prepTotalCount ? 'success' : 'warning'}
                      sx={{ height: 6, borderRadius: 3, mt: 1.5 }}
                    />
                  )}

                  <Collapse in={challenge.status === 'PREPARING' || showPrepInActive}>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 2 }}>
                      {challenge.prepChecklist.map((item, idx) => (
                        <Box
                          key={item.id}
                          onClick={() => togglePrepMutation.mutate({ id: item.id, checked: !item.checked })}
                          sx={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 1.25,
                            p: 1.25,
                            borderRadius: 2,
                            cursor: 'pointer',
                            border: '1px solid',
                            borderColor: item.checked ? alpha('#10B981', 0.4) : 'divider',
                            bgcolor: item.checked ? alpha('#10B981', isDark ? 0.08 : 0.05) : 'transparent',
                          }}
                        >
                          <Checkbox size="small" color="success" checked={item.checked} sx={{ p: 0.25, mt: 0.1 }} />
                          <Box sx={{ flex: 1 }}>
                            <Typography
                              variant="body2"
                              sx={{
                                fontWeight: 700,
                                textDecoration: item.checked ? 'line-through' : 'none',
                                color: item.checked ? 'text.secondary' : 'text.primary',
                              }}
                            >
                              {idx + 1}. {item.label}
                            </Typography>
                            {item.description && (
                              <Typography variant="caption" color="text.secondary">
                                {item.description}
                              </Typography>
                            )}
                          </Box>
                        </Box>
                      ))}
                    </Box>

                    {challenge.status === 'PREPARING' && (
                      <Box
                        sx={{
                          mt: 2.5,
                          p: 2,
                          borderRadius: 2.5,
                          bgcolor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
                          border: '1px solid',
                          borderColor: 'divider',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 2,
                        }}
                      >
                        <FormControlLabel
                          control={
                            <Switch
                              color="success"
                              checked={syncGuardsOnStart}
                              onChange={(e) => setSyncGuardsOnStart(e.target.checked)}
                            />
                          }
                          label={
                            <Box>
                              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                                Sync custom rules &amp; thresholds to SetupMint Pre-Trade Checklist
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                Automatically applies your challenge&apos;s exact rules, cooldowns, and STRICT gate.
                              </Typography>
                            </Box>
                          }
                        />
                        <Button
                          variant="contained"
                          color="success"
                          size="large"
                          startIcon={<PlayArrowRoundedIcon />}
                          disabled={startMutation.isPending}
                          onClick={() => startMutation.mutate()}
                          sx={{ fontWeight: 800, textTransform: 'none', px: 3 }}
                        >
                          {startMutation.isPending ? 'Starting...' : 'Start Challenge'}
                        </Button>
                      </Box>
                    )}
                  </Collapse>
                </Paper>
              )}

              {/* KPI Strip */}
              <Grid container spacing={2}>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Paper elevation={0} sx={{ p: 2, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Progress
                    </Typography>
                    <Typography variant="h4" sx={{ fontWeight: 800, fontFamily: 'monospace', mt: 0.5 }}>
                      {challenge.metrics.completedTradesCount}
                      <Typography component="span" variant="h6" color="text.secondary">
                        {challenge.targetTrades !== null ? `/${challenge.targetTrades}` : ' trades'}
                      </Typography>
                    </Typography>
                    <LinearProgress variant="determinate" value={challenge.metrics.progressPercent} color="success" sx={{ height: 5, borderRadius: 3, mt: 1 }} />
                  </Paper>
                </Grid>

                <Grid size={{ xs: 6, md: 3 }}>
                  <Paper elevation={0} sx={{ p: 2, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Discipline Score
                    </Typography>
                    <Typography
                      variant="h4"
                      sx={{
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        mt: 0.5,
                        color:
                          challenge.metrics.overallDisciplineScore >= 85
                            ? '#10B981'
                            : challenge.metrics.overallDisciplineScore >= 65
                            ? '#F59E0B'
                            : challenge.metrics.completedTradesCount === 0
                            ? 'text.primary'
                            : '#EF4444',
                      }}
                    >
                      {challenge.metrics.completedTradesCount > 0
                        ? `${challenge.metrics.overallDisciplineScore}%`
                        : '—'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Clean rate: {challenge.metrics.cleanExecutionRate}% · {challenge.metrics.pendingReviewCount} pending
                    </Typography>
                  </Paper>
                </Grid>

                <Grid size={{ xs: 6, md: 3 }}>
                  <Paper elevation={0} sx={{ p: 2, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Clean Process Streak
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.5 }}>
                      <LocalFireDepartmentRoundedIcon sx={{ color: '#F59E0B', fontSize: 28 }} />
                      <Typography variant="h4" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                        {challenge.metrics.currentCleanStreak}
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      Best streak: {challenge.metrics.bestCleanStreak} in a row
                    </Typography>
                  </Paper>
                </Grid>

                <Grid size={{ xs: 6, md: 3 }}>
                  <Paper elevation={0} sx={{ p: 2, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Actual vs. Disciplined R
                    </Typography>
                    <Typography
                      variant="h4"
                      sx={{
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        mt: 0.5,
                        color: challenge.analytics.totalR >= 0 ? '#10B981' : '#EF4444',
                      }}
                    >
                      {challenge.analytics.totalR >= 0 ? '+' : ''}
                      {challenge.analytics.totalR}R
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Disciplined only: {challenge.analytics.disciplinedTotalR >= 0 ? '+' : ''}
                      {challenge.analytics.disciplinedTotalR}R
                    </Typography>
                  </Paper>
                </Grid>
              </Grid>

              {/* SCORECARD GRID */}
              <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                      Trade-by-Trade Process Scorecard Grid
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Click any trade box to inspect every custom rule, self-audit, exclude, or sign off review. Use &ldquo;Attach Trades&rdquo; to include already-taken trades across accounts.
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                    <Chip size="small" label="Clean" sx={{ bgcolor: alpha('#10B981', 0.15), color: '#10B981', fontWeight: 700 }} />
                    <Chip size="small" label="Pending" sx={{ bgcolor: alpha('#38BDF8', 0.15), color: '#38BDF8', fontWeight: 700 }} />
                    <Chip size="small" label="1 Leak" sx={{ bgcolor: alpha('#F59E0B', 0.15), color: '#F59E0B', fontWeight: 700 }} />
                    <Chip size="small" label="2+ Leaks" sx={{ bgcolor: alpha('#EF4444', 0.15), color: '#EF4444', fontWeight: 700 }} />
                  </Box>
                </Box>

                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: {
                      xs: 'repeat(2, 1fr)',
                      sm: 'repeat(4, 1fr)',
                      md: 'repeat(5, 1fr)',
                    },
                    gap: 1.5,
                  }}
                >
                  {Array.from({ length: gridCount }, (_, i) => {
                    const slot = challenge.slots[i];
                    if (!slot) {
                      return (
                        <Box
                          key={`empty-${i + 1}`}
                          sx={{
                            p: 1.5,
                            minHeight: 120,
                            borderRadius: 2.5,
                            border: '1px dashed',
                            borderColor: 'divider',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            opacity: 0.5,
                          }}
                        >
                          <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace', color: 'text.secondary' }}>
                            #{i + 1}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Awaiting trade
                          </Typography>
                        </Box>
                      );
                    }

                    const visual = getProcessVisual(slot.processStatus);
                    const outcomeColor =
                      slot.outcome === 'WIN' ? '#10B981' : slot.outcome === 'LOSS' ? '#EF4444' : '#94A3B8';

                    return (
                      <Box
                        key={slot.tradeId}
                        onClick={() => openSlotDrawer(slot)}
                        sx={{
                          p: 1.5,
                          minHeight: 120,
                          borderRadius: 2.5,
                          cursor: 'pointer',
                          border: '1.5px solid',
                          borderColor: alpha(visual.color, 0.55),
                          bgcolor: alpha(visual.color, isDark ? 0.08 : 0.05),
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          transition: 'transform 0.12s ease, box-shadow 0.12s ease',
                          '&:hover': {
                            transform: 'translateY(-2px)',
                            boxShadow: `0 6px 18px ${alpha(visual.color, 0.2)}`,
                            borderColor: visual.color,
                          },
                        }}
                      >
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                            #{slot.slotNumber}
                          </Typography>
                          <Chip
                            size="small"
                            label={visual.short}
                            sx={{
                              height: 19,
                              fontSize: '0.62rem',
                              fontWeight: 800,
                              bgcolor: alpha(visual.color, 0.18),
                              color: visual.color,
                            }}
                          />
                        </Box>

                        <Box sx={{ my: 0.5 }}>
                          <Typography variant="body2" sx={{ fontWeight: 800, lineHeight: 1.2 }} noWrap>
                            {slot.symbol}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem', display: 'block' }} noWrap>
                            {slot.accountName} · {slot.direction} · {formatShortDate(slot.entryTime)}
                          </Typography>
                        </Box>

                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace', color: outcomeColor }}>
                            {slot.status === 'OPEN'
                              ? 'OPEN'
                              : formatCurrencyValue(slot.netPnL, slot.currency)}
                          </Typography>
                          <Typography variant="caption" sx={{ fontWeight: 700, fontFamily: 'monospace', color: visual.color }}>
                            {slot.passedRulesCount}/{slot.totalRulesCount}
                          </Typography>
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              </Paper>

              {challenge.status === 'COMPLETED' && (
                <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: alpha('#10B981', 0.4) }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1 }}>
                    Cycle #{challenge.cycleNumber} Closing Reflection
                  </Typography>
                  {challenge.nextCycleFocusRule && (
                    <Alert severity="info" sx={{ mb: 1.5, borderRadius: 2 }}>
                      <strong>Next Focus Rule:</strong> {challenge.nextCycleFocusRule}
                    </Alert>
                  )}
                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
                    {challenge.completionNotes || 'No closing notes saved.'}
                  </Typography>
                </Paper>
              )}
            </Box>
          )}

          {/* TAB 2: FULL QUANTITATIVE ANALYTICS SUITE */}
          {activeTab === 'ANALYTICS' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
              <ChallengeAnalyticsCharts challenge={challenge} cycleHistory={cycleHistory} />
              <ChallengeBreakdownsPanel
                challenge={challenge}
                onSelectAccountFilter={(accId) => setFilterAccountId(accId)}
              />
            </Box>
          )}

          {/* TAB 3: PER-ACCOUNT COMPARISON */}
          {activeTab === 'ACCOUNTS' && (
            <ChallengeBreakdownsPanel
              challenge={challenge}
              showAccountsOnly
              onSelectAccountFilter={(accId) => {
                setFilterAccountId(accId);
                if (accId) setActiveTab('ANALYTICS');
              }}
            />
          )}

          {/* TAB 4: DYNAMIC RULES & PREP EDITOR */}
          {activeTab === 'RULES' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <ChallengeRuleEditor
                challenge={challenge}
                savingRules={updateRulesMutation.isPending}
                savingPrep={updatePrepListMutation.isPending}
                onSaveRules={(rules) => updateRulesMutation.mutate(rules)}
                onSavePrepList={(prepChecklist) => updatePrepListMutation.mutate(prepChecklist)}
              />
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  size="small"
                  color="error"
                  startIcon={<DeleteOutlineRoundedIcon />}
                  onClick={() => archiveMutation.mutate(challenge.id)}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Archive This Challenge Cycle
                </Button>
              </Box>
            </Box>
          )}
        </>
      )}

      {/* TRADE SCORECARD & QUICK REVIEW DRAWER */}
      <Drawer
        anchor="right"
        open={Boolean(selectedSlot)}
        onClose={() => setSelectedSlotTradeId(null)}
        slotProps={{ paper: { sx: { width: { xs: '100%', sm: 470 }, p: 2.5 } } }}
      >
        {selectedSlot && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                  <Chip size="small" label={`#${selectedSlot.slotNumber}`} sx={{ fontWeight: 800, fontFamily: 'monospace' }} />
                  <Typography variant="h6" sx={{ fontWeight: 800 }}>{selectedSlot.symbol}</Typography>
                  <Chip size="small" label={selectedSlot.accountName} variant="outlined" sx={{ fontWeight: 700 }} />
                  <Chip
                    size="small"
                    label={selectedSlot.direction}
                    color={selectedSlot.direction === 'LONG' ? 'success' : 'error'}
                    variant="outlined"
                    sx={{ fontWeight: 700 }}
                  />
                </Box>
                <Typography variant="caption" color="text.secondary">
                  {formatShortDate(selectedSlot.entryTime)} · Net P&amp;L:{' '}
                  <strong>{formatCurrencyValue(selectedSlot.netPnL, selectedSlot.currency)}</strong>
                  {selectedSlot.realizedRMultiple !== undefined
                    ? ` (${selectedSlot.realizedRMultiple >= 0 ? '+' : ''}${selectedSlot.realizedRMultiple}R)`
                    : ''}
                </Typography>
              </Box>
              <IconButton size="small" onClick={() => setSelectedSlotTradeId(null)}>
                <CloseRoundedIcon />
              </IconButton>
            </Box>

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Chip
                label={`${getProcessVisual(selectedSlot.processStatus).label} (${selectedSlot.passedRulesCount}/${selectedSlot.totalRulesCount})`}
                color={getProcessVisual(selectedSlot.processStatus).chipColor}
                sx={{ fontWeight: 800 }}
              />
              <Box sx={{ display: 'flex', gap: 0.5 }}>
                <Button
                  size="small"
                  color="error"
                  startIcon={<BlockRoundedIcon fontSize="small" />}
                  onClick={() => excludeTradeMutation.mutate(selectedSlot.tradeId)}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Exclude
                </Button>
                <Button
                  component={RouterLink}
                  to={`/trades/${selectedSlot.tradeId}`}
                  size="small"
                  endIcon={<OpenInNewRoundedIcon />}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Detail
                </Button>
              </Box>
            </Box>

            <Divider />

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                Custom Rule Audit ({selectedSlot.ruleResults.length} rules)
              </Typography>
              {selectedSlot.ruleResults.map((rule) => {
                const statusIcon =
                  rule.status === 'PASS' ? (
                    <CheckCircleRoundedIcon sx={{ color: '#10B981', fontSize: 19 }} />
                  ) : rule.status === 'FAIL' ? (
                    <CancelRoundedIcon sx={{ color: '#EF4444', fontSize: 19 }} />
                  ) : (
                    <ScheduleRoundedIcon sx={{ color: '#38BDF8', fontSize: 19 }} />
                  );

                return (
                  <Box
                    key={rule.key}
                    sx={{
                      p: 1.25,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor:
                        rule.status === 'PASS'
                          ? alpha('#10B981', 0.35)
                          : rule.status === 'FAIL'
                          ? alpha('#EF4444', 0.4)
                          : alpha('#38BDF8', 0.35),
                      bgcolor: rule.status === 'FAIL' ? alpha('#EF4444', isDark ? 0.08 : 0.04) : 'transparent',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                      <Box sx={{ mt: 0.2 }}>{statusIcon}</Box>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {rule.label}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          {rule.reason}
                        </Typography>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 0.25 }}>
                        <Tooltip title="Mark PASS">
                          <IconButton
                            size="small"
                            color={rule.overridden && rule.status === 'PASS' ? 'success' : 'default'}
                            onClick={() =>
                              overrideMutation.mutate({
                                tradeId: selectedSlot.tradeId,
                                ruleKey: rule.key,
                                status: 'PASS',
                              })
                            }
                          >
                            <CheckCircleRoundedIcon fontSize="inherit" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Mark FAIL">
                          <IconButton
                            size="small"
                            color={rule.overridden && rule.status === 'FAIL' ? 'error' : 'default'}
                            onClick={() =>
                              overrideMutation.mutate({
                                tradeId: selectedSlot.tradeId,
                                ruleKey: rule.key,
                                status: 'FAIL',
                              })
                            }
                          >
                            <CancelRoundedIcon fontSize="inherit" />
                          </IconButton>
                        </Tooltip>
                        {rule.overridden && (
                          <Tooltip title="Reset to Auto">
                            <IconButton
                              size="small"
                              onClick={() =>
                                overrideMutation.mutate({
                                  tradeId: selectedSlot.tradeId,
                                  ruleKey: rule.key,
                                  status: null,
                                })
                              }
                            >
                              <RestartAltRoundedIcon fontSize="inherit" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>
                    </Box>
                  </Box>
                );
              })}
            </Box>

            <Divider />

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                Quick Emotional State &amp; Trade Review Sign-Off
              </Typography>
              <Grid container spacing={1.25}>
                <Grid size={{ xs: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Emotion Before</InputLabel>
                    <Select
                      label="Emotion Before"
                      value={quickEmotionBefore}
                      onChange={(e) => setQuickEmotionBefore(e.target.value)}
                    >
                      <MenuItem value="">Not set</MenuItem>
                      {EMOTIONS.map((em) => (
                        <MenuItem key={em.value} value={em.value}>
                          {em.label}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Emotion After</InputLabel>
                    <Select
                      label="Emotion After"
                      value={quickEmotionAfter}
                      onChange={(e) => setQuickEmotionAfter(e.target.value)}
                    >
                      <MenuItem value="">Not set</MenuItem>
                      {EMOTIONS.map((em) => (
                        <MenuItem key={em.value} value={em.value}>
                          {em.label}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>

              <TextField
                fullWidth
                multiline
                minRows={2}
                size="small"
                label="Post-Trade Lesson / Review Note"
                value={quickLesson}
                onChange={(e) => setQuickLesson(e.target.value)}
              />

              <Button
                variant="contained"
                color="success"
                startIcon={<VerifiedRoundedIcon />}
                disabled={markReviewedMutation.isPending}
                onClick={() =>
                  markReviewedMutation.mutate({
                    tradeId: selectedSlot.tradeId,
                    isReviewed: true,
                    emotionBefore: quickEmotionBefore,
                    emotionAfter: quickEmotionAfter,
                    lessonsLearned: quickLesson,
                  })
                }
                sx={{ fontWeight: 800, textTransform: 'none' }}
              >
                {selectedSlot.isReviewed
                  ? 'Update Review & Emotion ✓'
                  : 'Save Emotion & Mark Trade Reviewed'}
              </Button>
            </Box>
          </Box>
        )}
      </Drawer>

      {/* CREATE OR EDIT SCOPE / ACCOUNTS DIALOG */}
      <ChallengeBuilderDialog
        open={builderMode !== null}
        mode={builderMode || 'CREATE'}
        existing={challenge}
        accounts={accounts}
        defaultAccountId={scopedAccountId}
        saving={createMutation.isPending || updateScopeMutation.isPending}
        onClose={() => setBuilderMode(null)}
        onSubmit={(payload) => {
          if (builderMode === 'EDIT_SCOPE') {
            updateScopeMutation.mutate(payload);
          } else {
            createMutation.mutate(payload);
          }
        }}
      />

      {/* ATTACH OR EXCLUDE EXISTING TRADES DIALOG */}
      {challenge && (
        <ChallengeTradeAttachDialog
          open={attachOpen}
          challengeId={challenge.id}
          accounts={accounts}
          onClose={() => setAttachOpen(false)}
          onUpdated={invalidateAll}
        />
      )}

      {/* COMPLETE CYCLE DIALOG */}
      <Dialog open={completeOpen} onClose={() => setCompleteOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>
          Finalize Cycle #{challenge?.cycleNumber} Reflection
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            fullWidth
            size="small"
            label="Focus Rule for Next Block"
            value={nextCycleFocusRule}
            onChange={(e) => setNextCycleFocusRule(e.target.value)}
          />
          <TextField
            fullWidth
            multiline
            minRows={4}
            size="small"
            label="End-of-Challenge Reflection Notes"
            value={completionNotes}
            onChange={(e) => setCompletionNotes(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCompleteOpen(false)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="success"
            disabled={completeMutation.isPending}
            onClick={() => completeMutation.mutate()}
            sx={{ fontWeight: 700, textTransform: 'none' }}
          >
            Complete Cycle
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default DisciplineChallengePage;
