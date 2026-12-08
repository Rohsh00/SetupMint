import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  IconButton,
  LinearProgress,
  Chip,
  Grid,
  Tooltip,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import RadioButtonUncheckedRounded from '@mui/icons-material/RadioButtonUncheckedRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import ExploreRounded from '@mui/icons-material/ExploreRounded';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope, useAccountCapabilities } from '../../context/AccountScopeContext.js';

export const QUICK_START_DISMISSED_KEY = 'setupmint_quickstart_dismissed_v1';

export interface QuickStartOnboardingCardProps {
  totalTrades: number;
  onOpenTradeModal?: () => void;
  onOpenFeatureGuide?: () => void;
}

interface QuickStartStep {
  id: string;
  title: string;
  subtitle: string;
  completed: boolean;
  ctaLabel: string;
  onAction: () => void;
}

export function QuickStartOnboardingCard({
  totalTrades,
  onOpenTradeModal,
  onOpenFeatureGuide,
}: QuickStartOnboardingCardProps) {
  const navigate = useNavigate();
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const { user } = useAuth();
  const { accounts, queryParams } = useAccountScope();
  const caps = useAccountCapabilities();

  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(QUICK_START_DISMISSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onReset = () => setDismissed(false);
    window.addEventListener('setupmint:quickstart-reset', onReset);
    return () => window.removeEventListener('setupmint:quickstart-reset', onReset);
  }, []);

  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies', 'quickstart-check', queryParams],
    queryFn: () => api.strategies.list(queryParams),
    staleTime: 5 * 60 * 1000,
    enabled: !dismissed && !caps.isArchived,
  });

  const activeMt5Accounts = useMemo(
    () =>
      accounts.filter(
        (a: any) =>
          a.status !== 'ARCHIVED' &&
          (a.profile?.executionAdapterKey === 'ELEFIN_MT5' ||
            a.accountType === 'PROP_FIRM' ||
            a.baseCurrency === 'USD' ||
            /mt5|elefin|the5ers|ftmo/i.test(`${a.broker || ''} ${a.name || ''}`))
      ),
    [accounts]
  );

  const primaryMt5Account = activeMt5Accounts[0];

  const { data: mt5Webhook } = useQuery({
    queryKey: ['mt5-webhook-quickstart', primaryMt5Account?.id],
    queryFn: () => api.accounts.getMt5Webhook(primaryMt5Account!.id),
    staleTime: 5 * 60 * 1000,
    enabled: Boolean(!dismissed && !caps.isArchived && !caps.isDemo && primaryMt5Account?.id),
  });

  const { data: fyersStatus } = useQuery({
    queryKey: ['fyers-status-quickstart'],
    queryFn: () => api.integrations.fyersStatus(),
    staleTime: 5 * 60 * 1000,
    enabled: Boolean(!dismissed && !caps.isArchived && !caps.isDemo && !primaryMt5Account && caps.broker.isFyers),
  });

  const steps: QuickStartStep[] = useMemo(() => {
    const isTelegramConnected = Boolean(
      user?.liveWatcherSettings?.telegramBotToken && user?.liveWatcherSettings?.telegramChatId
    );
    const isChecklistConfigured = Boolean(
      user?.preTradeChecklistSettings &&
        user.preTradeChecklistSettings.enforcementMode !== 'OFF' &&
        (user.preTradeChecklistSettings.globalRules?.length || 0) > 0
    );
    const isBrokerConnected = primaryMt5Account
      ? Boolean(mt5Webhook?.hasSecret || mt5Webhook?.eaActive)
      : Boolean((fyersStatus as any)?.connected || (fyersStatus as any)?.isConnected);

    const list: QuickStartStep[] = [];

    if (!caps.isDemo) {
      list.push({
        id: 'broker',
        title: primaryMt5Account ? 'Connect MT5 2-Way Bridge' : 'Connect Live Broker Sync',
        subtitle: primaryMt5Account
          ? mt5Webhook?.eaActive
            ? 'MT5 Bridge EA is streaming live ticks'
            : 'Download your pre-configured .mq5 EA for exact live ticks & auto-sync'
          : 'Auto-sync live trades, funds & real-time execution controls',
        completed: isBrokerConnected,
        ctaLabel: primaryMt5Account ? 'Setup MT5 EA' : 'Connect Broker',
        onAction: () => navigate('/settings?tab=brokers'),
      });
    }

    list.push(
      {
        id: 'telegram',
        title: 'Link Telegram Live Cockpit',
        subtitle: 'Pin live prices (/pin), 1-tap orders & SL control, and /eod voice debriefs',
        completed: isTelegramConnected,
        ctaLabel: 'Connect Telegram',
        onAction: () => navigate('/settings?tab=telegram'),
      },
      {
        id: 'checklist',
        title: 'Configure Pre-Trade Checklist Gate',
        subtitle: 'Enforce your 3-layer Go/No-Go checklist across Web & Telegram',
        completed: isChecklistConfigured,
        ctaLabel: 'Customize Rules',
        onAction: () => navigate('/settings?tab=risk'),
      },
      {
        id: 'strategy',
        title: 'Create First Strategy Playbook',
        subtitle: 'Track empirical win rate, expectancy & child setup variants',
        completed: Array.isArray(strategies) && strategies.length > 0,
        ctaLabel: 'Open Playbooks',
        onAction: () => navigate('/strategies'),
      },
      {
        id: 'first-trade',
        title: 'Log or Sync Your First Trade',
        subtitle: 'Unlock equity curves, MAE/MFE excursion, and AI Coach insights',
        completed: totalTrades > 0,
        ctaLabel: 'Log Trade',
        onAction: () => {
          if (onOpenTradeModal) {
            onOpenTradeModal();
          } else {
            navigate('/trades');
          }
        },
      }
    );

    return list;
  }, [
    user,
    caps.isDemo,
    primaryMt5Account,
    mt5Webhook,
    fyersStatus,
    strategies,
    totalTrades,
    navigate,
    onOpenTradeModal,
  ]);

  const completedCount = steps.filter((s) => s.completed).length;
  const allCompleted = completedCount === steps.length;
  const progressPct = Math.round((completedCount / Math.max(1, steps.length)) * 100);

  // Hide cleanly when dismissed, archived, or already 100% completed
  if (dismissed || caps.isArchived || allCompleted) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(QUICK_START_DISMISSED_KEY, 'true');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2.5,
        borderColor: isDark ? alpha(muiTheme.palette.primary.main, 0.32) : alpha(muiTheme.palette.primary.main, 0.35),
        background: isDark
          ? `linear-gradient(135deg, ${alpha(muiTheme.palette.primary.main, 0.08)} 0%, rgba(15, 23, 42, 0.65) 100%)`
          : `linear-gradient(135deg, ${alpha(muiTheme.palette.primary.main, 0.06)} 0%, rgba(255, 255, 255, 0.95) 100%)`,
      }}
    >
      <CardContent sx={{ p: 2.25, '&:last-child': { pb: 2.25 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1.25 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <RocketLaunchRounded sx={{ color: 'primary.main', fontSize: 20 }} />
            <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
              Quick-Start Setup
            </Typography>
            <Chip
              label={`${completedCount}/${steps.length} complete`}
              size="small"
              color="primary"
              variant="outlined"
              sx={{ height: 22, fontWeight: 700, fontSize: '0.7rem' }}
            />
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            {onOpenFeatureGuide && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<ExploreRounded fontSize="small" />}
                onClick={onOpenFeatureGuide}
                sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5, fontSize: '0.75rem' }}
              >
                Explore All Features
              </Button>
            )}
            <Tooltip title="Dismiss Quick-Start checklist (can be re-opened anytime from Feature Guide)" arrow>
              <IconButton size="small" onClick={handleDismiss} aria-label="Dismiss Quick-Start checklist">
                <CloseRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        <LinearProgress
          variant="determinate"
          value={progressPct}
          sx={{
            height: 6,
            borderRadius: 3,
            mb: 2,
            bgcolor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
          }}
        />

        <Grid container spacing={1.25}>
          {steps.map((step) => (
            <Grid key={step.id} size={{ xs: 12, sm: 6, lg: 'grow' }}>
              <Box
                onClick={step.completed ? undefined : step.onAction}
                sx={{
                  p: 1.5,
                  height: '100%',
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: step.completed
                    ? alpha(muiTheme.palette.success.main, 0.35)
                    : muiTheme.palette.divider,
                  bgcolor: step.completed
                    ? alpha(muiTheme.palette.success.main, isDark ? 0.08 : 0.05)
                    : isDark
                    ? 'rgba(15, 23, 42, 0.5)'
                    : 'rgba(255, 255, 255, 0.85)',
                  cursor: step.completed ? 'default' : 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 0.75,
                  transition: 'border-color 0.15s ease, transform 0.15s ease',
                  ...(!step.completed
                    ? {
                        '&:hover': {
                          borderColor: muiTheme.palette.primary.main,
                          transform: 'translateY(-1px)',
                        },
                      }
                    : {}),
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  {step.completed ? (
                    <CheckCircleRounded sx={{ fontSize: 18, color: 'success.main', flexShrink: 0 }} />
                  ) : (
                    <RadioButtonUncheckedRounded sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
                  )}
                  <Typography
                    variant="body2"
                    sx={{
                      fontWeight: 700,
                      fontSize: '0.8rem',
                      textDecoration: step.completed ? 'line-through' : 'none',
                      color: step.completed ? 'text.secondary' : 'text.primary',
                    }}
                  >
                    {step.title}
                  </Typography>
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.4, flex: 1 }}>
                  {step.subtitle}
                </Typography>
                {!step.completed && (
                  <Box sx={{ pt: 0.25 }}>
                    <Typography
                      variant="caption"
                      sx={{
                        fontWeight: 700,
                        color: 'primary.main',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.35,
                      }}
                    >
                      {step.ctaLabel}
                      <ArrowForwardRounded sx={{ fontSize: 13 }} />
                    </Typography>
                  </Box>
                )}
              </Box>
            </Grid>
          ))}
        </Grid>
      </CardContent>
    </Card>
  );
}
