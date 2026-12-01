import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Slider from '@mui/material/Slider';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Tooltip from '@mui/material/Tooltip';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import PauseRounded from '@mui/icons-material/PauseRounded';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded';
import { api } from '../../lib/api.js';

interface VoiceAudioPlayerProps {
  attachmentId: string;
  durationSeconds?: number;
  compact?: boolean;
  autoPlay?: boolean;
  onEnded?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? `0${s}` : s}`;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

export function VoiceAudioPlayer({
  attachmentId,
  durationSeconds = 0,
  compact = false,
  autoPlay = false,
  onEnded,
  onPlayStateChange,
}: VoiceAudioPlayerProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(durationSeconds || 0);
  const [speedIdx, setSpeedIdx] = useState<number>(0);

  const fetchAudioBlob = async (): Promise<string | null> => {
    if (blobUrl) return blobUrl;
    setLoading(true);
    setLoadError(null);
    try {
      const headers: HeadersInit = {};
      const token = typeof window !== 'undefined' ? localStorage.getItem('tv_token') : null;
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(api.voiceNotes.streamUrl(attachmentId), {
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        throw new Error(`Audio unavailable (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setBlobUrl(url);
      return url;
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load audio');
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  useEffect(() => {
    if (!autoPlay) return;
    let cancelled = false;
    (async () => {
      const url = await fetchAudioBlob();
      if (cancelled || !url) return;
      requestAnimationFrame(() => {
        if (audioRef.current) {
          audioRef.current.playbackRate = SPEED_OPTIONS[speedIdx];
          audioRef.current.play().catch(() => {});
        }
      });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, attachmentId]);

  const togglePlay = async () => {
    if (loading) return;
    if (!blobUrl) {
      const url = await fetchAudioBlob();
      if (!url) return;
      // Wait for audio element to receive src
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.playbackRate = SPEED_OPTIONS[speedIdx];
          audioRef.current.play().catch(() => {});
        }
      }, 40);
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.playbackRate = SPEED_OPTIONS[speedIdx];
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEED_OPTIONS.length;
    setSpeedIdx(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[next];
    }
  };

  const handleSeek = (_: Event, val: number | number[]) => {
    const sec = Array.isArray(val) ? val[0] : val;
    setCurrentTime(sec);
    if (audioRef.current) {
      audioRef.current.currentTime = sec;
    }
  };

  const handleDownload = async () => {
    const url = (await fetchAudioBlob()) || blobUrl;
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `voice-note-${attachmentId}.webm`;
    a.click();
  };

  const effectiveDuration = duration > 0 ? duration : durationSeconds > 0 ? durationSeconds : 1;

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: compact ? 1 : 1.25,
        px: compact ? 1 : 1.5,
        py: compact ? 0.5 : 0.75,
        borderRadius: 2,
        backgroundColor: isDark ? alpha('#a855f7', 0.12) : alpha('#9333ea', 0.06),
        border: `1px solid ${alpha('#a855f7', isDark ? 0.28 : 0.2)}`,
        width: '100%',
      }}
    >
      <audio
        ref={audioRef}
        src={blobUrl || undefined}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => {
          setIsPlaying(true);
          onPlayStateChange?.(true);
        }}
        onPause={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
          onPlayStateChange?.(false);
          onEnded?.();
        }}
      />

      <IconButton
        size="small"
        onClick={togglePlay}
        disabled={loading}
        aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
        sx={{
          width: compact ? 30 : 34,
          height: compact ? 30 : 34,
          backgroundColor: '#9333ea',
          color: '#fff',
          flexShrink: 0,
          '&:hover': { backgroundColor: '#7e22ce' },
        }}
      >
        {loading ? (
          <CircularProgress size={16} sx={{ color: '#fff' }} />
        ) : isPlaying ? (
          <PauseRounded sx={{ fontSize: compact ? 18 : 20 }} />
        ) : (
          <PlayArrowRounded sx={{ fontSize: compact ? 18 : 20 }} />
        )}
      </IconButton>

      {loadError ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flex: 1 }}>
          <ErrorOutlineRounded sx={{ fontSize: 16, color: 'error.main' }} />
          <Typography variant="caption" color="error.main" noWrap>
            {loadError}
          </Typography>
        </Box>
      ) : (
        <>
          <Box sx={{ flex: 1, minWidth: 80, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Slider
              size="small"
              value={Math.min(currentTime, effectiveDuration)}
              min={0}
              max={effectiveDuration}
              step={0.1}
              onChange={handleSeek}
              disabled={!blobUrl}
              sx={{
                color: '#a855f7',
                py: 0.5,
                '& .MuiSlider-thumb': { width: 10, height: 10 },
                '& .MuiSlider-rail': { opacity: 0.3 },
              }}
            />
          </Box>

          <Typography
            variant="caption"
            sx={{
              fontFamily: 'monospace',
              fontSize: '0.7rem',
              fontWeight: 600,
              color: 'text.secondary',
              flexShrink: 0,
              minWidth: 56,
              textAlign: 'right',
            }}
          >
            {formatClock(currentTime)} / {formatClock(duration || durationSeconds)}
          </Typography>

          <Tooltip title="Playback speed">
            <Chip
              label={`${SPEED_OPTIONS[speedIdx]}x`}
              size="small"
              onClick={cycleSpeed}
              sx={{
                height: 22,
                fontSize: '0.68rem',
                fontWeight: 700,
                cursor: 'pointer',
                backgroundColor: isDark ? alpha('#a855f7', 0.22) : alpha('#9333ea', 0.12),
                color: isDark ? '#d8b4fe' : '#6b21a8',
              }}
            />
          </Tooltip>

          {!compact && (
            <Tooltip title="Download audio">
              <IconButton size="small" onClick={handleDownload} sx={{ color: 'text.secondary' }}>
                <DownloadRounded sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          )}
        </>
      )}
    </Box>
  );
}
