import React, { useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import HubRounded from '@mui/icons-material/HubRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import AddCircleOutlineRounded from '@mui/icons-material/AddCircleOutlineRounded';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import type { ILiveWatcherSettings } from '@tradevault/shared';
import { api } from '../../../lib/api.js';
import { toast } from '../../../context/ToastContext.js';

interface RoutingAndWebhooksTabProps {
  draft: ILiveWatcherSettings;
  onPatch: (patch: Partial<ILiveWatcherSettings>) => void;
  accounts: any[];
  isAccountScope: boolean;
  disabled?: boolean;
  onRefreshUser: () => Promise<void>;
}

export function RoutingAndWebhooksTab({
  draft,
  onPatch,
  accounts,
  isAccountScope,
  disabled,
  onRefreshUser,
}: RoutingAndWebhooksTabProps) {
  const [rotatingSecret, setRotatingSecret] = useState(false);

  const handleRotateWebhookSecret = async () => {
    setRotatingSecret(true);
    try {
      const res = await api.autoExecution.rotateWebhookSecret();
      onPatch({ webhookExecutionSecret: res.secret, webhookAutoEntryEnabled: res.enabled });
      await onRefreshUser();
      toast.success('Generated new TradingView webhook secret!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate webhook secret.');
    } finally {
      setRotatingSecret(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const webhookUrl = draft.webhookExecutionSecret
    ? `${origin}/api/v1/auto-execution/webhook/${draft.webhookExecutionSecret}`
    : '';

  const samplePayload = JSON.stringify(
    {
      symbol: 'XAUUSD',
      direction: 'LONG',
      entryPrice: 2650.0,
      stopLoss: 2642.0,
      takeProfit: 2670.0,
      riskPercent: draft.webhookDefaultRiskPercent ?? 1.0,
      strategyName: 'London Sweep',
    },
    null,
    2
  );

  return (
    <Grid container spacing={2} sx={{ opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
      {/* 1. Confirmation Mode, Scale-In & Runtime */}
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
          <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <HubRounded color="primary" sx={{ fontSize: 20 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Confirmation Mode &amp; Order Resilience
              </Typography>
            </Box>

            <Grid container spacing={1}>
              <Grid size={{ xs: 7 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Execution Confirmation Mode</InputLabel>
                  <Select
                    label="Execution Confirmation Mode"
                    value={draft.executionConfirmationMode || 'FULL_AUTO'}
                    onChange={(e) => onPatch({ executionConfirmationMode: e.target.value as any })}
                  >
                    <MenuItem value="FULL_AUTO">Full Auto (Instant Broker Execution)</MenuItem>
                    <MenuItem value="COUNTDOWN_ABORT">Countdown-Abort (Cancel on Telegram)</MenuItem>
                    <MenuItem value="CONFIRM_TELEGRAM">Semi-Auto (Confirm on Telegram)</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid size={{ xs: 5 }}>
                <TextField
                  label={draft.executionConfirmationMode === 'COUNTDOWN_ABORT' ? 'Abort Window (s)' : 'Limit→Mkt Fallback (s)'}
                  size="small"
                  fullWidth
                  type="number"
                  value={
                    draft.executionConfirmationMode === 'COUNTDOWN_ABORT'
                      ? (draft.countdownAbortSeconds ?? 25)
                      : (draft.limitFallbackToMarketSeconds ?? 15)
                  }
                  onChange={(e) =>
                    draft.executionConfirmationMode === 'COUNTDOWN_ABORT'
                      ? onPatch({ countdownAbortSeconds: Number(e.target.value) })
                      : onPatch({ limitFallbackToMarketSeconds: Number(e.target.value) })
                  }
                />
              </Grid>
            </Grid>

            <Divider />

            {/* Risk-Free Scale-In (Pyramiding) */}
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <AddCircleOutlineRounded sx={{ color: 'success.main', fontSize: 18 }} />
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Risk-Free Scale-In (Pyramiding)
                </Typography>
              </Box>
              <Switch
                size="small"
                checked={Boolean(draft.scaleInEnabled)}
                onChange={(e) => onPatch({ scaleInEnabled: e.target.checked })}
              />
            </Box>
            {draft.scaleInEnabled && (
              <Grid container spacing={1}>
                <Grid size={{ xs: 4 }}>
                  <TextField
                    label="Trigger (R)"
                    size="small"
                    fullWidth
                    type="number"
                    value={draft.scaleInTriggerR ?? 1.5}
                    onChange={(e) => onPatch({ scaleInTriggerR: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.1' } }}
                  />
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <TextField
                    label="Add Size %"
                    size="small"
                    fullWidth
                    type="number"
                    value={draft.scaleInSizePercent ?? 50}
                    onChange={(e) => onPatch({ scaleInSizePercent: Number(e.target.value) })}
                  />
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Condition</InputLabel>
                    <Select
                      label="Condition"
                      value={draft.scaleInCondition || 'AFTER_TRUE_BE'}
                      onChange={(e) => onPatch({ scaleInCondition: e.target.value as any })}
                    >
                      <MenuItem value="AFTER_TRUE_BE">After BE</MenuItem>
                      <MenuItem value="AFTER_T1">After T1</MenuItem>
                      <MenuItem value="ALWAYS">Always</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>
            )}

            {!isAccountScope && (
              <>
                <Divider />
                <TextField
                  select
                  size="small"
                  label="Order Routing Algorithm"
                  value={draft.executionAlgorithm || 'PEGGED_CHASE'}
                  onChange={(e) => onPatch({ executionAlgorithm: e.target.value as any })}
                  fullWidth
                >
                  <MenuItem value="PEGGED_CHASE">Smart Pegged Limit with Chase (Recommended)</MenuItem>
                  <MenuItem value="TWAP_SLICING">TWAP Slicing (Time-Weighted Clips)</MenuItem>
                  <MenuItem value="INSTANT_MARKET">Instant Market Fill (Aggressive Sweep)</MenuItem>
                </TextField>

                <Grid container spacing={1}>
                  <Grid size={{ xs: 6 }}>
                    <TextField
                      label="Max Slippage (%)"
                      size="small"
                      fullWidth
                      type="number"
                      value={draft.maxSlippagePercent ?? 0.05}
                      onChange={(e) => onPatch({ maxSlippagePercent: Number(e.target.value) })}
                      slotProps={{ htmlInput: { step: '0.01' } }}
                    />
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <TextField
                      label="Max Slippage (Pts)"
                      size="small"
                      fullWidth
                      type="number"
                      value={draft.maxSlippagePoints ?? 2}
                      onChange={(e) => onPatch({ maxSlippagePoints: Number(e.target.value) })}
                      slotProps={{ htmlInput: { step: '0.5' } }}
                    />
                  </Grid>
                </Grid>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Spread Surge Shield ({draft.spreadSurgeMultiplier ?? 2.0}x normal spread)
                  </Typography>
                  <Switch
                    size="small"
                    checked={Boolean(draft.spreadSurgeProtectionEnabled)}
                    onChange={(e) => onPatch({ spreadSurgeProtectionEnabled: e.target.checked })}
                  />
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Anti-Loop Order Storm Limiter ({draft.orderRateLimitPer5Sec ?? 3} / 5s)
                  </Typography>
                  <Switch
                    size="small"
                    checked={Boolean(draft.antiLoopProtectionEnabled)}
                    onChange={(e) => onPatch({ antiLoopProtectionEnabled: e.target.checked })}
                  />
                </Box>

                <Divider />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    24/7 Cloud Server-Side Worker Execution
                  </Typography>
                  <Switch
                    size="small"
                    checked={Boolean(draft.serverSideExecutionEnabled)}
                    onChange={(e) => onPatch({ serverSideExecutionEnabled: e.target.checked })}
                  />
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Paper Execution Mode (Dry-Run Simulation)
                  </Typography>
                  <Switch
                    size="small"
                    color="warning"
                    checked={Boolean(draft.paperExecutionMode)}
                    onChange={(e) => onPatch({ paperExecutionMode: e.target.checked })}
                  />
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Telegram Receipt on Every Auto-Execution
                  </Typography>
                  <Switch
                    size="small"
                    checked={Boolean(draft.telegramNotifyOnAutoExecution)}
                    onChange={(e) => onPatch({ telegramNotifyOnAutoExecution: e.target.checked })}
                  />
                </Box>
              </>
            )}
          </CardContent>
        </Card>
      </Grid>

      {/* 2. TradingView Guarded Webhook Auto-Entry */}
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
          <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <BoltRounded color="warning" sx={{ fontSize: 20 }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  TradingView Guarded Auto-Entry Webhook
                </Typography>
              </Box>
              <Switch
                size="small"
                disabled={isAccountScope}
                checked={Boolean(draft.webhookAutoEntryEnabled)}
                onChange={(e) => onPatch({ webhookAutoEntryEnabled: e.target.checked })}
              />
            </Box>
            <Typography variant="caption" color="text.secondary">
              {isAccountScope
                ? 'Webhook endpoint is configured at the Global level. Switch to Global Default above to edit.'
                : 'Incoming alerts pass Daily Loss, Max Open Trades, Macro News Blackout & Risk-% Sizing before touching your broker.'}
            </Typography>

            <Grid container spacing={1}>
              <Grid size={{ xs: 7 }}>
                <FormControl size="small" fullWidth disabled={isAccountScope}>
                  <InputLabel>Default Target Account</InputLabel>
                  <Select
                    label="Default Target Account"
                    value={draft.webhookDefaultAccountId || ''}
                    onChange={(e) => onPatch({ webhookDefaultAccountId: e.target.value || undefined })}
                  >
                    <MenuItem value="">Primary Active Broker Account</MenuItem>
                    {accounts.map((a: any) => (
                      <MenuItem key={a.id} value={a.id}>
                        {a.name} ({a.baseCurrency})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid size={{ xs: 5 }}>
                <TextField
                  label="Default Risk %"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={isAccountScope}
                  value={draft.webhookDefaultRiskPercent ?? 1.0}
                  onChange={(e) => onPatch({ webhookDefaultRiskPercent: Number(e.target.value) })}
                  slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '5' } }}
                />
              </Grid>
            </Grid>

            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <TextField
                size="small"
                fullWidth
                label="Webhook Endpoint URL"
                value={webhookUrl || 'Click Generate to create your private URL'}
                slotProps={{ input: { readOnly: true } }}
              />
              {!isAccountScope && (
                <Button
                  size="small"
                  variant="outlined"
                  disabled={rotatingSecret}
                  startIcon={rotatingSecret ? <CircularProgress size={14} /> : <RefreshRounded />}
                  onClick={handleRotateWebhookSecret}
                  sx={{ flexShrink: 0, textTransform: 'none', fontWeight: 700 }}
                >
                  {draft.webhookExecutionSecret ? 'Rotate' : 'Generate'}
                </Button>
              )}
              {webhookUrl && (
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<ContentCopyRounded />}
                  onClick={() => {
                    navigator.clipboard.writeText(webhookUrl);
                    toast.success('Webhook URL copied!');
                  }}
                  sx={{ flexShrink: 0, textTransform: 'none', fontWeight: 700 }}
                >
                  Copy
                </Button>
              )}
            </Box>

            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1.25,
                borderRadius: 1.5,
                bgcolor: 'action.hover',
                fontSize: '0.7rem',
                overflowX: 'auto',
              }}
            >
              {samplePayload}
            </Box>
          </CardContent>
        </Card>
      </Grid>
    </Grid>
  );
}
