import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import Checkbox from '@mui/material/Checkbox';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import StarBorderRounded from '@mui/icons-material/StarBorderRounded';
import VolumeUpRounded from '@mui/icons-material/VolumeUpRounded';
import EditNoteRounded from '@mui/icons-material/EditNoteRounded';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';
import EditRounded from '@mui/icons-material/EditRounded';
import CheckRounded from '@mui/icons-material/CheckRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import LinkRounded from '@mui/icons-material/LinkRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import TelegramIcon from '@mui/icons-material/Telegram';
import MicRounded from '@mui/icons-material/MicRounded';
import UploadFileRounded from '@mui/icons-material/UploadFileRounded';
import TipsAndUpdatesRounded from '@mui/icons-material/TipsAndUpdatesRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import NightsStayRounded from '@mui/icons-material/NightsStayRounded';
import FlagRounded from '@mui/icons-material/FlagRounded';
import type { IVoiceNote, VoiceNotePhase } from '@tradevault/shared';
import { VoiceAudioPlayer } from './VoiceAudioPlayer.js';
import { formatCurrency } from '../../lib/utils.js';

interface VoiceNoteCardProps {
  voiceNote: IVoiceNote;
  compact?: boolean;
  hideTradeChip?: boolean;
  isActiveReel?: boolean;
  onReelEnded?: () => void;
  onUpdate?: (
    id: string,
    patch: {
      title?: string;
      transcript?: string;
      lessonsLearned?: string;
      nextDayPlan?: string;
      marketConditions?: string;
      marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
      emotionalState?: string;
      disciplineScore?: number;
      identifiedMistakes?: string[];
      recordedPhase?: VoiceNotePhase;
      isPinned?: boolean;
      autoRephrase?: boolean;
    }
  ) => Promise<void>;
  onRetryTranscribe?: (id: string) => Promise<void>;
  onOpenRelink?: (voiceNote: IVoiceNote) => void;
  onDelete?: (id: string) => Promise<void>;
}

const EMOTION_COLORS: Record<string, string> = {
  DISCIPLINED: '#10b981',
  CONFIDENT: '#3b82f6',
  CALM: '#06b6d4',
  FEARFUL: '#f59e0b',
  FRUSTRATED: '#f97316',
  GREEDY: '#eab308',
  TILTED: '#ef4444',
};

const PHASE_LABELS: Record<string, string> = {
  EOD_BRIEF: '🌙 EOD Brief',
  PRE_TRADE: 'Pre-Trade',
  IN_TRADE: 'In-Trade',
  POST_TRADE: 'Post-Trade',
  DAILY: 'Daily Note',
};

const COMMON_MISTAKE_PRESETS = [
  'DID_NOT_BOOK_PROFIT',
  'ROUND_TRIP_GIVEBACK',
  'FAILED_TO_TRAIL_SL',
  'HELD_TOO_LONG',
  'EXITED_EARLY',
  'MOVED_STOP_LOSS',
  'FOMO_ENTRY',
  'REVENGE_TRADE',
  'OVERSIZED',
  'CHASED_ENTRY',
  'WIDER_STOP',
  'NO_STOP_LOSS',
  'OVERTRADING',
];

export function VoiceNoteCard({
  voiceNote,
  compact = false,
  hideTradeChip = false,
  isActiveReel = false,
  onReelEnded,
  onUpdate,
  onRetryTranscribe,
  onOpenRelink,
  onDelete,
}: VoiceNoteCardProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(voiceNote.title || '');
  const [editTranscript, setEditTranscript] = useState(voiceNote.transcript || '');
  const [editLesson, setEditLesson] = useState(voiceNote.lessonsLearned || '');
  const [editNextDayPlan, setEditNextDayPlan] = useState(voiceNote.nextDayPlan || '');
  const [editMarketConditions, setEditMarketConditions] = useState(voiceNote.marketConditions || '');
  const [editMarketBias, setEditMarketBias] = useState<'BULLISH' | 'BEARISH' | 'NEUTRAL' | ''>(
    voiceNote.marketBias || ''
  );
  const [editEmotion, setEditEmotion] = useState(voiceNote.emotionalState || 'DISCIPLINED');
  const [editDisciplineScore, setEditDisciplineScore] = useState<number>(voiceNote.disciplineScore || 4);
  const [editMistakes, setEditMistakes] = useState<string[]>(voiceNote.identifiedMistakes || []);
  const [customMistakeInput, setCustomMistakeInput] = useState('');
  const [editPhase, setEditPhase] = useState<VoiceNotePhase>(voiceNote.recordedPhase || 'POST_TRADE');
  const [autoRephraseOnSave, setAutoRephraseOnSave] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [synthesizedAudioReady, setSynthesizedAudioReady] = useState(false);
  const hasPlayableAudio =
    synthesizedAudioReady ||
    !voiceNote.mimeType ||
    voiceNote.mimeType.toLowerCase().startsWith('audio/') ||
    voiceNote.mimeType.toLowerCase() === 'video/webm';

  const handleSynthesizeVoice = async () => {
    if (isSynthesizingVoice) return;
    setIsSynthesizingVoice(true);
    try {
      const updated = await api.voiceNotes.synthesizeVoice(voiceNote.id);
      setSynthesizedAudioReady(true);
      toast.success('🔊 Converted written note to playable voice audio!');
      if (onUpdate) {
        await onUpdate(voiceNote.id, { transcript: updated.transcript });
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to convert text to voice.');
    } finally {
      setIsSynthesizingVoice(false);
    }
  };
  const [isPolishing, setIsPolishing] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  const isEodBrief = voiceNote.recordedPhase === 'EOD_BRIEF';
  const emotionColor = EMOTION_COLORS[(voiceNote.emotionalState || '').toUpperCase()] || '#a855f7';
  const needsRetry =
    voiceNote.transcriptionStatus === 'FAILED' ||
    voiceNote.transcript === 'Voice reflection recorded.';

  const addMistakeTag = (raw: string) => {
    const clean = raw.trim().toUpperCase().replace(/\s+/g, '_');
    if (!clean) return;
    setEditMistakes((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomMistakeInput('');
  };

  const handleSaveEdit = async () => {
    if (!onUpdate) return;
    setIsBusy(true);
    try {
      await onUpdate(voiceNote.id, {
        title: editTitle,
        transcript: editTranscript,
        lessonsLearned: editLesson,
        ...(isEodBrief || editPhase === 'EOD_BRIEF'
          ? {
              nextDayPlan: editNextDayPlan,
              marketConditions: editMarketConditions,
              ...(editMarketBias ? { marketBias: editMarketBias } : {}),
            }
          : {}),
        emotionalState: editEmotion,
        disciplineScore: editDisciplineScore,
        identifiedMistakes: editMistakes,
        recordedPhase: editPhase,
        autoRephrase: autoRephraseOnSave,
      });
      setIsEditing(false);
    } finally {
      setIsBusy(false);
    }
  };

  const handleQuickPolish = async () => {
    if (!onUpdate || isPolishing || needsRetry) return;
    setIsPolishing(true);
    try {
      await onUpdate(voiceNote.id, {
        transcript: voiceNote.transcript,
        lessonsLearned: voiceNote.lessonsLearned,
        ...(isEodBrief ? { nextDayPlan: voiceNote.nextDayPlan } : {}),
        autoRephrase: true,
      });
    } finally {
      setIsPolishing(false);
    }
  };

  const handleTogglePin = async () => {
    if (!onUpdate) return;
    setIsBusy(true);
    try {
      await onUpdate(voiceNote.id, { isPinned: !voiceNote.isPinned });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRetry = async () => {
    if (!onRetryTranscribe || isRetrying) return;
    setIsRetrying(true);
    try {
      await onRetryTranscribe(voiceNote.id);
    } finally {
      setIsRetrying(false);
    }
  };

  const formattedDate = new Date(voiceNote.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  const trade = voiceNote.trade;
  const pnlPositive = typeof trade?.netPnL === 'number' ? trade.netPnL >= 0 : null;

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2.5,
        borderColor: isActiveReel
          ? '#a855f7'
          : isEodBrief
          ? alpha('#6366f1', 0.5)
          : voiceNote.isPinned
          ? alpha('#f59e0b', 0.45)
          : muiTheme.palette.divider,
        boxShadow: isActiveReel ? `0 0 0 2px ${alpha('#a855f7', 0.35)}` : 'none',
        backgroundColor: isDark
          ? isEodBrief
            ? alpha('#6366f1', 0.06)
            : voiceNote.isPinned
            ? alpha('#f59e0b', 0.04)
            : muiTheme.palette.background.paper
          : isEodBrief
          ? alpha('#6366f1', 0.035)
          : voiceNote.isPinned
          ? alpha('#f59e0b', 0.03)
          : muiTheme.palette.background.paper,
        transition: 'border-color 0.2s, box-shadow 0.2s',
      }}
    >
      <CardContent sx={{ p: compact ? 1.5 : 2, '&:last-child': { pb: compact ? 1.5 : 2 } }}>
        {/* Header Row: Trade Context + Metadata Badges + Actions */}
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1, mb: 1.25, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            {isEodBrief ? (
              <>
                <Chip
                  component={RouterLink}
                  to="/journal"
                  clickable
                  size="small"
                  icon={<NightsStayRounded sx={{ fontSize: '14px !important', color: '#818cf8 !important' }} />}
                  label={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.7 }}>
                      <span style={{ fontWeight: 900 }}>EOD BRIEF · {voiceNote.journalDate}</span>
                      {voiceNote.eodSummary && (
                        <>
                          <span style={{ opacity: 0.85 }}>
                            {voiceNote.eodSummary.tradesCount}T ({voiceNote.eodSummary.winCount}W/{voiceNote.eodSummary.lossCount}L)
                          </span>
                          {Object.entries(voiceNote.eodSummary.byCurrency || {}).map(([curr, amt]) => (
                            <span
                              key={curr}
                              style={{
                                fontWeight: 800,
                                color: amt >= 0 ? '#10b981' : '#ef4444',
                              }}
                            >
                              {amt >= 0 ? '+' : ''}
                              {formatCurrency(amt, curr)}
                            </span>
                          ))}
                          {voiceNote.eodSummary.tradesCount > 0 && (
                            <span style={{ opacity: 0.85 }}>
                              ({voiceNote.eodSummary.totalR >= 0 ? '+' : ''}
                              {voiceNote.eodSummary.totalR.toFixed(2)}R)
                            </span>
                          )}
                        </>
                      )}
                    </Box>
                  }
                  sx={{
                    height: 25,
                    fontSize: '0.72rem',
                    backgroundColor: isDark ? alpha('#6366f1', 0.2) : alpha('#4f46e5', 0.1),
                    color: isDark ? '#e0e7ff' : '#312e81',
                    border: `1px solid ${alpha('#6366f1', 0.45)}`,
                  }}
                />
              </>
            ) : !hideTradeChip && trade ? (
              <Chip
                component={RouterLink}
                to={`/trades/${trade.id}`}
                clickable
                size="small"
                icon={<OpenInNewRounded sx={{ fontSize: '13px !important' }} />}
                label={
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                    <span style={{ fontWeight: 800 }}>{trade.symbol}</span>
                    <span style={{ opacity: 0.8 }}>{trade.direction}</span>
                    {typeof trade.netPnL === 'number' && (
                      <span
                        style={{
                          fontWeight: 800,
                          color: pnlPositive ? '#10b981' : '#ef4444',
                        }}
                      >
                        {pnlPositive ? '+' : ''}
                        {formatCurrency(trade.netPnL, trade.currency || 'USD')}
                      </span>
                    )}
                    {typeof trade.realizedRMultiple === 'number' && (
                      <span style={{ opacity: 0.85 }}>
                        ({trade.realizedRMultiple >= 0 ? '+' : ''}
                        {trade.realizedRMultiple.toFixed(2)}R)
                      </span>
                    )}
                  </Box>
                }
                sx={{
                  height: 24,
                  fontSize: '0.72rem',
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                  border: `1px solid ${muiTheme.palette.divider}`,
                }}
              />
            ) : !hideTradeChip ? (
              <Chip
                size="small"
                label="Unlinked / Daily Note"
                sx={{
                  height: 22,
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  backgroundColor: alpha('#64748b', 0.14),
                  color: 'text.secondary',
                }}
              />
            ) : null}

            <Chip
              size="small"
              icon={
                voiceNote.source === 'TELEGRAM' ? (
                  <TelegramIcon sx={{ fontSize: '13px !important' }} />
                ) : voiceNote.source === 'UPLOAD' ? (
                  <UploadFileRounded sx={{ fontSize: '13px !important' }} />
                ) : voiceNote.source === 'TEXT_NOTE' ? (
                  <EditNoteRounded sx={{ fontSize: '14px !important' }} />
                ) : voiceNote.source === 'TEXT_TO_VOICE' ? (
                  <VolumeUpRounded sx={{ fontSize: '13px !important' }} />
                ) : (
                  <MicRounded sx={{ fontSize: '13px !important' }} />
                )
              }
              label={PHASE_LABELS[voiceNote.recordedPhase] || 'Post-Trade'}
              sx={{
                height: 22,
                fontSize: '0.68rem',
                fontWeight: 700,
                backgroundColor: alpha('#a855f7', 0.12),
                color: isDark ? '#d8b4fe' : '#7e22ce',
              }}
            />

            {voiceNote.emotionalState && (
              <Chip
                size="small"
                label={voiceNote.emotionalState}
                sx={{
                  height: 22,
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  backgroundColor: alpha(emotionColor, 0.14),
                  color: emotionColor,
                }}
              />
            )}

            {typeof voiceNote.disciplineScore === 'number' && (
              <Typography variant="caption" sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#f59e0b' }}>
                {'★'.repeat(voiceNote.disciplineScore)}
                <span style={{ opacity: 0.3 }}>{'★'.repeat(Math.max(0, 5 - voiceNote.disciplineScore))}</span>
              </Typography>
            )}

            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
              {formattedDate}
              {voiceNote.accountName ? ` · ${voiceNote.accountName}` : ''}
            </Typography>
          </Box>

          {/* Action Icons */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
            {onUpdate && (
              <Tooltip title={voiceNote.isPinned ? 'Unpin Golden Lesson' : 'Pin as Golden Lesson'}>
                <IconButton size="small" onClick={handleTogglePin} disabled={isBusy}>
                  {voiceNote.isPinned ? (
                    <StarRounded sx={{ fontSize: 18, color: '#f59e0b' }} />
                  ) : (
                    <StarBorderRounded sx={{ fontSize: 18, color: 'text.secondary' }} />
                  )}
                </IconButton>
              </Tooltip>
            )}
            {onOpenRelink && (
              <Tooltip title={trade ? 'Reassign to another Trade' : 'Link to a Trade'}>
                <IconButton size="small" onClick={() => onOpenRelink(voiceNote)} sx={{ color: 'text.secondary' }}>
                  <LinkRounded sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            )}
            {onUpdate && !isEditing && !needsRetry && voiceNote.transcript && (
              <Tooltip title="Polish English with AI (keep exact trade details)">
                <IconButton
                  size="small"
                  onClick={handleQuickPolish}
                  disabled={isPolishing || isBusy}
                  sx={{ color: '#a855f7' }}
                >
                  {isPolishing ? <CircularProgress size={14} sx={{ color: '#a855f7' }} /> : <AutoAwesomeRounded sx={{ fontSize: 17 }} />}
                </IconButton>
              </Tooltip>
            )}
            {onUpdate && !isEditing && (
              <Tooltip title="Edit transcript, stage & lesson">
                <IconButton
                  size="small"
                  onClick={() => {
                    setEditTitle(voiceNote.title || '');
                    setEditTranscript(voiceNote.transcript || '');
                    setEditLesson(voiceNote.lessonsLearned || '');
                    setEditNextDayPlan(voiceNote.nextDayPlan || '');
                    setEditMarketConditions(voiceNote.marketConditions || '');
                    setEditMarketBias(voiceNote.marketBias || '');
                    setEditEmotion(voiceNote.emotionalState || 'DISCIPLINED');
                    setEditDisciplineScore(voiceNote.disciplineScore || 4);
                    setEditMistakes(voiceNote.identifiedMistakes || []);
                    setCustomMistakeInput('');
                    setEditPhase(voiceNote.recordedPhase || 'POST_TRADE');
                    setAutoRephraseOnSave(true);
                    setIsEditing(true);
                  }}
                  sx={{ color: 'text.secondary' }}
                >
                  <EditRounded sx={{ fontSize: 17 }} />
                </IconButton>
              </Tooltip>
            )}
            {onDelete && (
              <Tooltip title="Delete voice note">
                <IconButton
                  size="small"
                  onClick={() => onDelete(voiceNote.id)}
                  sx={{ color: 'text.secondary', '&:hover': { color: 'error.main' } }}
                >
                  <DeleteOutlineRounded sx={{ fontSize: 17 }} />
                </IconButton>
              </Tooltip>
            )}
          </Box>
        </Box>

        {/* Optional Custom Title */}
        {voiceNote.title && !isEditing && (
          <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
            {voiceNote.title}
          </Typography>
        )}

        {/* Inline Audio Player OR 1-Click Convert Written Note to Voice */}
        {hasPlayableAudio ? (
          <VoiceAudioPlayer
            attachmentId={voiceNote.id}
            durationSeconds={voiceNote.durationSeconds}
            compact={compact}
            autoPlay={isActiveReel}
            onEnded={onReelEnded}
          />
        ) : (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
              px: 1.5,
              py: 0.75,
              borderRadius: 2,
              backgroundColor: isDark ? alpha('#a855f7', 0.08) : alpha('#9333ea', 0.05),
              border: `1px dashed ${alpha('#a855f7', 0.3)}`,
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
              ✍️ Written reflection (no audio yet)
            </Typography>
            <Button
              size="small"
              variant="outlined"
              startIcon={isSynthesizingVoice ? <CircularProgress size={12} color="inherit" /> : <VolumeUpRounded sx={{ fontSize: 15 }} />}
              disabled={isSynthesizingVoice}
              onClick={handleSynthesizeVoice}
              sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem', py: 0.25, borderRadius: 1.5 }}
            >
              {isSynthesizingVoice ? 'Converting...' : 'Convert to Voice'}
            </Button>
          </Box>
        )}

        {/* Transcript & AI Insights OR Edit Form */}
        {isEditing ? (
          <Box sx={{ mt: 1.5, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
            <TextField
              label="Title"
              size="small"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              fullWidth
            />
            <TextField
              label="Transcript"
              size="small"
              multiline
              minRows={2}
              value={editTranscript}
              onChange={(e) => setEditTranscript(e.target.value)}
              fullWidth
            />
            <TextField
              label="Key Lesson Learned"
              size="small"
              value={editLesson}
              onChange={(e) => setEditLesson(e.target.value)}
              fullWidth
            />
            {(isEodBrief || editPhase === 'EOD_BRIEF') && (
              <>
                <TextField
                  label="Tomorrow's Game Plan"
                  size="small"
                  value={editNextDayPlan}
                  onChange={(e) => setEditNextDayPlan(e.target.value)}
                  fullWidth
                />
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                  <TextField
                    label="Session Market Conditions"
                    size="small"
                    value={editMarketConditions}
                    onChange={(e) => setEditMarketConditions(e.target.value)}
                    sx={{ flex: 1, minWidth: 200 }}
                  />
                  <Select
                    size="small"
                    displayEmpty
                    value={editMarketBias}
                    onChange={(e) => setEditMarketBias(e.target.value as any)}
                    sx={{ minWidth: 130 }}
                  >
                    <MenuItem value="">Bias (Auto)</MenuItem>
                    <MenuItem value="BULLISH">BULLISH</MenuItem>
                    <MenuItem value="BEARISH">BEARISH</MenuItem>
                    <MenuItem value="NEUTRAL">NEUTRAL</MenuItem>
                  </Select>
                </Box>
              </>
            )}

            {/* Discipline Score + Mistakes Editor */}
            <Box
              sx={{
                p: 1,
                borderRadius: 1.5,
                border: `1px solid ${muiTheme.palette.divider}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
                  Discipline Rating
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <IconButton
                      key={star}
                      size="small"
                      onClick={() => setEditDisciplineScore(star)}
                      sx={{ p: 0.25 }}
                    >
                      {star <= editDisciplineScore ? (
                        <StarRounded sx={{ fontSize: 18, color: '#f59e0b' }} />
                      ) : (
                        <StarBorderRounded sx={{ fontSize: 18, color: 'text.disabled' }} />
                      )}
                    </IconButton>
                  ))}
                  <Typography variant="caption" sx={{ ml: 0.5, fontWeight: 800, color: '#f59e0b' }}>
                    {editDisciplineScore}/5
                  </Typography>
                </Box>
              </Box>

              <Box>
                <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', display: 'block', mb: 0.5 }}>
                  Identified Mistakes (click × to remove false flags, or add below)
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', mb: 0.75 }}>
                  {editMistakes.length === 0 ? (
                    <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                      None — clean execution
                    </Typography>
                  ) : (
                    editMistakes.map((m) => (
                      <Chip
                        key={m}
                        size="small"
                        label={m.replace(/_/g, ' ')}
                        onDelete={() => setEditMistakes((prev) => prev.filter((item) => item !== m))}
                        sx={{
                          height: 22,
                          fontSize: '0.67rem',
                          fontWeight: 700,
                          backgroundColor: alpha('#ef4444', 0.12),
                          color: '#ef4444',
                        }}
                      />
                    ))
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Select
                    size="small"
                    displayEmpty
                    value=""
                    onChange={(e) => {
                      if (e.target.value) addMistakeTag(String(e.target.value));
                    }}
                    sx={{ minWidth: 160, fontSize: '0.75rem' }}
                  >
                    <MenuItem value="">+ Add preset mistake</MenuItem>
                    {COMMON_MISTAKE_PRESETS.filter((p) => !editMistakes.includes(p)).map((p) => (
                      <MenuItem key={p} value={p}>
                        {p.replace(/_/g, ' ')}
                      </MenuItem>
                    ))}
                  </Select>
                  <TextField
                    size="small"
                    placeholder="Custom mistake + Enter"
                    value={customMistakeInput}
                    onChange={(e) => setCustomMistakeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addMistakeTag(customMistakeInput);
                      }
                    }}
                    sx={{ flex: 1, minWidth: 150 }}
                  />
                </Box>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Select
                  size="small"
                  value={editPhase}
                  onChange={(e) => setEditPhase(e.target.value as VoiceNotePhase)}
                  sx={{ minWidth: 135 }}
                >
                  <MenuItem value="PRE_TRADE">Before Trade</MenuItem>
                  <MenuItem value="IN_TRADE">During Trade</MenuItem>
                  <MenuItem value="POST_TRADE">After Trade</MenuItem>
                  <MenuItem value="DAILY">Daily Note</MenuItem>
                  <MenuItem value="EOD_BRIEF">🌙 EOD Brief</MenuItem>
                </Select>
                <Select
                  size="small"
                  value={editEmotion}
                  onChange={(e) => setEditEmotion(e.target.value)}
                  sx={{ minWidth: 145 }}
                >
                  {Object.keys(EMOTION_COLORS).map((emo) => (
                    <MenuItem key={emo} value={emo}>
                      {emo}
                    </MenuItem>
                  ))}
                </Select>
              </Box>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={autoRephraseOnSave}
                    onChange={(e) => setAutoRephraseOnSave(e.target.checked)}
                    sx={{ p: 0.5, color: '#a855f7', '&.Mui-checked': { color: '#a855f7' } }}
                  />
                }
                label={
                  <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
                    ✨ Auto-polish English on save
                  </Typography>
                }
                sx={{ m: 0 }}
              />
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button size="small" startIcon={<CloseRounded />} onClick={() => setIsEditing(false)} disabled={isBusy}>
                  Cancel
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={isBusy ? <CircularProgress size={14} color="inherit" /> : <CheckRounded />}
                  onClick={handleSaveEdit}
                  disabled={isBusy}
                >
                  {isBusy ? (autoRephraseOnSave ? 'Polishing...' : 'Saving...') : 'Save'}
                </Button>
              </Box>
            </Box>
          </Box>
        ) : (
          <Box sx={{ mt: 1.25 }}>
            {needsRetry ? (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1,
                  p: 1,
                  borderRadius: 1.5,
                  backgroundColor: alpha('#f59e0b', 0.08),
                  border: `1px solid ${alpha('#f59e0b', 0.25)}`,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <WarningAmberRounded sx={{ fontSize: 16, color: '#f59e0b' }} />
                  <Typography variant="caption" color="text.secondary">
                    AI transcript unavailable or pending — click retry to transcribe from cloud audio.
                  </Typography>
                </Box>
                {onRetryTranscribe && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="warning"
                    disabled={isRetrying}
                    startIcon={isRetrying ? <CircularProgress size={13} /> : <RefreshRounded sx={{ fontSize: 15 }} />}
                    onClick={handleRetry}
                    sx={{ flexShrink: 0, textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}
                  >
                    {isRetrying ? 'Transcribing...' : 'Retry AI Transcribe'}
                  </Button>
                )}
              </Box>
            ) : (
              <Typography
                variant="body2"
                sx={{
                  fontStyle: 'italic',
                  color: 'text.primary',
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                “{voiceNote.transcript}”
              </Typography>
            )}

            {(voiceNote.lessonsLearned ||
              voiceNote.nextDayPlan ||
              voiceNote.marketConditions ||
              (voiceNote.identifiedMistakes && voiceNote.identifiedMistakes.length > 0)) && (
              <>
                <Divider sx={{ my: 1 }} />
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {voiceNote.marketConditions && (
                    <Typography variant="caption" sx={{ color: 'text.secondary', lineHeight: 1.45 }}>
                      <strong style={{ color: muiTheme.palette.text.primary }}>Session Conditions:</strong>{' '}
                      {voiceNote.marketConditions}
                      {voiceNote.marketBias ? ` (${voiceNote.marketBias})` : ''}
                    </Typography>
                  )}
                  {voiceNote.lessonsLearned && (
                    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75 }}>
                      <TipsAndUpdatesRounded sx={{ fontSize: 15, color: '#10b981', mt: 0.2, flexShrink: 0 }} />
                      <Typography variant="caption" sx={{ color: 'text.secondary', lineHeight: 1.45 }}>
                        <strong style={{ color: muiTheme.palette.text.primary }}>Lesson:</strong> {voiceNote.lessonsLearned}
                      </Typography>
                    </Box>
                  )}
                  {voiceNote.nextDayPlan && (
                    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75 }}>
                      <FlagRounded sx={{ fontSize: 15, color: '#6366f1', mt: 0.2, flexShrink: 0 }} />
                      <Typography variant="caption" sx={{ color: 'text.secondary', lineHeight: 1.45 }}>
                        <strong style={{ color: muiTheme.palette.text.primary }}>Tomorrow&apos;s Plan:</strong>{' '}
                        {voiceNote.nextDayPlan}
                      </Typography>
                    </Box>
                  )}
                  {voiceNote.identifiedMistakes && voiceNote.identifiedMistakes.length > 0 && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                      {voiceNote.identifiedMistakes.map((m) => (
                        <Chip
                          key={m}
                          size="small"
                          label={m.replace(/_/g, ' ')}
                          sx={{
                            height: 20,
                            fontSize: '0.65rem',
                            fontWeight: 700,
                            backgroundColor: alpha('#ef4444', 0.12),
                            color: '#ef4444',
                          }}
                        />
                      ))}
                    </Box>
                  )}
                </Box>
              </>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
