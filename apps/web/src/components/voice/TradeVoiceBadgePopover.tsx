import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Popover from '@mui/material/Popover';
import Typography from '@mui/material/Typography';
import CircularProgress from '@mui/material/CircularProgress';
import Tooltip from '@mui/material/Tooltip';
import Button from '@mui/material/Button';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import MicRounded from '@mui/icons-material/MicRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import { api } from '../../lib/api.js';
import { VoiceAudioPlayer } from './VoiceAudioPlayer.js';

interface TradeVoiceBadgePopoverProps {
  tradeId: string;
  symbol: string;
  count: number;
}

export function TradeVoiceBadgePopover({ tradeId, symbol, count }: TradeVoiceBadgePopoverProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const open = Boolean(anchorEl);

  const { data, isLoading } = useQuery({
    queryKey: ['trade-voice-notes', tradeId],
    queryFn: () => api.voiceNotes.list({ tradeId, limit: 10 }),
    enabled: open && count > 0,
  });

  if (!count || count <= 0) return null;

  const notes = data?.voiceNotes || [];

  return (
    <>
      <Tooltip title={`${count} Voice Note${count > 1 ? 's' : ''} — click for instant playback`}>
        <Chip
          size="small"
          icon={<MicRounded sx={{ fontSize: '12px !important', color: '#c084fc !important' }} />}
          label={count > 1 ? String(count) : 'Voice'}
          onClick={(e) => {
            e.stopPropagation();
            setAnchorEl(e.currentTarget);
          }}
          sx={{
            height: 20,
            fontSize: '0.65rem',
            fontWeight: 800,
            cursor: 'pointer',
            backgroundColor: isDark ? alpha('#a855f7', 0.2) : alpha('#9333ea', 0.12),
            color: isDark ? '#e9d5ff' : '#6b21a8',
            border: `1px solid ${alpha('#a855f7', 0.35)}`,
            '& .MuiChip-label': { px: 0.6 },
            '&:hover': {
              backgroundColor: isDark ? alpha('#a855f7', 0.32) : alpha('#9333ea', 0.2),
            },
          }}
        />
      </Tooltip>

      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={(e: any) => {
          e?.stopPropagation?.();
          setAnchorEl(null);
        }}
        onClick={(e) => e.stopPropagation()}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: {
              width: 360,
              maxWidth: '92vw',
              p: 1.75,
              borderRadius: 2.5,
              border: `1px solid ${alpha('#a855f7', 0.35)}`,
            },
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <MicRounded sx={{ fontSize: 16, color: '#a855f7' }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 800, fontSize: '0.82rem' }}>
              {symbol} Voice Notes ({count})
            </Typography>
          </Box>
          <Button
            component={RouterLink}
            to={`/trades/${tradeId}`}
            size="small"
            endIcon={<OpenInNewRounded sx={{ fontSize: 13 }} />}
            sx={{ fontSize: '0.7rem', textTransform: 'none', fontWeight: 700, py: 0 }}
          >
            Open Trade
          </Button>
        </Box>

        {isLoading ? (
          <Box sx={{ py: 2, display: 'flex', justifyContent: 'center' }}>
            <CircularProgress size={18} sx={{ color: '#a855f7' }} />
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, maxHeight: 320, overflowY: 'auto' }}>
            {notes.map((vn) => (
              <Box key={vn.id} sx={{ display: 'flex', flexDirection: 'column', gap: 0.6 }}>
                <VoiceAudioPlayer attachmentId={vn.id} durationSeconds={vn.durationSeconds} compact />
                {vn.transcript && vn.transcript !== 'Voice reflection recorded.' && (
                  <Typography
                    variant="caption"
                    sx={{
                      fontStyle: 'italic',
                      color: 'text.secondary',
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    “{vn.transcript}”
                  </Typography>
                )}
                {vn.lessonsLearned && (
                  <Typography variant="caption" sx={{ color: '#10b981', fontWeight: 600 }}>
                    💡 {vn.lessonsLearned}
                  </Typography>
                )}
              </Box>
            ))}
          </Box>
        )}
      </Popover>
    </>
  );
}
