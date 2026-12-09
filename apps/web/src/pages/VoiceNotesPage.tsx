import React, { useMemo, useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Grid from '@mui/material/Grid';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Pagination from '@mui/material/Pagination';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import MicRounded from '@mui/icons-material/MicRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import PlayCircleOutlineRounded from '@mui/icons-material/PlayCircleOutlineRounded';
import StopCircleOutlined from '@mui/icons-material/StopCircleOutlined';
import FilterAltOffRounded from '@mui/icons-material/FilterAltOffRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import PsychologyRounded from '@mui/icons-material/PsychologyRounded';
import GraphicEqRounded from '@mui/icons-material/GraphicEqRounded';
import LinkRounded from '@mui/icons-material/LinkRounded';
import NightsStayRounded from '@mui/icons-material/NightsStayRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import AddTaskRounded from '@mui/icons-material/AddTaskRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import type { IVoiceNote, IVoiceDigestSummary, IVoiceSuggestedRule } from '@tradevault/shared';
import { api } from '../lib/api.js';
import { toast } from '../context/ToastContext.js';
import { useAccountScope, useAccountCapabilities } from '../context/AccountScopeContext.js';
import { useDateRange } from '../context/DateRangeContext.js';
import { DateRangeFilter } from '../components/ui/DateRangeFilter.js';
import { VoiceNoteCard } from '../components/voice/VoiceNoteCard.js';
import { VoiceRecorderButton } from '../components/voice/VoiceRecorderButton.js';

const EMOTIONS = ['DISCIPLINED', 'CONFIDENT', 'CALM', 'FEARFUL', 'FRUSTRATED', 'GREEDY', 'TILTED'];

export function VoiceNotesPage() {
  const navigate = useNavigate();
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();
  const { queryParams, selectedAccountId, scopeLabel } = useAccountScope();
  const caps = useAccountCapabilities();
  const { startDate, endDate } = useDateRange();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [emotionFilter, setEmotionFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [eodOnly, setEodOnly] = useState(searchParams.get('eodOnly') === 'true');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const paramEod = searchParams.get('eodOnly') === 'true';
    if (paramEod !== eodOnly) {
      setEodOnly(paramEod);
      setPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Session Reel sequential playback state
  const [reelIndex, setReelIndex] = useState<number | null>(null);

  // Trade Re-link dialog state
  const [relinkTarget, setRelinkTarget] = useState<IVoiceNote | null>(null);
  const [relinkTradeId, setRelinkTradeId] = useState<string>('');
  const [isRelinking, setIsRelinking] = useState(false);

  // AI Voice Digest state (Feature #3)
  const [digest, setDigest] = useState<IVoiceDigestSummary | null>(null);
  const [isSummarizingDigest, setIsSummarizingDigest] = useState(false);
  const [promotedRuleLabels, setPromotedRuleLabels] = useState<Record<string, boolean>>({});

  const handleSummarizeVoiceScripts = async () => {
    if (isSummarizingDigest) return;
    setIsSummarizingDigest(true);
    try {
      const res = await api.voiceNotes.summarize({
        mode: 'VOICE_DIGEST',
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        accountId: selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined,
        phase: eodOnly ? 'EOD_BRIEF' : phaseFilter || undefined,
        emotion: emotionFilter || undefined,
        search: search.trim() || undefined,
      });
      setDigest(res as IVoiceDigestSummary);
      toast.success('✨ Voice Vault AI Digest generated!');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to summarize voice scripts.');
    } finally {
      setIsSummarizingDigest(false);
    }
  };

  const handlePromoteRule = async (rule: IVoiceSuggestedRule) => {
    try {
      const res = await api.voiceNotes.promoteRule({
        label: rule.label,
        category: rule.category,
        required: true,
      });
      setPromotedRuleLabels((prev) => ({ ...prev, [rule.label]: true }));
      if (res.duplicate) {
        toast.info('Rule is already in your Pre-Trade Checklist.');
      } else {
        toast.success('✅ Added rule to your Pre-Trade Checklist!');
      }
      queryClient.invalidateQueries({ queryKey: ['pre-trade-checklist'] });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add rule to Pre-Trade Checklist.');
    }
  };

  const listParams = useMemo(
    () => ({
      ...queryParams,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      search: search.trim() || undefined,
      emotion: emotionFilter || undefined,
      outcome: outcomeFilter || undefined,
      source: sourceFilter || undefined,
      phase: phaseFilter || undefined,
      eodOnly: eodOnly ? 'true' : undefined,
      pinnedOnly: pinnedOnly ? 'true' : undefined,
      needsReviewOnly: needsReviewOnly ? 'true' : undefined,
      page,
      limit: 20,
    }),
    [queryParams, startDate, endDate, search, emotionFilter, outcomeFilter, sourceFilter, phaseFilter, eodOnly, pinnedOnly, needsReviewOnly, page]
  );

  const { data, isLoading } = useQuery({
    queryKey: ['voice-notes', listParams],
    queryFn: () => api.voiceNotes.list(listParams),
  });

  // Recent trades for the Recorder & Re-link dropdowns
  const { data: recentTradesData } = useQuery({
    queryKey: ['voice-notes-recent-trades', queryParams],
    queryFn: () => api.trades.list({ ...queryParams, limit: 40, sortBy: 'tradeDate', sortOrder: 'desc' }),
  });

  const recentTrades = useMemo(() => {
    const raw = (recentTradesData as any)?.data || (Array.isArray(recentTradesData) ? recentTradesData : []);
    return raw.map((t: any) => ({
      id: t.id || t._id,
      symbol: t.symbol,
      direction: t.direction,
      tradeDate: t.tradeDate,
      netPnL: t.calculated?.netPnL,
    }));
  }, [recentTradesData]);

  const voiceNotes = data?.voiceNotes || [];
  const summary = data?.summary;
  const pagination = data?.pagination;

  const hasFilters = Boolean(
    search || emotionFilter || outcomeFilter || sourceFilter || phaseFilter || eodOnly || pinnedOnly || needsReviewOnly
  );

  const toggleEodOnly = (nextVal?: boolean) => {
    const val = nextVal !== undefined ? nextVal : !eodOnly;
    setEodOnly(val);
    setPage(1);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (val) next.set('eodOnly', 'true');
      else next.delete('eodOnly');
      return next;
    });
  };

  const clearFilters = () => {
    setSearch('');
    setEmotionFilter('');
    setOutcomeFilter('');
    setSourceFilter('');
    setPhaseFilter('');
    toggleEodOnly(false);
    setPinnedOnly(false);
    setNeedsReviewOnly(false);
    setPage(1);
  };

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['voice-notes'] });
    queryClient.invalidateQueries({ queryKey: ['trades'] });
    queryClient.invalidateQueries({ queryKey: ['trade-voice-notes'] });
  };

  const handleUpdate = async (id: string, patch: any) => {
    try {
      await api.voiceNotes.update(id, patch);
      toast.success('Voice reflection updated.');
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update voice reflection.');
    }
  };

  const handleRetryTranscribe = async (id: string) => {
    try {
      const updated = await api.voiceNotes.retryTranscribe(id);
      if (updated.transcriptionStatus === 'COMPLETED') {
        toast.success('🎙️ AI transcription completed!');
      } else {
        toast.warning(updated.transcriptionError || 'Transcription failed — verify your Gemini API key in Settings.');
      }
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Retry transcription failed.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this voice note permanently from cloud storage?')) return;
    try {
      await api.voiceNotes.delete(id);
      toast.success('Voice note deleted.');
      if (reelIndex !== null) setReelIndex(null);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete voice note.');
    }
  };

  const handleConfirmRelink = async () => {
    if (!relinkTarget) return;
    setIsRelinking(true);
    try {
      await api.voiceNotes.update(relinkTarget.id, { tradeId: relinkTradeId || null });
      toast.success(relinkTradeId ? 'Voice note linked to trade.' : 'Voice note unlinked to daily reflection.');
      setRelinkTarget(null);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update trade link.');
    } finally {
      setIsRelinking(false);
    }
  };

  const handleToggleReel = () => {
    if (reelIndex !== null) {
      setReelIndex(null);
      return;
    }
    if (voiceNotes.length === 0) {
      toast.info('No voice notes to play in the current view.');
      return;
    }
    setReelIndex(0);
  };

  const handleReelAdvance = () => {
    if (reelIndex === null) return;
    if (reelIndex + 1 < voiceNotes.length) {
      setReelIndex(reelIndex + 1);
    } else {
      setReelIndex(null);
      toast.success('Finished playing session voice reel.');
    }
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 1320, mx: 'auto' }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2, mb: 3 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.5 }}>
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: alpha('#a855f7', 0.16),
                color: '#a855f7',
              }}
            >
              <MicRounded sx={{ fontSize: 22 }} />
            </Box>
            <Typography variant="h5" sx={{ fontWeight: 900, letterSpacing: '-0.02em' }}>
              Voice Vault
            </Typography>
            <Chip
              size="small"
              label={scopeLabel || 'All Accounts'}
              sx={{ fontWeight: 700, fontSize: '0.7rem' }}
            />
          </Box>
          <Typography variant="body2" color="text.secondary">
            Every trade voice reflection, AI transcript, emotional state, and golden lesson managed in one place.
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            startIcon={isSummarizingDigest ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeRounded />}
            onClick={handleSummarizeVoiceScripts}
            disabled={isSummarizingDigest || voiceNotes.length === 0}
            sx={{
              borderRadius: 2,
              fontWeight: 800,
              textTransform: 'none',
              background: 'linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)',
              color: '#fff',
              '&:hover': { background: 'linear-gradient(135deg, #6d28d9 0%, #4338ca 100%)' },
            }}
          >
            {isSummarizingDigest ? 'Summarizing...' : 'Summarize Voice Scripts'}
          </Button>
          <Button
            variant={reelIndex !== null ? 'contained' : 'outlined'}
            color={reelIndex !== null ? 'secondary' : 'inherit'}
            startIcon={reelIndex !== null ? <StopCircleOutlined /> : <PlayCircleOutlineRounded />}
            onClick={handleToggleReel}
            disabled={voiceNotes.length === 0}
            sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}
          >
            {reelIndex !== null ? `Stop Reel (${reelIndex + 1}/${voiceNotes.length})` : 'Play Session Reel'}
          </Button>
          {!caps.isArchived && (
            <>
              <VoiceRecorderButton
                accountId={selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
                defaultPhase="EOD_BRIEF"
                tone="indigo"
                buttonLabel="Record EOD Brief"
                onCreated={invalidateAll}
              />
              <VoiceRecorderButton
                accountId={selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
                allowTradePicker
                recentTrades={recentTrades}
                defaultPhase="POST_TRADE"
                buttonLabel="Record Trade Note"
                onCreated={invalidateAll}
              />
            </>
          )}
        </Box>
      </Box>

      {/* Quick-View Mode Chips (All / EOD Closing Briefs / Golden Lessons / Needs Attention) */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        <Chip
          label={`All Voice Notes (${summary?.totalCount ?? 0})`}
          clickable
          onClick={() => {
            toggleEodOnly(false);
            setPinnedOnly(false);
            setNeedsReviewOnly(false);
          }}
          sx={{
            fontWeight: 800,
            backgroundColor: !eodOnly && !pinnedOnly && !needsReviewOnly ? '#9333ea' : undefined,
            color: !eodOnly && !pinnedOnly && !needsReviewOnly ? '#fff' : undefined,
          }}
        />
        <Chip
          icon={<NightsStayRounded sx={{ fontSize: '15px !important', color: eodOnly ? '#fff !important' : '#6366f1 !important' }} />}
          label={`EOD Closing Briefs (${summary?.eodBriefCount ?? 0})`}
          clickable
          onClick={() => {
            const next = !eodOnly;
            toggleEodOnly(next);
            if (next) {
              setPinnedOnly(false);
              setNeedsReviewOnly(false);
            }
          }}
          sx={{
            fontWeight: 800,
            backgroundColor: eodOnly ? '#4f46e5' : alpha('#6366f1', 0.12),
            color: eodOnly ? '#fff' : isDark ? '#c7d2fe' : '#3730a3',
            border: `1px solid ${alpha('#6366f1', 0.4)}`,
          }}
        />
        <Chip
          icon={<StarRounded sx={{ fontSize: '15px !important', color: pinnedOnly ? '#fff !important' : '#f59e0b !important' }} />}
          label={`Golden Lessons (${summary?.pinnedCount ?? 0})`}
          clickable
          onClick={() => {
            setPinnedOnly((p) => !p);
            setPage(1);
          }}
          sx={{
            fontWeight: 800,
            backgroundColor: pinnedOnly ? '#d97706' : alpha('#f59e0b', 0.12),
            color: pinnedOnly ? '#fff' : isDark ? '#fde68a' : '#92400e',
            border: `1px solid ${alpha('#f59e0b', 0.35)}`,
          }}
        />
      </Box>

      {/* AI Voice Vault Digest Panel (Feature #3 & #7) */}
      {digest && (
        <Card
          variant="outlined"
          sx={{
            mb: 2.5,
            borderRadius: 2.5,
            borderColor: alpha('#8b5cf6', 0.45),
            background: isDark
              ? 'linear-gradient(135deg, rgba(76, 29, 149, 0.2) 0%, rgba(15, 23, 42, 0.92) 100%)'
              : 'linear-gradient(135deg, rgba(245, 243, 255, 0.95) 0%, rgba(238, 242, 255, 0.85) 100%)',
          }}
        >
          <CardContent sx={{ p: 2.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <AutoAwesomeRounded sx={{ fontSize: 20, color: '#a855f7' }} />
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  AI Voice Vault Digest
                </Typography>
                <Chip
                  size="small"
                  label={`${digest.voiceCount} Script${digest.voiceCount === 1 ? '' : 's'} Analyzed`}
                  sx={{ fontWeight: 700, fontSize: '0.7rem', bgcolor: alpha('#a855f7', 0.16), color: isDark ? '#e9d5ff' : '#6b21a8' }}
                />
                <Chip
                  size="small"
                  label={digest.isAiGenerated ? digest.modelUsed || 'AI Synthesis' : 'Quant Synthesis'}
                  sx={{ fontWeight: 700, fontSize: '0.68rem', bgcolor: alpha('#10b981', 0.14), color: isDark ? '#6ee7b7' : '#047857' }}
                />
              </Box>
              <Button
                size="small"
                color="inherit"
                startIcon={<CloseRounded sx={{ fontSize: 16 }} />}
                onClick={() => setDigest(null)}
                sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem' }}
              >
                Dismiss
              </Button>
            </Box>

            <Typography variant="body2" sx={{ lineHeight: 1.6, mb: 2, fontWeight: 500 }}>
              {digest.executiveSummary}
            </Typography>

            <Grid container spacing={2}>
              {digest.recurringThemes.length > 0 && (
                <Grid size={{ xs: 12, md: 6 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', display: 'block', mb: 0.75, textTransform: 'uppercase' }}>
                    Recurring Themes &amp; Quotes
                  </Typography>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    {digest.recurringThemes.map((t, i) => (
                      <Box
                        key={i}
                        sx={{
                          p: 1.25,
                          borderRadius: 1.75,
                          border: `1px solid ${alpha('#a855f7', 0.25)}`,
                          bgcolor: isDark ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.75)',
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.35 }}>
                          <Typography variant="caption" sx={{ fontWeight: 800 }}>
                            {t.theme}
                          </Typography>
                          <Chip size="small" label={`${t.count}x`} sx={{ height: 18, fontSize: '0.65rem', fontWeight: 800 }} />
                        </Box>
                        {t.quote && (
                          <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', display: 'block' }}>
                            &ldquo;{t.quote}&rdquo;
                          </Typography>
                        )}
                      </Box>
                    ))}
                  </Box>
                </Grid>
              )}

              <Grid size={{ xs: 12, md: 6 }}>
                {digest.goldenLessons.length > 0 && (
                  <Box sx={{ mb: 1.75 }}>
                    <Typography variant="caption" sx={{ fontWeight: 800, color: '#f59e0b', display: 'block', mb: 0.75, textTransform: 'uppercase' }}>
                      Golden Lessons Distilled
                    </Typography>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.6 }}>
                      {digest.goldenLessons.map((lesson, i) => (
                        <Typography key={i} variant="caption" sx={{ display: 'block', lineHeight: 1.45 }}>
                          • {lesson}
                        </Typography>
                      ))}
                    </Box>
                  </Box>
                )}

                {digest.actionableRules.length > 0 && (
                  <Box>
                    <Typography variant="caption" sx={{ fontWeight: 800, color: '#10b981', display: 'block', mb: 0.75, textTransform: 'uppercase' }}>
                      Promote to Pre-Trade Checklist
                    </Typography>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                      {digest.actionableRules.map((rule, i) => {
                        const added = Boolean(promotedRuleLabels[rule.label]);
                        return (
                          <Box
                            key={i}
                            sx={{
                              p: 1,
                              borderRadius: 1.5,
                              border: `1px solid ${alpha('#10b981', 0.3)}`,
                              bgcolor: isDark ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.06)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 1,
                            }}
                          >
                            <Box sx={{ minWidth: 0 }}>
                              <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>
                                {rule.label}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.67rem' }}>
                                {rule.category}{rule.reason ? ` · ${rule.reason}` : ''}
                              </Typography>
                            </Box>
                            <Button
                              size="small"
                              variant={added ? 'outlined' : 'contained'}
                              color="success"
                              disabled={added}
                              startIcon={<AddTaskRounded sx={{ fontSize: 14 }} />}
                              onClick={() => handlePromoteRule(rule)}
                              sx={{ flexShrink: 0, textTransform: 'none', fontWeight: 800, fontSize: '0.7rem', py: 0.35 }}
                            >
                              {added ? 'Added' : '+ Checklist'}
                            </Button>
                          </Box>
                        );
                      })}
                    </Box>
                  </Box>
                )}
              </Grid>
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* KPI Summary Strip */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid size={{ xs: 6, sm: 3 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
            <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
                <GraphicEqRounded sx={{ fontSize: 16, color: '#a855f7' }} />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  TOTAL VOICE NOTES
                </Typography>
              </Box>
              <Typography variant="h5" sx={{ fontWeight: 900 }}>
                {summary?.totalCount ?? 0}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {summary?.winCount ?? 0} wins · {summary?.lossCount ?? 0} losses · {summary?.dailyCount ?? 0} daily
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 6, sm: 3 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
            <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
                <PsychologyRounded sx={{ fontSize: 16, color: '#10b981' }} />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  TOP EMOTIONAL TONE
                </Typography>
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 900, color: '#10b981' }}>
                {summary?.topEmotion || '—'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {summary?.emotionBreakdown?.[0]
                  ? `${summary.emotionBreakdown[0].count} note(s) tagged`
                  : 'Record reflections to track'}
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 6, sm: 3 }}>
          <Card
            variant="outlined"
            onClick={() => {
              setPinnedOnly((p) => !p);
              setPage(1);
            }}
            sx={{
              borderRadius: 2.5,
              cursor: 'pointer',
              borderColor: pinnedOnly ? '#f59e0b' : undefined,
              backgroundColor: pinnedOnly ? alpha('#f59e0b', 0.06) : undefined,
            }}
          >
            <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
                <StarRounded sx={{ fontSize: 16, color: '#f59e0b' }} />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  GOLDEN LESSONS
                </Typography>
              </Box>
              <Typography variant="h5" sx={{ fontWeight: 900, color: '#f59e0b' }}>
                {summary?.pinnedCount ?? 0}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Click to {pinnedOnly ? 'show all' : 'filter pinned'}
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 6, sm: 3 }}>
          <Card
            variant="outlined"
            onClick={() => {
              setNeedsReviewOnly((n) => !n);
              setPage(1);
            }}
            sx={{
              borderRadius: 2.5,
              cursor: 'pointer',
              borderColor: needsReviewOnly ? '#ef4444' : undefined,
              backgroundColor: needsReviewOnly ? alpha('#ef4444', 0.06) : undefined,
            }}
          >
            <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
                <WarningAmberRounded sx={{ fontSize: 16, color: '#f59e0b' }} />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  NEEDS ATTENTION
                </Typography>
              </Box>
              <Typography variant="h5" sx={{ fontWeight: 900 }}>
                {(summary?.failedTranscriptionCount ?? 0) + (summary?.unlinkedCount ?? 0)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {summary?.failedTranscriptionCount ?? 0} retry AI · {summary?.unlinkedCount ?? 0} unlinked
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Search & Multi-Facet Filter Bar */}
      <Card variant="outlined" sx={{ borderRadius: 2.5, mb: 2.5 }}>
        <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
            <DateRangeFilter />

            <TextField
              size="small"
              placeholder="Search transcripts, lessons, symbols, mistakes..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              sx={{ minWidth: 240, flex: 1.5 }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRounded sx={{ fontSize: 18, color: 'text.secondary' }} />
                    </InputAdornment>
                  ),
                },
              }}
            />

            <FormControl size="small" sx={{ minWidth: 135 }}>
              <InputLabel>Outcome</InputLabel>
              <Select
                label="Outcome"
                value={outcomeFilter}
                onChange={(e) => {
                  setOutcomeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <MenuItem value="">All</MenuItem>
                <MenuItem value="EOD_BRIEF">🌙 EOD Closing Briefs</MenuItem>
                <MenuItem value="WIN">Winning Trades</MenuItem>
                <MenuItem value="LOSS">Losing Trades</MenuItem>
                <MenuItem value="OPEN">Open Trades</MenuItem>
                <MenuItem value="UNLINKED">Unlinked / Daily</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 135 }}>
              <InputLabel>Emotion</InputLabel>
              <Select
                label="Emotion"
                value={emotionFilter}
                onChange={(e) => {
                  setEmotionFilter(e.target.value);
                  setPage(1);
                }}
              >
                <MenuItem value="">All Emotions</MenuItem>
                {EMOTIONS.map((e) => (
                  <MenuItem key={e} value={e}>
                    {e}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 130 }}>
              <InputLabel>Source</InputLabel>
              <Select
                label="Source"
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value);
                  setPage(1);
                }}
              >
                <MenuItem value="">All Sources</MenuItem>
                <MenuItem value="TELEGRAM">Telegram</MenuItem>
                <MenuItem value="WEB_MIC">Web Mic</MenuItem>
                <MenuItem value="UPLOAD">File Upload</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 130 }}>
              <InputLabel>Phase</InputLabel>
              <Select
                label="Phase"
                value={phaseFilter}
                onChange={(e) => {
                  setPhaseFilter(e.target.value);
                  setPage(1);
                }}
              >
                <MenuItem value="">All Phases</MenuItem>
                <MenuItem value="EOD_BRIEF">🌙 EOD Closing Brief</MenuItem>
                <MenuItem value="PRE_TRADE">Pre-Trade</MenuItem>
                <MenuItem value="IN_TRADE">In-Trade</MenuItem>
                <MenuItem value="POST_TRADE">Post-Trade</MenuItem>
                <MenuItem value="DAILY">Daily Note</MenuItem>
              </Select>
            </FormControl>

            {hasFilters && (
              <Button
                size="small"
                color="inherit"
                startIcon={<FilterAltOffRounded />}
                onClick={clearFilters}
                sx={{ textTransform: 'none', fontWeight: 700 }}
              >
                Reset
              </Button>
            )}
          </Box>
        </CardContent>
      </Card>

      {/* Voice Notes Feed */}
      {isLoading ? (
        <Box sx={{ py: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
          <CircularProgress sx={{ color: '#a855f7' }} />
          <Typography variant="caption" color="text.secondary">
            Loading Voice Vault...
          </Typography>
        </Box>
      ) : voiceNotes.length === 0 ? (
        <Card
          variant="outlined"
          sx={{
            borderRadius: 3,
            p: 5,
            textAlign: 'center',
            borderStyle: 'dashed',
            backgroundColor: isDark ? 'rgba(168, 85, 247, 0.03)' : 'rgba(147, 51, 234, 0.02)',
          }}
        >
          <MicRounded sx={{ fontSize: 44, color: '#a855f7', opacity: 0.7, mb: 1 }} />
          <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
            {hasFilters ? 'No voice notes match your filters' : 'Your Voice Vault is ready'}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 520, mx: 'auto', mb: 2 }}>
            {hasFilters
              ? 'Try clearing one or more filters or expanding the date range.'
              : 'Capture 30-second post-trade thoughts or end-of-day debriefs from your browser mic or Telegram (/eod). SetupMint transcribes your audio, extracts key mistakes & lessons, and auto-fills your Daily Journal.'}
          </Typography>
          {!hasFilters && (
            <Box sx={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 1, mb: 2.5 }}>
              <Chip size="small" variant="outlined" label="1. Record via Mic or Telegram /eod" sx={{ fontWeight: 600 }} />
              <Chip size="small" variant="outlined" label="2. AI Transcribes & Tags Lessons" sx={{ fontWeight: 600 }} />
              <Chip size="small" variant="outlined" label="3. Auto-Fills Daily Journal & Weekly Reel" sx={{ fontWeight: 600 }} />
            </Box>
          )}
          {hasFilters ? (
            <Button variant="outlined" onClick={clearFilters}>
              Reset Filters
            </Button>
          ) : !caps.isArchived ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 1.25 }}>
              <VoiceRecorderButton
                accountId={selectedAccountId && selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
                allowTradePicker
                recentTrades={recentTrades}
                buttonLabel="Record First Voice Note"
                onCreated={invalidateAll}
              />
              {!caps.isDemo && (
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => navigate('/settings?tab=telegram')}
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
                >
                  Connect Telegram /eod
                </Button>
              )}
            </Box>
          ) : null}
        </Card>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          {voiceNotes.map((vn, idx) => (
            <VoiceNoteCard
              key={vn.id}
              voiceNote={vn}
              isActiveReel={reelIndex === idx}
              onReelEnded={reelIndex === idx ? handleReelAdvance : undefined}
              onUpdate={caps.isArchived ? undefined : handleUpdate}
              onRetryTranscribe={caps.isArchived ? undefined : handleRetryTranscribe}
              onOpenRelink={
                caps.isArchived
                  ? undefined
                  : (note) => {
                      setRelinkTarget(note);
                      setRelinkTradeId(note.tradeId || '');
                    }
              }
              onDelete={caps.isArchived ? undefined : handleDelete}
            />
          ))}

          {pagination && pagination.totalPages > 1 && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
              <Pagination
                count={pagination.totalPages}
                page={page}
                onChange={(_, p) => {
                  setPage(p);
                  setReelIndex(null);
                }}
                color="primary"
              />
            </Box>
          )}
        </Box>
      )}

      {/* Link / Reassign Trade Modal */}
      <Dialog open={Boolean(relinkTarget)} onClose={() => setRelinkTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 800 }}>
          <LinkRounded sx={{ color: '#a855f7' }} />
          Link or Reassign Trade
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Choose which trade this voice note belongs to, or unlink it to keep it as a standalone daily reflection.
          </Typography>
          <FormControl fullWidth size="small">
            <InputLabel>Target Trade</InputLabel>
            <Select
              label="Target Trade"
              value={relinkTradeId}
              onChange={(e) => setRelinkTradeId(e.target.value)}
            >
              <MenuItem value="">Unlinked (Standalone Daily Note)</MenuItem>
              {recentTrades.map((t: any) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.symbol} · {t.direction} {t.tradeDate ? `(${t.tradeDate})` : ''}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRelinkTarget(null)} disabled={isRelinking}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleConfirmRelink} disabled={isRelinking}>
            {isRelinking ? 'Updating...' : 'Save Link'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
