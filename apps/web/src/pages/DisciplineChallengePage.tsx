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
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ShieldRoundedIcon from '@mui/icons-material/ShieldRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';

import {
  DisciplineRuleKey,
  EMOTIONS,
  IDisciplineChallenge,
  IDisciplineTradeSlot,
} from '@tradevault/shared';
import { api } from '../lib/api.js';
import { useAccountScope } from '../context/AccountScopeContext.js';
import { toast } from '../context/ToastContext.js';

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
      return {
        label: 'Clean Process',
        short: 'CLEAN',
        color: '#10B981',
        chipColor: 'success' as const,
      };
    case 'PENDING_REVIEW':
      return {
        label: 'Needs Review',
        short: 'REVIEW',
        color: '#38BDF8',
        chipColor: 'info' as const,
      };
    case 'PARTIAL':
      return {
        label: '1 Rule Leak',
        short: '1 LEAK',
        color: '#F59E0B',
        chipColor: 'warning' as const,
      };
    case 'BROKEN':
      return {
        label: 'Broken Rules',
        short: 'BROKEN',
        color: '#EF4444',
        chipColor: 'error' as const,
      };
  }
}

export function DisciplineChallengePage() {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const queryClient = useQueryClient();
  const { selectedAccountId, accounts } = useAccountScope();

  const scopedAccountId =
    selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined;

  const [selectedChallengeId, setSelectedChallengeId] = useState<string | null>(null);
  const [selectedSlotTradeId, setSelectedSlotTradeId] = useState<string | null>(null);
  const [syncGuardsOnStart, setSyncGuardsOnStart] = useState(true);
  const [showPrepInActive, setShowPrepInActive] = useState(false);
  const [showConfigEditor, setShowConfigEditor] = useState(false);

  // New Challenge Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('20-Trade Challenge');
  const [newTargetTrades, setNewTargetTrades] = useState(20);
  const [newScopeAccountId, setNewScopeAccountId] = useState<string>(scopedAccountId || 'ALL');
  const [newMaxRiskPct, setNewMaxRiskPct] = useState(1.0);
  const [newMaxDailyTrades, setNewMaxDailyTrades] = useState(3);
  const [newPostProfitCooldown, setNewPostProfitCooldown] = useState(15);

  // Complete Challenge Dialog
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completionNotes, setCompletionNotes] = useState('');
  const [nextCycleFocusRule, setNextCycleFocusRule] = useState('');

  // Quick review state inside drawer
  const [quickEmotionBefore, setQuickEmotionBefore] = useState('');
  const [quickEmotionAfter, setQuickEmotionAfter] = useState('');
  const [quickLesson, setQuickLesson] = useState('');

  // Config editor local state
  const [cfgRiskPct, setCfgRiskPct] = useState(1.0);
  const [cfgDailyTrades, setCfgDailyTrades] = useState(3);
  const [cfgPostProfitCooldown, setCfgPostProfitCooldown] = useState(15);
  const [cfgMaxDailyWins, setCfgMaxDailyWins] = useState(3);
  const [cfgRequireTarget, setCfgRequireTarget] = useState(true);
  const [cfgRequireReview, setCfgRequireReview] = useState(true);

  const listQuery = useQuery({
    queryKey: ['discipline-challenges', 'list', scopedAccountId || 'ALL'],
    queryFn: () => api.disciplineChallenges.list({ accountId: scopedAccountId }),
  });

  const activeQuery = useQuery({
    queryKey: [
      'discipline-challenges',
      selectedChallengeId ? 'byId' : 'active',
      selectedChallengeId || scopedAccountId || 'ALL',
    ],
    queryFn: () =>
      selectedChallengeId
        ? api.disciplineChallenges.get(selectedChallengeId)
        : api.disciplineChallenges.active(scopedAccountId),
  });

  const challenge: IDisciplineChallenge | null = activeQuery.data ?? null;
  const challengeList = listQuery.data ?? [];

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
    mutationFn: () =>
      api.disciplineChallenges.create({
        title: newTitle.trim() || `${newTargetTrades}-Trade Challenge`,
        targetTrades: newTargetTrades,
        accountId: newScopeAccountId === 'ALL' ? null : newScopeAccountId,
        accountScope: newScopeAccountId === 'ALL' ? 'ALL' : `ACCOUNT:${newScopeAccountId}`,
        config: {
          maxRiskPerTradePercent: newMaxRiskPct,
          maxDailyTrades: newMaxDailyTrades,
          postProfitCooldownMinutes: newPostProfitCooldown,
        },
      }),
    onSuccess: (created) => {
      setCreateOpen(false);
      setSelectedChallengeId(created.id);
      invalidateAll();
      toast.success(`Created ${created.title} (Cycle #${created.cycleNumber})`);
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to create challenge'),
  });

  const togglePrepMutation = useMutation({
    mutationFn: (payload: { key?: DisciplineRuleKey; checked: boolean; all?: boolean }) =>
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
          ? 'Challenge started & Pre-Trade Checklist synced to STRICT mode!'
          : '20-Trade Discipline Challenge is now ACTIVE!'
      );
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to start challenge'),
  });

  const updateConfigMutation = useMutation({
    mutationFn: () =>
      api.disciplineChallenges.updateConfig(challenge!.id, {
        maxRiskPerTradePercent: cfgRiskPct,
        maxDailyTrades: cfgDailyTrades,
        postProfitCooldownMinutes: cfgPostProfitCooldown,
        maxDailyWinsBeforePause: cfgMaxDailyWins,
        requireTargetPlan: cfgRequireTarget,
        requireExplicitReview: cfgRequireReview,
      }),
    onSuccess: () => {
      setShowConfigEditor(false);
      invalidateAll();
      toast.success('Challenge rules updated.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to update rules'),
  });

  const overrideMutation = useMutation({
    mutationFn: (payload: {
      tradeId: string;
      ruleKey: DisciplineRuleKey;
      status: 'PASS' | 'FAIL' | null;
      note?: string;
    }) => api.disciplineChallenges.setOverride(challenge!.id, payload),
    onSuccess: () => {
      invalidateAll();
      toast.success('Self-audit rule updated.');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save override'),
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
      toast.success('Challenge completed and archived in cycle history!');
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to complete challenge'),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.disciplineChallenges.archive(id),
    onSuccess: () => {
      setSelectedChallengeId(null);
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

  const openConfigPanel = () => {
    if (!challenge) return;
    setCfgRiskPct(challenge.config.maxRiskPerTradePercent);
    setCfgDailyTrades(challenge.config.maxDailyTrades);
    setCfgPostProfitCooldown(challenge.config.postProfitCooldownMinutes);
    setCfgMaxDailyWins(challenge.config.maxDailyWinsBeforePause);
    setCfgRequireTarget(challenge.config.requireTargetPlan);
    setCfgRequireReview(challenge.config.requireExplicitReview);
    setShowConfigEditor((v) => !v);
  };

  const openCreateDialog = () => {
    setNewTitle('20-Trade Challenge');
    setNewTargetTrades(20);
    setNewScopeAccountId(scopedAccountId || 'ALL');
    setCreateOpen(true);
  };

  const isLoading = activeQuery.isLoading;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pb: 4 }}>
      {/* Top Header */}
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
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 2,
          }}
        >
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
                  {challenge ? challenge.title : '20-Trade Challenge'}
                </Typography>
                {challenge && (
                  <>
                    <Chip
                      size="small"
                      label={`Cycle #${challenge.cycleNumber}`}
                      variant="outlined"
                      sx={{ fontWeight: 700, fontFamily: 'monospace' }}
                    />
                    <Chip
                      size="small"
                      label={
                        challenge.status === 'PREPARING'
                          ? 'Preparing'
                          : challenge.status === 'ACTIVE'
                          ? 'Active'
                          : challenge.status === 'COMPLETED'
                          ? 'Completed'
                          : 'Archived'
                      }
                      color={
                        challenge.status === 'ACTIVE'
                          ? 'success'
                          : challenge.status === 'PREPARING'
                          ? 'warning'
                          : challenge.status === 'COMPLETED'
                          ? 'primary'
                          : 'default'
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
                Discipline tracker — grade every trade on process execution across your 7 core rules, independent of random P&amp;L outcome.
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            {challengeList.length > 1 && (
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <InputLabel>Cycle History</InputLabel>
                <Select
                  label="Cycle History"
                  value={challenge?.id || ''}
                  onChange={(e) => setSelectedChallengeId(e.target.value)}
                >
                  {challengeList.map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      Cycle #{item.cycleNumber} · {item.completedTradesCount}/{item.targetTrades} ({item.status})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}

            {challenge && challenge.status !== 'ARCHIVED' && (
              <Tooltip title="Edit Challenge Thresholds">
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<TuneRoundedIcon />}
                  onClick={openConfigPanel}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Rules
                </Button>
              </Tooltip>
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
              onClick={openCreateDialog}
              sx={{ textTransform: 'none', fontWeight: 700 }}
            >
              New 20-Trade Challenge
            </Button>
          </Box>
        </Box>

        {/* Collapsible Thresholds Editor */}
        <Collapse in={showConfigEditor && Boolean(challenge)}>
          <Divider sx={{ my: 2 }} />
          <Grid container spacing={2} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Max Risk / Trade (%)"
                value={cfgRiskPct}
                onChange={(e) => setCfgRiskPct(Number(e.target.value) || 1)}
                slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '25' } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Max Trades / Day"
                value={cfgDailyTrades}
                onChange={(e) => setCfgDailyTrades(Number(e.target.value) || 3)}
                slotProps={{ htmlInput: { min: '1', max: '50' } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Post-Profit Cooldown (m)"
                value={cfgPostProfitCooldown}
                onChange={(e) => setCfgPostProfitCooldown(Number(e.target.value) || 0)}
                slotProps={{ htmlInput: { min: '0', max: '240' } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Max Daily Wins Before Pause"
                value={cfgMaxDailyWins}
                onChange={(e) => setCfgMaxDailyWins(Number(e.target.value) || 3)}
                slotProps={{ htmlInput: { min: '1', max: '30' } }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={cfgRequireTarget}
                      onChange={(e) => setCfgRequireTarget(e.target.checked)}
                    />
                  }
                  label={<Typography variant="caption">Require Exit Target Plan</Typography>}
                />
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={cfgRequireReview}
                      onChange={(e) => setCfgRequireReview(e.target.checked)}
                    />
                  }
                  label={<Typography variant="caption">Require Explicit Review Sign-Off</Typography>}
                />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
                {challenge && (
                  <Button
                    size="small"
                    color="error"
                    startIcon={<DeleteOutlineRoundedIcon />}
                    onClick={() => archiveMutation.mutate(challenge.id)}
                    sx={{ textTransform: 'none' }}
                  >
                    Archive Cycle
                  </Button>
                )}
                <Button
                  size="small"
                  variant="contained"
                  disabled={updateConfigMutation.isPending}
                  onClick={() => updateConfigMutation.mutate()}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  Save Rules
                </Button>
              </Box>
            </Grid>
          </Grid>
        </Collapse>
      </Paper>

      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress color="success" />
        </Box>
      ) : !challenge ? (
        /* Empty State — Launch First 20-Trade Challenge */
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
            Start Your 20-Trade Discipline Challenge
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3, lineHeight: 1.65 }}>
            Execute your next 20 trades with mechanical consistency. Complete the 7-point preparation checklist, lock in SetupMint&apos;s pre-trade guardrails, and track every trade&apos;s process quality separately from its P&amp;L outcome.
          </Typography>
          <Button
            variant="contained"
            color="success"
            size="large"
            startIcon={<PlayArrowRoundedIcon />}
            onClick={openCreateDialog}
            sx={{ fontWeight: 800, textTransform: 'none', px: 3.5, py: 1.25, borderRadius: 2 }}
          >
            Create 20-Trade Challenge
          </Button>
        </Paper>
      ) : (
        <>
          {/* PREPARATION CHECKLIST CARD (Expanded when PREPARING, Collapsible when ACTIVE) */}
          <Paper
            elevation={0}
            sx={{
              p: 2.5,
              borderRadius: 3,
              border: '1px solid',
              borderColor:
                challenge.status === 'PREPARING'
                  ? alpha('#F59E0B', 0.45)
                  : 'divider',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1.5,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Preparation Checklist
                </Typography>
                <Chip
                  size="small"
                  label={`${challenge.prepCompletedCount}/${challenge.prepTotalCount}`}
                  color={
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
                {challenge.status === 'PREPARING' && (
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
                    {challenge.prepCompletedCount < challenge.prepTotalCount
                      ? 'Check All 7'
                      : 'Uncheck All'}
                  </Button>
                )}
                {challenge.status !== 'PREPARING' && (
                  <Button
                    size="small"
                    variant="text"
                    endIcon={
                      showPrepInActive ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />
                    }
                    onClick={() => setShowPrepInActive((v) => !v)}
                    sx={{ textTransform: 'none', fontWeight: 700 }}
                  >
                    {showPrepInActive ? 'Hide Commitments' : 'View 7 Commitments'}
                  </Button>
                )}
              </Box>
            </Box>

            <LinearProgress
              variant="determinate"
              value={
                challenge.prepTotalCount > 0
                  ? (challenge.prepCompletedCount / challenge.prepTotalCount) * 100
                  : 0
              }
              color={
                challenge.prepCompletedCount === challenge.prepTotalCount
                  ? 'success'
                  : 'warning'
              }
              sx={{ height: 6, borderRadius: 3, mt: 1.5 }}
            />

            <Collapse in={challenge.status === 'PREPARING' || showPrepInActive}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 2 }}>
                {challenge.prepChecklist.map((item, idx) => (
                  <Box
                    key={item.key}
                    onClick={() =>
                      togglePrepMutation.mutate({
                        key: item.key,
                        checked: !item.checked,
                      })
                    }
                    sx={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 1.25,
                      p: 1.25,
                      borderRadius: 2,
                      cursor: 'pointer',
                      border: '1px solid',
                      borderColor: item.checked ? alpha('#10B981', 0.4) : 'divider',
                      bgcolor: item.checked
                        ? alpha('#10B981', isDark ? 0.08 : 0.05)
                        : 'transparent',
                      transition: 'all 0.15s ease',
                      '&:hover': {
                        borderColor: item.checked ? '#10B981' : 'text.secondary',
                      },
                    }}
                  >
                    <Checkbox
                      size="small"
                      color="success"
                      checked={item.checked}
                      sx={{ p: 0.25, mt: 0.1 }}
                    />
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
                      <Typography variant="caption" color="text.secondary">
                        {item.description}
                      </Typography>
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
                          Sync 7 rules &amp; STRICT gate to SetupMint Pre-Trade Checklist
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Enables Post-Loss Risk Escalation Lock, Post-Profit Cooldown Guard, and Previous Trade Reviewed Nudge automatically.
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
                    {startMutation.isPending
                      ? 'Starting...'
                      : `Start ${challenge.targetTrades}-Trade Challenge`}
                  </Button>
                </Box>
              )}
            </Collapse>
          </Paper>

          {/* ACTIVE / COMPLETED CHALLENGE DASHBOARD */}
          {challenge.status !== 'PREPARING' && (
            <>
              {/* Completion Banner when target reached */}
              {challenge.status === 'ACTIVE' &&
                challenge.metrics.completedTradesCount >= challenge.targetTrades && (
                  <Alert
                    severity="success"
                    icon={<VerifiedRoundedIcon />}
                    action={
                      <Button
                        size="small"
                        color="inherit"
                        variant="outlined"
                        onClick={() => setCompleteOpen(true)}
                        sx={{ fontWeight: 700, textTransform: 'none' }}
                      >
                        Finalize &amp; Save Reflection
                      </Button>
                    }
                    sx={{ borderRadius: 2.5 }}
                  >
                    <strong>
                      {challenge.metrics.completedTradesCount}/{challenge.targetTrades} trades completed!
                    </strong>{' '}
                    Review any remaining open items and finalize this cycle to lock in your end-of-challenge report.
                  </Alert>
                )}

              {/* KPI Strip */}
              <Grid container spacing={2}>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Paper elevation={0} sx={{ p: 2, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                      Challenge Progress
                    </Typography>
                    <Typography variant="h4" sx={{ fontWeight: 800, fontFamily: 'monospace', mt: 0.5 }}>
                      {challenge.metrics.completedTradesCount}
                      <Typography component="span" variant="h6" color="text.secondary">
                        /{challenge.targetTrades}
                      </Typography>
                    </Typography>
                    <LinearProgress
                      variant="determinate"
                      value={challenge.metrics.progressPercent}
                      color="success"
                      sx={{ height: 5, borderRadius: 3, mt: 1 }}
                    />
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
                      {challenge.metrics.cleanTradesCount} clean · {challenge.metrics.partialTradesCount + challenge.metrics.brokenTradesCount} with leaks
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
                      Pending Reviews
                    </Typography>
                    <Typography
                      variant="h4"
                      sx={{
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        mt: 0.5,
                        color: challenge.metrics.pendingReviewCount > 0 ? '#38BDF8' : '#10B981',
                      }}
                    >
                      {challenge.metrics.pendingReviewCount}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {challenge.metrics.pendingReviewCount > 0
                        ? 'Click blue slots below to sign off'
                        : 'All completed trades reviewed ✓'}
                    </Typography>
                  </Paper>
                </Grid>
              </Grid>

              {/* 20-TRADE VISUAL DISCIPLINE GRID */}
              <Paper
                elevation={0}
                sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1,
                    mb: 2,
                  }}
                >
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                      {challenge.targetTrades}-Trade Process Scorecard Grid
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Every slot tracks process compliance independently of Win/Loss. Click any filled trade to inspect all 7 rules, self-audit, or sign off review.
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Chip size="small" label="Clean (7/7)" sx={{ bgcolor: alpha('#10B981', 0.15), color: '#10B981', fontWeight: 700 }} />
                    <Chip size="small" label="Needs Review" sx={{ bgcolor: alpha('#38BDF8', 0.15), color: '#38BDF8', fontWeight: 700 }} />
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
                  {Array.from({ length: challenge.targetTrades }, (_, i) => {
                    const slot = challenge.slots[i];
                    if (!slot) {
                      return (
                        <Box
                          key={`empty-${i + 1}`}
                          sx={{
                            p: 1.5,
                            minHeight: 112,
                            borderRadius: 2.5,
                            border: '1px dashed',
                            borderColor: 'divider',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            opacity: 0.55,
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
                      slot.outcome === 'WIN'
                        ? '#10B981'
                        : slot.outcome === 'LOSS'
                        ? '#EF4444'
                        : '#94A3B8';

                    return (
                      <Box
                        key={slot.tradeId}
                        onClick={() => openSlotDrawer(slot)}
                        sx={{
                          p: 1.5,
                          minHeight: 112,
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
                              height: 20,
                              fontSize: '0.64rem',
                              fontWeight: 800,
                              bgcolor: alpha(visual.color, 0.18),
                              color: visual.color,
                            }}
                          />
                        </Box>

                        <Box sx={{ my: 0.75 }}>
                          <Typography variant="body2" sx={{ fontWeight: 800, lineHeight: 1.2 }} noWrap>
                            {slot.symbol}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                            {slot.direction} · {formatShortDate(slot.entryTime)}
                          </Typography>
                        </Box>

                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography
                            variant="caption"
                            sx={{ fontWeight: 800, fontFamily: 'monospace', color: outcomeColor }}
                          >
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

              {/* ANALYTICS ROW: RULE ADHERENCE + PROCESS VS OUTCOME MATRIX */}
              <Grid container spacing={2.5}>
                {/* 7-Rule Adherence Breakdown */}
                <Grid size={{ xs: 12, lg: 7 }}>
                  <Paper
                    elevation={0}
                    sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                        7-Rule Adherence Breakdown
                      </Typography>
                      {challenge.metrics.weakestRule && (
                        <Chip
                          size="small"
                          color="error"
                          variant="outlined"
                          icon={<WarningAmberRoundedIcon />}
                          label={`Top Leak: ${challenge.metrics.weakestRule.failCount}x`}
                          sx={{ fontWeight: 700 }}
                        />
                      )}
                    </Box>

                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
                      {challenge.metrics.ruleAdherence.map((rule) => {
                        const barColor =
                          rule.failed === 0 && rule.pending === 0
                            ? 'success'
                            : rule.adherencePercent >= 75
                            ? 'warning'
                            : 'error';
                        return (
                          <Box key={rule.key}>
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                                {rule.label}
                              </Typography>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                  {rule.passed}P / {rule.failed}F{rule.pending > 0 ? ` / ${rule.pending}⏳` : ''}
                                </Typography>
                                <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace', minWidth: 38, textAlign: 'right' }}>
                                  {rule.totalEvaluated > 0 ? `${rule.adherencePercent}%` : '—'}
                                </Typography>
                              </Box>
                            </Box>
                            <LinearProgress
                              variant="determinate"
                              value={rule.totalEvaluated > 0 ? rule.adherencePercent : 0}
                              color={barColor}
                              sx={{ height: 7, borderRadius: 4 }}
                            />
                          </Box>
                        );
                      })}
                    </Box>
                  </Paper>
                </Grid>

                {/* Process vs Outcome Matrix + Per-Currency Cost of Indiscipline */}
                <Grid size={{ xs: 12, lg: 5 }}>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, height: '100%' }}>
                    <Paper
                      elevation={0}
                      sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}
                    >
                      <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.5 }}>
                        Process vs. Outcome Matrix
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
                        Reward good process even on losing trades; spot lucky wins that hide broken rules.
                      </Typography>

                      <Grid container spacing={1.25}>
                        <Grid size={{ xs: 6 }}>
                          <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: alpha('#10B981', 0.12), border: '1px solid', borderColor: alpha('#10B981', 0.35) }}>
                            <Typography variant="caption" sx={{ fontWeight: 800, color: '#10B981' }}>
                              TEXTBOOK WIN
                            </Typography>
                            <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                              {challenge.metrics.processVsOutcomeMatrix.disciplinedWin}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              Good process · Profit
                            </Typography>
                          </Box>
                        </Grid>
                        <Grid size={{ xs: 6 }}>
                          <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: alpha('#38BDF8', 0.12), border: '1px solid', borderColor: alpha('#38BDF8', 0.35) }}>
                            <Typography variant="caption" sx={{ fontWeight: 800, color: '#38BDF8' }}>
                              GOOD LOSS
                            </Typography>
                            <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                              {challenge.metrics.processVsOutcomeMatrix.disciplinedLoss}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              Good process · Valid SL
                            </Typography>
                          </Box>
                        </Grid>
                        <Grid size={{ xs: 6 }}>
                          <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: alpha('#F59E0B', 0.12), border: '1px solid', borderColor: alpha('#F59E0B', 0.35) }}>
                            <Typography variant="caption" sx={{ fontWeight: 800, color: '#F59E0B' }}>
                              DANGEROUS WIN
                            </Typography>
                            <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                              {challenge.metrics.processVsOutcomeMatrix.indisciplinedWin}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              Broken rules · Lucky win
                            </Typography>
                          </Box>
                        </Grid>
                        <Grid size={{ xs: 6 }}>
                          <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: alpha('#EF4444', 0.12), border: '1px solid', borderColor: alpha('#EF4444', 0.35) }}>
                            <Typography variant="caption" sx={{ fontWeight: 800, color: '#EF4444' }}>
                              DISCIPLINE LEAK
                            </Typography>
                            <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                              {challenge.metrics.processVsOutcomeMatrix.indisciplinedLoss}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              Broken rules · Loss
                            </Typography>
                          </Box>
                        </Grid>
                      </Grid>
                    </Paper>

                    {/* Per-Currency Cost of Indiscipline */}
                    <Paper
                      elevation={0}
                      sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', flex: 1 }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                        <ShieldRoundedIcon sx={{ color: '#10B981', fontSize: 20 }} />
                        <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                          Cost of Indiscipline (By Currency)
                        </Typography>
                      </Box>

                      {challenge.metrics.byCurrencyComparison.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          Close your first trade in this cycle to compare clean-process expectancy against rule-breaking trades.
                        </Typography>
                      ) : (
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                          {challenge.metrics.byCurrencyComparison.map((row) => (
                            <Box
                              key={row.currency}
                              sx={{
                                p: 1.5,
                                borderRadius: 2,
                                border: '1px solid',
                                borderColor: 'divider',
                                bgcolor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.02)',
                              }}
                            >
                              <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace', color: 'text.secondary' }}>
                                {row.currency} ACCOUNT TRADES
                              </Typography>
                              <Grid container spacing={1} sx={{ mt: 0.5 }}>
                                <Grid size={{ xs: 6 }}>
                                  <Typography variant="caption" sx={{ color: '#10B981', fontWeight: 700, display: 'block' }}>
                                    Clean ({row.cleanTrades.count} · {row.cleanTrades.winRate}% WR)
                                  </Typography>
                                  <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                                    {formatCurrencyValue(row.cleanTrades.netPnL, row.currency)}
                                  </Typography>
                                </Grid>
                                <Grid size={{ xs: 6 }}>
                                  <Typography variant="caption" sx={{ color: '#EF4444', fontWeight: 700, display: 'block' }}>
                                    Rule Breaks ({row.brokenTrades.count} · {row.brokenTrades.winRate}% WR)
                                  </Typography>
                                  <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                                    {formatCurrencyValue(row.brokenTrades.netPnL, row.currency)}
                                  </Typography>
                                </Grid>
                              </Grid>
                            </Box>
                          ))}
                        </Box>
                      )}
                    </Paper>
                  </Box>
                </Grid>
              </Grid>

              {/* Completed Reflection Card */}
              {challenge.status === 'COMPLETED' && (
                <Paper
                  elevation={0}
                  sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: alpha('#10B981', 0.4) }}
                >
                  <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1 }}>
                    Cycle #{challenge.cycleNumber} Closing Reflection
                  </Typography>
                  {challenge.nextCycleFocusRule && (
                    <Alert severity="info" sx={{ mb: 1.5, borderRadius: 2 }}>
                      <strong>Next 20-Trade Focus Rule:</strong> {challenge.nextCycleFocusRule}
                    </Alert>
                  )}
                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
                    {challenge.completionNotes || 'No closing notes saved for this cycle.'}
                  </Typography>
                </Paper>
              )}
            </>
          )}
        </>
      )}

      {/* TRADE SCORECARD & QUICK REVIEW DRAWER */}
      <Drawer
        anchor="right"
        open={Boolean(selectedSlot)}
        onClose={() => setSelectedSlotTradeId(null)}
        slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 }, p: 2.5 } } }}
      >
        {selectedSlot && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Chip
                    size="small"
                    label={`Trade #${selectedSlot.slotNumber}`}
                    sx={{ fontWeight: 800, fontFamily: 'monospace' }}
                  />
                  <Typography variant="h6" sx={{ fontWeight: 800 }}>
                    {selectedSlot.symbol}
                  </Typography>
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

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Chip
                label={`${getProcessVisual(selectedSlot.processStatus).label} (${selectedSlot.passedRulesCount}/${selectedSlot.totalRulesCount})`}
                color={getProcessVisual(selectedSlot.processStatus).chipColor}
                sx={{ fontWeight: 800 }}
              />
              <Button
                component={RouterLink}
                to={`/trades/${selectedSlot.tradeId}`}
                size="small"
                endIcon={<OpenInNewRoundedIcon />}
                sx={{ textTransform: 'none', fontWeight: 700 }}
              >
                Full Trade Detail
              </Button>
            </Box>

            <Divider />

            {/* 7 Rules Scorecard with Honest Self-Audit Controls */}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                7-Rule Process Audit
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
                      bgcolor:
                        rule.status === 'FAIL'
                          ? alpha('#EF4444', isDark ? 0.08 : 0.04)
                          : 'transparent',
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
                        <Tooltip title="Self-audit: Mark PASS">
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
                        <Tooltip title="Self-audit: Mark Rule Broken (FAIL)">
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
                          <Tooltip title="Reset to Auto-Detection">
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

            {/* Quick Emotional State & Post-Trade Review Sign-Off */}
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
                placeholder="Did you wait for your setup, respect SL, and manage size cleanly?"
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

      {/* CREATE NEW CHALLENGE DIALOG */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>New Discipline Challenge</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            fullWidth
            size="small"
            label="Challenge Name"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <Grid container spacing={2}>
            <Grid size={{ xs: 6 }}>
              <FormControl fullWidth size="small">
                <InputLabel>Target Trades</InputLabel>
                <Select
                  label="Target Trades"
                  value={newTargetTrades}
                  onChange={(e) => setNewTargetTrades(Number(e.target.value))}
                >
                  <MenuItem value={10}>10 Trades (Sprint)</MenuItem>
                  <MenuItem value={20}>20 Trades (Classic)</MenuItem>
                  <MenuItem value={30}>30 Trades (Sample)</MenuItem>
                  <MenuItem value={50}>50 Trades (Mastery)</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 6 }}>
              <FormControl fullWidth size="small">
                <InputLabel>Account Scope</InputLabel>
                <Select
                  label="Account Scope"
                  value={newScopeAccountId}
                  onChange={(e) => setNewScopeAccountId(e.target.value)}
                >
                  <MenuItem value="ALL">All Accounts</MenuItem>
                  {accounts.map((acc: any) => (
                    <MenuItem key={acc.id || acc._id} value={acc.id || acc._id}>
                      {acc.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Max Risk %"
                value={newMaxRiskPct}
                onChange={(e) => setNewMaxRiskPct(Number(e.target.value) || 1)}
                slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '25' } }}
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Max Trades/Day"
                value={newMaxDailyTrades}
                onChange={(e) => setNewMaxDailyTrades(Number(e.target.value) || 3)}
                slotProps={{ htmlInput: { min: '1', max: '50' } }}
              />
            </Grid>
            <Grid size={{ xs: 4 }}>
              <TextField
                fullWidth
                size="small"
                type="number"
                label="Win Cooldown (m)"
                value={newPostProfitCooldown}
                onChange={(e) => setNewPostProfitCooldown(Number(e.target.value) || 15)}
                slotProps={{ htmlInput: { min: '0', max: '240' } }}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="success"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
            sx={{ fontWeight: 700, textTransform: 'none' }}
          >
            Create Challenge
          </Button>
        </DialogActions>
      </Dialog>

      {/* COMPLETE CHALLENGE DIALOG */}
      <Dialog open={completeOpen} onClose={() => setCompleteOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>
          Finalize Cycle #{challenge?.cycleNumber} Reflection
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            fullWidth
            size="small"
            label="Focus Rule for Next 20-Trade Block"
            placeholder="e.g. Zero entries outside planned liquidity zone"
            value={nextCycleFocusRule}
            onChange={(e) => setNextCycleFocusRule(e.target.value)}
          />
          <TextField
            fullWidth
            multiline
            minRows={4}
            size="small"
            label="End-of-Challenge Reflection Notes"
            placeholder="What improved across these 20 trades? Which emotion or habit still leaked?"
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
