import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Typography from '@mui/material/Typography';
import Tooltip from '@mui/material/Tooltip';
import CircularProgress from '@mui/material/CircularProgress';
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import MicRounded from '@mui/icons-material/MicRounded';
import StopRounded from '@mui/icons-material/StopRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import UploadFileRounded from '@mui/icons-material/UploadFileRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import GraphicEqRounded from '@mui/icons-material/GraphicEqRounded';
import type { IVoiceNote, VoiceNotePhase } from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';

interface VoiceRecorderButtonProps {
  tradeId?: string;
  accountId?: string;
  journalDate?: string;
  defaultPhase?: VoiceNotePhase;
  tradeLabel?: string;
  allowTradePicker?: boolean;
  recentTrades?: Array<{ id: string; symbol: string; direction: string; tradeDate?: string; netPnL?: number }>;
  variant?: 'button' | 'icon' | 'compact';
  tone?: 'purple' | 'indigo';
  buttonLabel?: string;
  onCreated?: (voiceNote: IVoiceNote) => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? `0${s}` : s}`;
}

export function VoiceRecorderButton({
  tradeId,
  accountId,
  journalDate,
  defaultPhase = 'POST_TRADE',
  tradeLabel,
  allowTradePicker = false,
  recentTrades = [],
  variant = 'button',
  tone = 'purple',
  buttonLabel = 'Record Voice Note',
  onCreated,
}: VoiceRecorderButtonProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [open, setOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sourceType, setSourceType] = useState<'WEB_MIC' | 'UPLOAD'>('WEB_MIC');
  const [selectedTradeId, setSelectedTradeId] = useState<string>(tradeId || '');
  const [phase, setPhase] = useState<VoiceNotePhase>(defaultPhase);
  const [title, setTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedTradeId(tradeId || '');
  }, [tradeId]);

  useEffect(() => {
    return () => {
      stopTracks();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const resetRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    stopTracks();
    setIsRecording(false);
    setElapsedSec(0);
    setRecordedBlob(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setMicError(null);
  };

  const handleClose = () => {
    if (isSaving) return;
    resetRecording();
    setTitle('');
    setOpen(false);
  };

  const startRecording = async () => {
    setMicError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Your browser does not support microphone recording. You can upload an audio file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime =
        typeof MediaRecorder !== 'undefined'
          ? preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        setRecordedBlob(blob);
        setSourceType('WEB_MIC');
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(blob));
        stopTracks();
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setElapsedSec(0);
      setRecordedBlob(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }

      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      setMicError(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Please allow mic access in your browser settings or upload an audio file.'
          : err?.message || 'Unable to access microphone.'
      );
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    resetRecording();
    setRecordedBlob(file);
    setSourceType('UPLOAD');
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    const probe = new Audio(url);
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration)) {
        setElapsedSec(Math.round(probe.duration));
      }
    };
    e.target.value = '';
  };

  const handleSave = async () => {
    if (!recordedBlob || isSaving) return;
    setIsSaving(true);
    try {
      const ext = recordedBlob.type.includes('ogg')
        ? '.oga'
        : recordedBlob.type.includes('mp4')
        ? '.m4a'
        : recordedBlob.type.includes('mpeg')
        ? '.mp3'
        : recordedBlob.type.includes('wav')
        ? '.wav'
        : '.webm';

      const created = await api.voiceNotes.createFromBlob({
        blob: recordedBlob,
        filename: `${phase === 'EOD_BRIEF' ? 'eod-voice-brief' : 'voice-reflection'}-${Date.now()}${ext}`,
        durationSeconds: elapsedSec,
        tradeId: phase === 'EOD_BRIEF' ? undefined : selectedTradeId || tradeId || undefined,
        accountId: accountId || undefined,
        journalDate: journalDate || undefined,
        recordedPhase: phase,
        title: title.trim() || undefined,
        source: sourceType,
      });

      toast.success(
        phase === 'EOD_BRIEF'
          ? created.transcriptionStatus === 'COMPLETED'
            ? '🌙 EOD Closing Brief saved & Daily Journal auto-filled!'
            : '🌙 EOD Closing Brief saved! (You can retry AI transcription anytime.)'
          : created.transcriptionStatus === 'COMPLETED'
          ? '🎙️ Voice reflection saved & transcribed by AI!'
          : '🎙️ Voice reflection saved! (You can retry AI transcription anytime.)'
      );
      onCreated?.(created);
      resetRecording();
      setTitle('');
      setOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save voice reflection.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {variant === 'icon' ? (
        <Tooltip title={buttonLabel}>
          <IconButton
            size="small"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
            sx={{
              color: '#a855f7',
              backgroundColor: alpha('#a855f7', 0.12),
              border: `1px solid ${alpha('#a855f7', 0.3)}`,
              '&:hover': { backgroundColor: alpha('#a855f7', 0.22) },
            }}
          >
            <MicRounded sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      ) : (
        <Button
          size={variant === 'compact' ? 'small' : 'medium'}
          variant="contained"
          startIcon={<MicRounded />}
          onClick={() => {
            setPhase(defaultPhase);
            setOpen(true);
          }}
          sx={{
            backgroundColor: tone === 'indigo' ? '#4f46e5' : '#9333ea',
            color: '#fff',
            fontWeight: 700,
            borderRadius: 2,
            textTransform: 'none',
            '&:hover': { backgroundColor: tone === 'indigo' ? '#4338ca' : '#7e22ce' },
          }}
        >
          {buttonLabel}
        </Button>
      )}

      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 800 }}>
          <MicRounded sx={{ color: phase === 'EOD_BRIEF' ? '#6366f1' : '#a855f7' }} />
          {phase === 'EOD_BRIEF' ? '🌙 Record EOD Closing Voice Brief' : 'Record Voice Reflection'}
          {tradeLabel && phase !== 'EOD_BRIEF' && (
            <Chip
              label={tradeLabel}
              size="small"
              sx={{
                ml: 'auto',
                fontWeight: 700,
                backgroundColor: alpha('#a855f7', 0.15),
                color: isDark ? '#d8b4fe' : '#6b21a8',
              }}
            />
          )}
          {phase === 'EOD_BRIEF' && (
            <Chip
              label={journalDate ? `Session ${journalDate}` : 'All Trades Today'}
              size="small"
              sx={{
                ml: 'auto',
                fontWeight: 700,
                backgroundColor: alpha('#6366f1', 0.16),
                color: isDark ? '#a5b4fc' : '#4338ca',
              }}
            />
          )}
        </DialogTitle>

        <DialogContent dividers>
          {micError && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {micError}
            </Alert>
          )}

          {/* Recording Stage */}
          <Box
            sx={{
              p: 3,
              borderRadius: 2.5,
              textAlign: 'center',
              border: `1px dashed ${alpha('#a855f7', 0.45)}`,
              backgroundColor: isDark ? alpha('#a855f7', 0.08) : alpha('#9333ea', 0.04),
              mb: 2.5,
            }}
          >
            {isRecording ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box
                    sx={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      backgroundColor: '#ef4444',
                      animation: 'pulse 1.2s infinite',
                      '@keyframes pulse': {
                        '0%, 100%': { opacity: 1, transform: 'scale(1)' },
                        '50%': { opacity: 0.4, transform: 'scale(1.3)' },
                      },
                    }}
                  />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, color: '#ef4444' }}>
                    RECORDING LIVE
                  </Typography>
                </Box>
                <Typography variant="h4" sx={{ fontFamily: 'monospace', fontWeight: 800 }}>
                  {formatTimer(elapsedSec)}
                </Typography>
                <Button
                  variant="contained"
                  color="error"
                  startIcon={<StopRounded />}
                  onClick={stopRecording}
                  sx={{ borderRadius: 2, fontWeight: 700, px: 3 }}
                >
                  Stop Recording
                </Button>
              </Box>
            ) : recordedBlob && previewUrl ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <GraphicEqRounded sx={{ color: '#a855f7' }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    Audio Ready ({formatTimer(elapsedSec)})
                  </Typography>
                </Box>
                <audio controls src={previewUrl} style={{ width: '100%' }} />
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    startIcon={<DeleteOutlineRounded />}
                    onClick={resetRecording}
                  >
                    Discard & Re-record
                  </Button>
                </Box>
              </Box>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
                <Typography variant="body2" color="text.secondary">
                  Speak freely about your entry thesis, emotions, stop-loss discipline, or key takeaway.
                  SetupMint AI will transcribe and tag your sentiment automatically.
                </Typography>
                <Box sx={{ display: 'flex', gap: 1.25, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Button
                    variant="contained"
                    startIcon={<MicRounded />}
                    onClick={startRecording}
                    sx={{
                      backgroundColor: '#9333ea',
                      fontWeight: 700,
                      borderRadius: 2,
                      px: 3,
                      '&:hover': { backgroundColor: '#7e22ce' },
                    }}
                  >
                    Start Microphone
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<UploadFileRounded />}
                    onClick={() => fileInputRef.current?.click()}
                    sx={{ borderRadius: 2, fontWeight: 600 }}
                  >
                    Upload Audio File
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.oga,.ogg,.mp3,.m4a,.wav,.webm"
                    style={{ display: 'none' }}
                    onChange={handleFileUpload}
                  />
                </Box>
              </Box>
            )}
          </Box>

          {/* Metadata Controls */}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <TextField
              label="Short Title (Optional)"
              placeholder="e.g., Why I trailed SL early on Gold short"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              size="small"
              fullWidth
            />

            <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
              <FormControl size="small" sx={{ minWidth: 170, flex: 1 }}>
                <InputLabel>Trading Phase</InputLabel>
                <Select
                  label="Trading Phase"
                  value={phase}
                  onChange={(e) => setPhase(e.target.value as VoiceNotePhase)}
                >
                  <MenuItem value="EOD_BRIEF">🌙 EOD Closing Brief (All Trades)</MenuItem>
                  <MenuItem value="PRE_TRADE">Pre-Trade Thesis</MenuItem>
                  <MenuItem value="IN_TRADE">In-Trade Live Thought</MenuItem>
                  <MenuItem value="POST_TRADE">Post-Trade Review</MenuItem>
                  <MenuItem value="DAILY">Daily Session Note</MenuItem>
                </Select>
              </FormControl>

              {allowTradePicker && phase !== 'EOD_BRIEF' && (
                <FormControl size="small" sx={{ minWidth: 220, flex: 1.4 }}>
                  <InputLabel>Link to Trade (Optional)</InputLabel>
                  <Select
                    label="Link to Trade (Optional)"
                    value={selectedTradeId}
                    onChange={(e) => setSelectedTradeId(e.target.value)}
                  >
                    <MenuItem value="">Standalone Daily Reflection</MenuItem>
                    {recentTrades.map((t) => (
                      <MenuItem key={t.id} value={t.id}>
                        {t.symbol} · {t.direction} {t.tradeDate ? `(${t.tradeDate})` : ''}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
            </Box>
          </Box>
        </DialogContent>

        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={handleClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={!recordedBlob || isRecording || isSaving}
            startIcon={isSaving ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeRounded />}
            sx={{
              backgroundColor: '#9333ea',
              fontWeight: 700,
              borderRadius: 2,
              '&:hover': { backgroundColor: '#7e22ce' },
            }}
          >
            {isSaving ? 'Saving & Transcribing...' : 'Save & AI Transcribe'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
