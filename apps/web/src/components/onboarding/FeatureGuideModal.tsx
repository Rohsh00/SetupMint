import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Button,
  Grid,
  Card,
  CardContent,
  Chip,
  IconButton,
  TextField,
  InputAdornment,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ExploreRounded from '@mui/icons-material/ExploreRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import SyncRounded from '@mui/icons-material/SyncRounded';
import SendRounded from '@mui/icons-material/SendRounded';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import MicRounded from '@mui/icons-material/MicRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import TrendingUpRounded from '@mui/icons-material/TrendingUpRounded';
import MenuBookRounded from '@mui/icons-material/MenuBookRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import DirectionsCarRounded from '@mui/icons-material/DirectionsCarRounded';
import RestartAltRounded from '@mui/icons-material/RestartAltRounded';
import AutoFixHighRounded from '@mui/icons-material/AutoFixHighRounded';
import TourRounded from '@mui/icons-material/TourRounded';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope, useAccountCapabilities } from '../../context/AccountScopeContext.js';
import { QUICK_START_DISMISSED_KEY } from './QuickStartOnboardingCard.js';

export interface FeatureGuideModalProps {
  open: boolean;
  onClose: () => void;
  onOpenChecklist?: () => void;
  onOpenCopilot?: () => void;
  onOpenWelcomeWizard?: () => void;
  onOpenProductTour?: () => void;
}

interface FeatureGuideItem {
  id: string;
  title: string;
  category: 'LIVE_EXECUTION' | 'DISCIPLINE' | 'AI_VOICE' | 'ANALYTICS';
  categoryLabel: string;
  summary: string;
  highlights: string[];
  ctaLabel: string;
  icon: React.ReactNode;
  accentColor: string;
  action: () => void;
  visible: boolean;
}

export function FeatureGuideModal({
  open,
  onClose,
  onOpenChecklist,
  onOpenCopilot,
  onOpenWelcomeWizard,
  onOpenProductTour,
}: FeatureGuideModalProps) {
  const navigate = useNavigate();
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const { refreshUser } = useAuth();
  const { accounts } = useAccountScope();
  const caps = useAccountCapabilities();
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  const hasMt5Account = useMemo(
    () =>
      accounts.some(
        (a: any) =>
          a.status !== 'ARCHIVED' &&
          (a.profile?.executionAdapterKey === 'ELEFIN_MT5' ||
            a.accountType === 'PROP_FIRM' ||
            a.baseCurrency === 'USD' ||
            /mt5|elefin|the5ers|ftmo/i.test(`${a.broker || ''} ${a.name || ''}`))
      ),
    [accounts]
  );

  const hasFyersAccount = useMemo(
    () =>
      accounts.some(
        (a: any) =>
          a.status !== 'ARCHIVED' &&
          (a.profile?.executionAdapterKey === 'FYERS' || /fyers/i.test(`${a.broker || ''} ${a.name || ''}`))
      ),
    [accounts]
  );

  const hasPropAccount = useMemo(
    () => accounts.some((a: any) => a.status !== 'ARCHIVED' && a.accountType === 'PROP_FIRM'),
    [accounts]
  );

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const features: FeatureGuideItem[] = useMemo(
    () => [
      {
        id: 'mt5-bridge',
        title: 'MT5 2-Way Bridge & 24/7 Live Ticks',
        category: 'LIVE_EXECUTION',
        categoryLabel: 'Live & Broker',
        summary:
          'Download a pre-configured MT5 Expert Advisor with your per-account cryptographic secret to stream exact live broker prices, auto-sync trades, and execute 1-tap SL/TP/exit commands.',
        highlights: ['1-click pre-configured .mq5 download', 'Exact broker Bid/Ask & MFE/MAE', 'Works 24/7 on VPS'],
        ctaLabel: 'Set Up MT5 Bridge',
        icon: <SyncRounded fontSize="small" />,
        accentColor: '#10b981',
        action: () => go('/settings?tab=brokers'),
        visible: hasMt5Account || !hasFyersAccount,
      },
      {
        id: 'fyers-bridge',
        title: 'FYERS Live Trade Sync & Execution',
        category: 'LIVE_EXECUTION',
        categoryLabel: 'Live & Broker',
        summary:
          'Connect FYERS API v3 for automated tradebook & funds sync, live open trade monitoring, stop-loss modification, scaling ladder execution, and MIS square-off alerts.',
        highlights: ['Auto tradebook & funds sync', 'Indian statutory charges engine', '1-tap live SL & exit'],
        ctaLabel: 'Open Broker Connections',
        icon: <SyncRounded fontSize="small" />,
        accentColor: '#0ea5e9',
        action: () => go('/settings?tab=brokers'),
        visible: hasFyersAccount || caps.broker.isFyers,
      },
      {
        id: 'telegram-cockpit',
        title: 'Telegram Pinned Cockpit & 1-Tap Control',
        category: 'LIVE_EXECUTION',
        categoryLabel: 'Live & Broker',
        summary:
          'Pin a live auto-refreshing price & floating P&L header in Telegram with /pin. Place orders, lock breakeven (/lockbe), trail SL (/sl), harvest partials, or trigger /panic right from chat.',
        highlights: ['/pin live header (3.5s refresh)', '/gold, /eth, /sl, /lockbe, /close', 'Gold macro news & session alerts'],
        ctaLabel: 'Configure Telegram',
        icon: <SendRounded fontSize="small" />,
        accentColor: '#38bdf8',
        action: () => go('/settings?tab=telegram'),
        visible: true,
      },
      {
        id: 'pretrade-checklist',
        title: '3-Layer Pre-Trade Execution Checklist Gate',
        category: 'DISCIPLINE',
        categoryLabel: 'Discipline',
        summary:
          'Verify live Auto-Guards (risk cap, daily loss buffer, R:R geometry), your Personal Global Rules, and Strategy Playbook conditions before entering — across Web, Risk Calculator, and Telegram /checklist.',
        highlights: ['Advisory or Strict Go/No-Go gate', 'Audited override reasons', 'Compliance vs. P&L analytics'],
        ctaLabel: onOpenChecklist ? 'Run Checklist Now' : 'Configure Rules',
        icon: <FactCheckRounded fontSize="small" />,
        accentColor: '#22c55e',
        action: () => {
          onClose();
          if (onOpenChecklist) {
            onOpenChecklist();
          } else {
            navigate('/settings?tab=risk');
          }
        },
        visible: true,
      },
      {
        id: 'voice-vault',
        title: 'Voice Vault & Daily EOD Closing Voice Briefs',
        category: 'AI_VOICE',
        categoryLabel: 'AI & Voice',
        summary:
          'Capture post-trade reflections or end-of-day debriefs via browser mic or Telegram (/eod). AI transcribes your recording, extracts key lessons, and auto-fills your Daily Journal.',
        highlights: ['Browser mic + Telegram /eod', 'AI transcript & journal autofill', 'Weekly voice playback reel'],
        ctaLabel: 'Open Voice Vault',
        icon: <MicRounded fontSize="small" />,
        accentColor: '#f59e0b',
        action: () => go('/voice-notes'),
        visible: true,
      },
      {
        id: 'ai-copilot',
        title: 'Ask SetupMint AI Copilot & Auto-Journaling',
        category: 'AI_VOICE',
        categoryLabel: 'AI & Voice',
        summary:
          'Chat with your own trade history (Cmd+J or Telegram /ask), analyze chart screenshots, receive Morning Briefings & EOD Coach Debriefs, and run with Gemini or local Ollama for full privacy.',
        highlights: ['Press Cmd+J anywhere', 'Multimodal chart & thesis review', 'BYOK Gemini or local Ollama'],
        ctaLabel: onOpenCopilot ? 'Open Copilot (⌘J)' : 'Configure AI',
        icon: <AutoAwesomeRounded fontSize="small" />,
        accentColor: '#8b5cf6',
        action: () => {
          onClose();
          if (onOpenCopilot) {
            onOpenCopilot();
          } else {
            navigate('/settings?tab=profile');
          }
        },
        visible: true,
      },
      {
        id: 'scaling-ladder',
        title: 'Multi-Target Scaling Ladder & Giveback Radar',
        category: 'LIVE_EXECUTION',
        categoryLabel: 'Live & Broker',
        summary:
          'Track T1 (+1R), T2 (+2R), and T3 Runner targets in real time, step-trail stop losses automatically, and catch profit giveback before winning trades turn into round-trip losses.',
        highlights: ['Step-R trailing ratchet', 'Live Giveback Threat Meter', 'MFE reach funnel analytics'],
        ctaLabel: 'Configure Scaling & Stops',
        icon: <TrendingUpRounded fontSize="small" />,
        accentColor: '#14b8a6',
        action: () => go('/settings?tab=execution'),
        visible: true,
      },
      {
        id: 'playbooks-analytics',
        title: 'Strategy Playbooks, Setup Variants & Edge Mining',
        category: 'ANALYTICS',
        categoryLabel: 'Analytics',
        summary:
          'Define parent strategies and custom child setup variants to measure empirical win rates, expectancy, drawdown curves, Monte Carlo forward cones, and What-If simulations.',
        highlights: ['Parent + custom child variants', 'Drawdown & Cumulative-R curves', 'What-If & Psychology leak cost'],
        ctaLabel: 'Open Playbooks',
        icon: <MenuBookRounded fontSize="small" />,
        accentColor: '#6366f1',
        action: () => go('/strategies'),
        visible: true,
      },
      {
        id: 'prop-guard-carplay',
        title: hasPropAccount ? 'Prop Firm Challenge Guard & CarPlay Siri Briefings' : 'CarPlay Siri Voice Briefings & Risk Guardrails',
        category: 'DISCIPLINE',
        categoryLabel: 'Discipline',
        summary: hasPropAccount
          ? 'Monitor daily loss & max trailing drawdown buffers in real time with automated pre-trade rule caps, plus trigger hands-free Apple CarPlay Siri briefings while driving.'
          : 'Set daily loss circuit breakers, revenge-trading cooldowns, and trigger hands-free Apple CarPlay Siri briefings via iOS Shortcuts.',
        highlights: hasPropAccount
          ? ['Live daily & max drawdown guard', '1-click Risk Calculator transfer', 'Hands-free Siri voice endpoints']
          : ['Anti-tilt & daily loss guardrails', '1-click Risk Calculator sizing', 'Hands-free Siri voice endpoints'],
        ctaLabel: hasPropAccount ? 'View Prop Accounts' : 'Configure Telegram & Siri',
        icon: hasPropAccount ? <ShieldRounded fontSize="small" /> : <DirectionsCarRounded fontSize="small" />,
        accentColor: '#ec4899',
        action: () => go(hasPropAccount ? '/accounts' : '/settings?tab=telegram'),
        visible: true,
      },
    ],
    [hasMt5Account, hasFyersAccount, hasPropAccount, caps.broker.isFyers, onOpenChecklist, onOpenCopilot]
  );

  const visibleFeatures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return features.filter((f) => {
      if (!f.visible) return false;
      if (selectedCategory !== 'ALL' && f.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.highlights.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [features, query, selectedCategory]);

  const handleResetQuickStart = () => {
    try {
      localStorage.removeItem(QUICK_START_DISMISSED_KEY);
      window.dispatchEvent(new Event('setupmint:quickstart-reset'));
    } catch {
      // ignore storage errors
    }
    if (!caps.isDemo) {
      void api.onboarding
        .updateState({ quickStartDismissed: false })
        .then(() => refreshUser())
        .catch(() => {});
    }
    go('/');
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      scroll="paper"
      slotProps={{
        paper: {
          sx: {
            borderRadius: 3,
            border: `1px solid ${muiTheme.palette.divider}`,
            backgroundImage: 'none',
          },
        },
      }}
    >
      <DialogTitle sx={{ pb: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Box
              sx={{
                width: 36,
                height: 36,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: alpha(muiTheme.palette.primary.main, 0.14),
                color: 'primary.main',
              }}
            >
              <ExploreRounded fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
                Explore SetupMint Features
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Quick-start guide to live broker bridges, Telegram cockpit, discipline gates, voice notes &amp; AI tools
              </Typography>
            </Box>
          </Box>
          <IconButton onClick={onClose} size="small" aria-label="Close feature guide">
            <CloseRounded />
          </IconButton>
        </Box>

        <Box sx={{ mt: 2, display: 'flex', gap: 1.25, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Search features, commands (/pin, /eod, MT5, checklist)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" sx={{ color: 'text.secondary' }} />
                  </InputAdornment>
                ),
              },
            }}
          />
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'All' },
              { id: 'LIVE_EXECUTION', label: 'Live & Broker' },
              { id: 'DISCIPLINE', label: 'Discipline' },
              { id: 'AI_VOICE', label: 'AI & Voice' },
              { id: 'ANALYTICS', label: 'Analytics' },
            ].map((cat) => (
              <Chip
                key={cat.id}
                label={cat.label}
                size="small"
                clickable
                onClick={() => setSelectedCategory(cat.id)}
                color={selectedCategory === cat.id ? 'primary' : 'default'}
                variant={selectedCategory === cat.id ? 'filled' : 'outlined'}
                sx={{ fontWeight: 700, fontSize: '0.72rem' }}
              />
            ))}
          </Box>
        </Box>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        <Grid container spacing={2}>
          {visibleFeatures.map((item) => (
            <Grid key={item.id} size={{ xs: 12, sm: 6 }}>
              <Card
                variant="outlined"
                sx={{
                  height: '100%',
                  borderRadius: 2.5,
                  borderColor: isDark ? alpha(item.accentColor, 0.25) : alpha(item.accentColor, 0.3),
                  bgcolor: isDark ? alpha(item.accentColor, 0.04) : alpha(item.accentColor, 0.025),
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <CardContent sx={{ p: 2, flex: 1, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                  <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box
                        sx={{
                          width: 30,
                          height: 30,
                          borderRadius: 1.5,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          bgcolor: alpha(item.accentColor, 0.16),
                          color: item.accentColor,
                          flexShrink: 0,
                        }}
                      >
                        {item.icon}
                      </Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                        {item.title}
                      </Typography>
                    </Box>
                    <Chip
                      label={item.categoryLabel}
                      size="small"
                      sx={{
                        height: 20,
                        fontSize: '0.625rem',
                        fontWeight: 700,
                        bgcolor: alpha(item.accentColor, 0.12),
                        color: item.accentColor,
                      }}
                    />
                  </Box>

                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                    {item.summary}
                  </Typography>

                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 'auto', pt: 0.5 }}>
                    {item.highlights.map((h) => (
                      <Chip
                        key={h}
                        label={h}
                        size="small"
                        variant="outlined"
                        sx={{
                          height: 20,
                          fontSize: '0.65rem',
                          fontWeight: 600,
                          borderColor: muiTheme.palette.divider,
                        }}
                      />
                    ))}
                  </Box>

                  <Box sx={{ pt: 0.5 }}>
                    <Button
                      size="small"
                      variant="outlined"
                      endIcon={<ArrowForwardRounded fontSize="small" />}
                      onClick={item.action}
                      sx={{
                        textTransform: 'none',
                        fontWeight: 700,
                        borderRadius: 1.5,
                        borderColor: alpha(item.accentColor, 0.45),
                        color: item.accentColor,
                        '&:hover': {
                          borderColor: item.accentColor,
                          bgcolor: alpha(item.accentColor, 0.1),
                        },
                      }}
                    >
                      {item.ctaLabel}
                    </Button>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>

        {visibleFeatures.length === 0 && (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              No features match &ldquo;{query}&rdquo;. Try searching for MT5, Telegram, checklist, voice, or AI.
            </Typography>
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Button
            size="small"
            color="inherit"
            startIcon={<RestartAltRounded fontSize="small" />}
            onClick={handleResetQuickStart}
            sx={{ textTransform: 'none', fontWeight: 600, color: 'text.secondary' }}
          >
            Show Dashboard Quick-Start Checklist
          </Button>
          {onOpenProductTour && (
            <Button
              size="small"
              variant="outlined"
              color="secondary"
              startIcon={<TourRounded fontSize="small" />}
              onClick={() => {
                onClose();
                onOpenProductTour();
              }}
              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
            >
              Take 1-Min Interactive Tour
            </Button>
          )}
          {onOpenWelcomeWizard && !caps.isDemo && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<AutoFixHighRounded fontSize="small" />}
              onClick={() => {
                onClose();
                onOpenWelcomeWizard();
              }}
              sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
            >
              Run 60-Sec Setup Wizard
            </Button>
          )}
        </Box>
        <Button variant="contained" size="small" onClick={onClose} sx={{ fontWeight: 700, borderRadius: 1.5 }}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
