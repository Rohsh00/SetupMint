import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import MicRounded from '@mui/icons-material/MicRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import RadioButtonUncheckedRounded from '@mui/icons-material/RadioButtonUncheckedRounded';
import FlagRounded from '@mui/icons-material/FlagRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import TaskAltRounded from '@mui/icons-material/TaskAltRounded';
import type { IVoiceNote, VoiceNotePhase } from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';
import { VoiceNoteCard } from './VoiceNoteCard.js';
import { VoiceRecorderButton } from './VoiceRecorderButton.js';

interface TradeVoiceReflectionsSectionProps {
  tradeId: string;
  accountId?: string;
  symbol: string;
  direction: string;
  status: string;
  readOnly?: boolean;
}

interface StageConfig {
  phase: Extract<VoiceNotePhase, 'PRE_TRADE' | 'IN_TRADE' | 'POST_TRADE'>;
  step: number;
  label: string;
  shortLabel: string;
  subtitle: string;
  emptyPrompt: string;
  buttonLabel: string;
  tone: 'blue' | 'amber' | 'emerald';
  accent: string;
  icon: React.ReactNode;
}

const TRADE_VOICE_STAGES: StageConfig[] = [
  {
    phase: 'PRE_TRADE',
    step: 1,
    label: 'Before Trade',
    shortLabel: 'Before',
    subtitle: 'Setup thesis, entry trigger, stop-loss invalidation & pre-entry mindset',
    emptyPrompt: 'No Before-Trade thesis recorded yet. Capture your plan before entry (or via Telegram /pre).',
    buttonLabel: 'Record Before',
    tone: 'blue',
    accent: '#2563eb',
    icon: <FlagRounded sx={{ fontSize: 16 }} />,
  },
  {
    phase: 'IN_TRADE',
    step: 2,
    label: 'During Trade',
    shortLabel: 'During',
    subtitle: 'Live emotions, urge to move SL/exit early & real-time plan adherence',
    emptyPrompt: 'No During-Trade live thoughts recorded yet.',
    buttonLabel: 'Record During',
    tone: 'amber',
    accent: '#d97706',
    icon: <BoltRounded sx={{ fontSize: 16 }} />,
  },
  {
    phase: 'POST_TRADE',
    step: 3,
    label: 'After Trade',
    shortLabel: 'After',
    subtitle: 'Execution review, rule adherence, mistakes & key lesson learned',
    emptyPrompt: 'No After-Trade closing review recorded yet.',
    buttonLabel: 'Record After',
    tone: 'emerald',
    accent: '#059669',
    icon: <TaskAltRounded sx={{ fontSize: 16 }} />,
  },
];

export function TradeVoiceReflectionsSection({
  tradeId,
  accountId,
  symbol,
  direction,
  status,
  readOnly = false,
}: TradeVoiceReflectionsSectionProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();

  const [relinkTarget, setRelinkTarget] = useState<IVoiceNote | null>(null);
  const [relinkTradeId, setRelinkTradeId] = useState<string>('');
  const [isRelinking, setIsRelinking] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['trade-voice-notes', tradeId],
    queryFn: () => api.voiceNotes.list({ tradeId, limit: 50 }),
    enabled: Boolean(tradeId),
  });

  const { data: recentTradesData } = useQuery({
    queryKey: ['recent-trades-for-voice-relink', accountId || 'ALL'],
    queryFn: () => api.trades.list({ limit: 40, sortBy: 'entryTime', sortOrder: 'desc' }),
    enabled: Boolean(relinkTarget),
  });
  const recentTrades: any[] = recentTradesData?.data || [];

  const voiceNotes: IVoiceNote[] = data?.voiceNotes || [];

  const notesByPhase: Record<'PRE_TRADE' | 'IN_TRADE' | 'POST_TRADE', IVoiceNote[]> = {
    PRE_TRADE: [],
    IN_TRADE: [],
    POST_TRADE: [],
  };
  const otherNotes: IVoiceNote[] = [];

  for (const vn of voiceNotes) {
    if (vn.recordedPhase === 'PRE_TRADE') notesByPhase.PRE_TRADE.push(vn);
    else if (vn.recordedPhase === 'IN_TRADE') notesByPhase.IN_TRADE.push(vn);
    else if (vn.recordedPhase === 'POST_TRADE') notesByPhase.POST_TRADE.push(vn);
    else otherNotes.push(vn);
  }

  const completedStagesCount = TRADE_VOICE_STAGES.filter((s) => notesByPhase[s.phase].length > 0).length;

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['trade-voice-notes', tradeId] });
    queryClient.invalidateQueries({ queryKey: ['trade', tradeId] });
    queryClient.invalidateQueries({ queryKey: ['voice-notes'] });
    queryClient.invalidateQueries({ queryKey: ['trades'] });
  };

  const handleUpdate = async (id: string, patch: any) => {
    try {
      await api.voiceNotes.update(id, patch);
      toast.success(patch?.autoRephrase ? '✨ Voice reflection polished & synced to trade.' : 'Voice reflection updated & synced.');
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update voice reflection.');
    }
  };

  const handleRelinkSave = async () => {
    if (!relinkTarget || isRelinking) return;
    setIsRelinking(true);
    try {
      await api.voiceNotes.update(relinkTarget.id, { tradeId: relinkTradeId || null });
      toast.success(relinkTradeId ? 'Voice note moved to selected trade.' : 'Voice note unlinked to Daily Note.');
      setRelinkTarget(null);
      setRelinkTradeId('');
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to reassign voice note.');
    } finally {
      setIsRelinking(false);
    }
  };

  const handleRetryTranscribe = async (id: string) => {
    try {
      const updated = await api.voiceNotes.retryTranscribe(id);
      if (updated.transcriptionStatus === 'COMPLETED') {
        toast.success('🎙️ AI transcription completed!');
      } else {
        toast.warning(updated.transcriptionError || 'Transcription still unavailable. Please check Gemini API key in Settings.');
      }
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Retry transcription failed.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this voice note permanently?')) return;
    try {
      await api.voiceNotes.delete(id);
      toast.success('Voice note deleted.');
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete voice note.');
    }
  };

  const tradeLabel = `${symbol} ${direction}`;

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2.5,
        borderColor: voiceNotes.length > 0 ? alpha('#a855f7', 0.35) : muiTheme.palette.divider,
        backgroundColor: muiTheme.palette.background.paper,
      }}
    >
      <CardContent sx={{ p: 2 }}>
        {/* Header + 3-Stage Completion Indicator */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1.25,
            mb: 1.75,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box
              sx={{
                width: 32,
                height: 32,
                borderRadius: 1.75,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: alpha('#a855f7', 0.14),
                color: '#a855f7',
              }}
            >
              <MicRounded sx={{ fontSize: 18 }} />
            </Box>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  3-Stage Trade Voice Reflections
                </Typography>
                <Chip
                  size="small"
                  label={`${completedStagesCount}/3 Stages`}
                  sx={{
                    height: 20,
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    backgroundColor:
                      completedStagesCount === 3
                        ? alpha('#059669', 0.16)
                        : completedStagesCount > 0
                        ? alpha('#a855f7', 0.16)
                        : alpha(muiTheme.palette.text.secondary, 0.1),
                    color:
                      completedStagesCount === 3
                        ? isDark
                          ? '#6ee7b7'
                          : '#047857'
                        : completedStagesCount > 0
                        ? isDark
                          ? '#d8b4fe'
                          : '#6b21a8'
                        : muiTheme.palette.text.secondary,
                  }}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Record Before, During &amp; After states on this trade — AI maps each phase to emotionBefore / During / After
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            {/* Compact 3-pill stage tracker */}
            {TRADE_VOICE_STAGES.map((stage) => {
              const count = notesByPhase[stage.phase].length;
              const done = count > 0;
              return (
                <Chip
                  key={stage.phase}
                  size="small"
                  icon={
                    done ? (
                      <CheckCircleRounded sx={{ fontSize: 14, color: `${stage.accent} !important` }} />
                    ) : (
                      <RadioButtonUncheckedRounded sx={{ fontSize: 14, opacity: 0.5 }} />
                    )
                  }
                  label={done ? `${stage.shortLabel} (${count})` : stage.shortLabel}
                  sx={{
                    height: 22,
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    backgroundColor: done ? alpha(stage.accent, isDark ? 0.18 : 0.1) : 'transparent',
                    border: `1px solid ${done ? alpha(stage.accent, 0.4) : muiTheme.palette.divider}`,
                    color: done ? (isDark ? '#fff' : stage.accent) : muiTheme.palette.text.secondary,
                  }}
                />
              );
            })}

            <Button
              component={RouterLink}
              to="/voice-notes"
              size="small"
              variant="text"
              endIcon={<OpenInNewRounded sx={{ fontSize: 14 }} />}
              sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', color: '#a855f7', ml: 0.5 }}
            >
              Voice Vault
            </Button>
          </Box>
        </Box>

        {isLoading ? (
          <Box sx={{ py: 3, display: 'flex', justifyContent: 'center' }}>
            <CircularProgress size={22} sx={{ color: '#a855f7' }} />
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {TRADE_VOICE_STAGES.map((stage) => {
              const stageNotes = notesByPhase[stage.phase];
              const hasNotes = stageNotes.length > 0;
              const isHighlightedCurrent =
                (status === 'OPEN' && stage.phase === 'IN_TRADE') ||
                (status === 'CLOSED' && stage.phase === 'POST_TRADE' && !hasNotes);

              return (
                <Box
                  key={stage.phase}
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    border: `1px solid ${
                      hasNotes
                        ? alpha(stage.accent, 0.35)
                        : isHighlightedCurrent
                        ? alpha(stage.accent, 0.28)
                        : muiTheme.palette.divider
                    }`,
                    backgroundColor: hasNotes
                      ? alpha(stage.accent, isDark ? 0.06 : 0.025)
                      : isDark
                      ? 'rgba(255,255,255,0.012)'
                      : 'rgba(0,0,0,0.012)',
                  }}
                >
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 1,
                      mb: hasNotes ? 1.25 : 0.75,
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box
                        sx={{
                          width: 26,
                          height: 26,
                          borderRadius: 1.25,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: alpha(stage.accent, 0.14),
                          color: stage.accent,
                        }}
                      >
                        {stage.icon}
                      </Box>
                      <Box>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Typography variant="body2" sx={{ fontWeight: 800, fontSize: '0.84rem' }}>
                            {stage.step}. {stage.label}
                          </Typography>
                          {hasNotes && (
                            <Chip
                              size="small"
                              label={`${stageNotes.length} ${stageNotes.length === 1 ? 'note' : 'notes'}`}
                              sx={{
                                height: 18,
                                fontSize: '0.65rem',
                                fontWeight: 800,
                                backgroundColor: alpha(stage.accent, 0.16),
                                color: stage.accent,
                              }}
                            />
                          )}
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>
                          {stage.subtitle}
                        </Typography>
                      </Box>
                    </Box>

                    {!readOnly && (
                      <VoiceRecorderButton
                        tradeId={tradeId}
                        accountId={accountId}
                        defaultPhase={stage.phase}
                        defaultTitle={`${stage.label} — ${symbol}`}
                        tradeLabel={tradeLabel}
                        variant="compact"
                        buttonVariant={hasNotes ? 'outlined' : 'contained'}
                        tone={stage.tone}
                        buttonLabel={hasNotes ? `Add ${stage.shortLabel}` : stage.buttonLabel}
                        onCreated={invalidateAll}
                      />
                    )}
                  </Box>

                  {hasNotes ? (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                      {stageNotes.map((vn) => (
                        <VoiceNoteCard
                          key={vn.id}
                          voiceNote={vn}
                          compact
                          hideTradeChip
                          onUpdate={readOnly ? undefined : handleUpdate}
                          onRetryTranscribe={readOnly ? undefined : handleRetryTranscribe}
                          onOpenRelink={
                            readOnly
                              ? undefined
                              : (note) => {
                                  setRelinkTarget(note);
                                  setRelinkTradeId(note.tradeId || tradeId);
                                }
                          }
                          onDelete={readOnly ? undefined : handleDelete}
                        />
                      ))}
                    </Box>
                  ) : (
                    <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic', pl: 0.5 }}>
                      {stage.emptyPrompt}
                    </Typography>
                  )}
                </Box>
              );
            })}

            {otherNotes.length > 0 && (
              <Box
                sx={{
                  p: 1.5,
                  borderRadius: 2,
                  border: `1px solid ${muiTheme.palette.divider}`,
                }}
              >
                <Typography variant="caption" sx={{ fontWeight: 800, display: 'block', mb: 1, color: 'text.secondary' }}>
                  Other Attached Voice Notes ({otherNotes.length})
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                  {otherNotes.map((vn) => (
                    <VoiceNoteCard
                      key={vn.id}
                      voiceNote={vn}
                      compact
                      hideTradeChip
                      onUpdate={readOnly ? undefined : handleUpdate}
                      onRetryTranscribe={readOnly ? undefined : handleRetryTranscribe}
                      onOpenRelink={
                        readOnly
                          ? undefined
                          : (note) => {
                              setRelinkTarget(note);
                              setRelinkTradeId(note.tradeId || tradeId);
                            }
                      }
                      onDelete={readOnly ? undefined : handleDelete}
                    />
                  ))}
                </Box>
              </Box>
            )}
          </Box>
        )}
      </CardContent>

      {/* Re-link / Move Voice Note to Another Trade Dialog */}
      <Dialog open={Boolean(relinkTarget)} onClose={() => !isRelinking && setRelinkTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800, fontSize: '1rem' }}>Reassign Voice Note to Trade</DialogTitle>
        <DialogContent sx={{ pt: '12px !important' }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
            Move this recording to another trade (or unlink it as a standalone daily note) if it attached to the wrong trade.
          </Typography>
          <FormControl fullWidth size="small">
            <InputLabel>Target Trade</InputLabel>
            <Select
              label="Target Trade"
              value={relinkTradeId}
              onChange={(e) => setRelinkTradeId(String(e.target.value))}
            >
              <MenuItem value="">Unlink (Standalone Daily Note)</MenuItem>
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
          <Button variant="contained" onClick={handleRelinkSave} disabled={isRelinking}>
            {isRelinking ? 'Moving...' : 'Save Link'}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
