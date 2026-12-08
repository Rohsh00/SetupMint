import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  CircularProgress,
  Link,
  Chip,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import KeyRounded from '@mui/icons-material/KeyRounded';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { toast } from '../../context/ToastContext.js';

export interface InlineAiQuickSetupCardProps {
  compact?: boolean;
  onConnected?: () => void;
}

export function InlineAiQuickSetupCard({ compact = false, onConnected }: InlineAiQuickSetupCardProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();

  const [apiKey, setApiKey] = useState('');
  const [testing, setTesting] = useState(false);

  const isLocalProvider =
    user?.aiSettings?.provider === 'OLLAMA' || user?.aiSettings?.provider === 'LOCAL_OPENAI';
  const hasKey = Boolean(user?.aiSettings?.hasGeminiApiKey);

  // Only render when user has no Gemini key configured and isn't using a local LLM or demo account
  if (!user || user.isDemo || hasKey || isLocalProvider) {
    return null;
  }

  const handleVerifyAndSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed || trimmed.length < 15) {
      toast.warning('Please paste a valid Google Gemini API key (starts with AIza...).');
      return;
    }
    setTesting(true);
    try {
      const res: any = await api.settings.testGemini({ apiKey: trimmed });
      await refreshUser();
      setApiKey('');
      toast.success(res?.message || 'Google Gemini connected! All AI features are now unlocked.');
      onConnected?.();
    } catch (err: any) {
      toast.error(err?.message || 'Gemini key verification failed. Check the key and try again.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2.5,
        borderColor: alpha('#8b5cf6', 0.4),
        background: isDark
          ? `linear-gradient(135deg, ${alpha('#8b5cf6', 0.12)} 0%, rgba(15, 23, 42, 0.7) 100%)`
          : `linear-gradient(135deg, ${alpha('#8b5cf6', 0.08)} 0%, rgba(255, 255, 255, 0.96) 100%)`,
        textAlign: 'left',
      }}
    >
      <CardContent sx={{ p: compact ? 1.75 : 2.25, '&:last-child': { pb: compact ? 1.75 : 2.25 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <AutoAwesomeRounded sx={{ fontSize: 18, color: '#8b5cf6' }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
              Unlock AI Copilot, Voice Transcription &amp; Weekly Reviews (30 sec)
            </Typography>
          </Box>
          <Chip
            label="Free Tier • Private Key"
            size="small"
            sx={{
              height: 20,
              fontSize: '0.65rem',
              fontWeight: 700,
              bgcolor: alpha('#8b5cf6', 0.16),
              color: isDark ? '#ddd6fe' : '#6d28d9',
            }}
          />
        </Box>

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5, mb: 1.5 }}>
          SetupMint keeps your data private with BYOK (Bring Your Own Key). Create a free Google Gemini API key in 3 clicks (no credit card required), paste it below, and we encrypt &amp; verify it automatically.
        </Typography>

        <Box
          component="form"
          onSubmit={handleVerifyAndSave}
          sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <TextField
            size="small"
            type="password"
            placeholder="Paste Gemini API Key (AIza...)"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            disabled={testing}
            sx={{ flex: 1, minWidth: 200 }}
            slotProps={{
              input: {
                startAdornment: <KeyRounded sx={{ fontSize: 16, color: 'text.secondary', mr: 0.75 }} />,
              },
            }}
          />
          <Button
            type="submit"
            size="small"
            variant="contained"
            disabled={testing || !apiKey.trim()}
            startIcon={testing ? <CircularProgress size={14} color="inherit" /> : <CheckCircleRounded fontSize="small" />}
            sx={{
              fontWeight: 700,
              textTransform: 'none',
              borderRadius: 1.5,
              bgcolor: '#7c3aed',
              '&:hover': { bgcolor: '#6d28d9' },
              whiteSpace: 'nowrap',
            }}
          >
            {testing ? 'Verifying...' : 'Verify & Enable AI'}
          </Button>
          <Button
            size="small"
            variant="outlined"
            component="a"
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<OpenInNewRounded sx={{ fontSize: 14 }} />}
            sx={{
              fontWeight: 700,
              textTransform: 'none',
              borderRadius: 1.5,
              whiteSpace: 'nowrap',
            }}
          >
            Get Free Key
          </Button>
        </Box>

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Prefer 100% offline local AI?{' '}
          <Link
            component="button"
            type="button"
            onClick={() => navigate('/settings?tab=profile')}
            sx={{ fontWeight: 700, verticalAlign: 'baseline' }}
          >
            Switch to Local Ollama in Settings
          </Link>
        </Typography>
      </CardContent>
    </Card>
  );
}
