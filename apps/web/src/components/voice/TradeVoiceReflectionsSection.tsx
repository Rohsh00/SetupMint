import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import MicRounded from '@mui/icons-material/MicRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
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

  const { data, isLoading } = useQuery({
    queryKey: ['trade-voice-notes', tradeId],
    queryFn: () => api.voiceNotes.list({ tradeId, limit: 50 }),
    enabled: Boolean(tradeId),
  });

  const voiceNotes = data?.voiceNotes || [];

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['trade-voice-notes', tradeId] });
    queryClient.invalidateQueries({ queryKey: ['trade', tradeId] });
    queryClient.invalidateQueries({ queryKey: ['voice-notes'] });
    queryClient.invalidateQueries({ queryKey: ['trades'] });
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
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box
              sx={{
                width: 30,
                height: 30,
                borderRadius: 1.5,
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
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  Voice Reflections
                </Typography>
                <Chip
                  size="small"
                  label={voiceNotes.length}
                  sx={{
                    height: 19,
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    backgroundColor: alpha('#a855f7', 0.16),
                    color: isDark ? '#d8b4fe' : '#6b21a8',
                  }}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Dedicated audio thoughts, AI transcripts & lessons for this trade
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button
              component={RouterLink}
              to="/voice-notes"
              size="small"
              variant="text"
              endIcon={<OpenInNewRounded sx={{ fontSize: 14 }} />}
              sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', color: '#a855f7' }}
            >
              Voice Vault
            </Button>
            {!readOnly && (
              <VoiceRecorderButton
                tradeId={tradeId}
                accountId={accountId}
                defaultPhase={status === 'OPEN' ? 'IN_TRADE' : 'POST_TRADE'}
                tradeLabel={`${symbol} ${direction}`}
                variant="compact"
                buttonLabel="Record Voice"
                onCreated={invalidateAll}
              />
            )}
          </Box>
        </Box>

        {isLoading ? (
          <Box sx={{ py: 2, display: 'flex', justifyContent: 'center' }}>
            <CircularProgress size={20} sx={{ color: '#a855f7' }} />
          </Box>
        ) : voiceNotes.length === 0 ? (
          <Box
            sx={{
              p: 2,
              borderRadius: 2,
              textAlign: 'center',
              border: `1px dashed ${muiTheme.palette.divider}`,
              backgroundColor: isDark ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.015)',
            }}
          >
            <Typography variant="caption" color="text.secondary">
              No voice reflections attached to this trade yet. Record right here or send a voice note via Telegram.
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {voiceNotes.map((vn) => (
              <VoiceNoteCard
                key={vn.id}
                voiceNote={vn}
                compact
                hideTradeChip
                onUpdate={readOnly ? undefined : handleUpdate}
                onRetryTranscribe={readOnly ? undefined : handleRetryTranscribe}
                onDelete={readOnly ? undefined : handleDelete}
              />
            ))}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
