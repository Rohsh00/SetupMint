import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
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
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CancelRounded from '@mui/icons-material/CancelRounded';
import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type IAccountAutoExecutionProfile,
  type ILiveWatcherSettings,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';

export function AutoExecutionAdvancedControls() {
  const { user, refreshUser } = useAuth();
  const { accounts } = useAccountScope();
  const queryClient = useQueryClient();

  const initial: ILiveWatcherSettings = {
    ...DEFAULT_LIVE_WATCHER_SETTINGS,
    ...(user?.liveWatcherSettings || {}),
  };

  const [autoBeEnabled, setAutoBeEnabled] = useState(Boolean(initial.autoBreakevenEnabled));
  const [autoBeTriggerR, setAutoBeTriggerR] = useState(initial.autoBreakevenTriggerR ?? 1.0);
  const [killSwitchEnabled, setKillSwitchEnabled] = useState(Boolean(initial.equityKillSwitchEnabled));
  const [dailyLossFlattenPct, setDailyLossFlattenPct] = useState(initial.dailyLossAutoFlattenPercent ?? 90);
  const [profitLockEnabled, setProfitLockEnabled] = useState(Boolean(initial.dailyProfitTargetLockEnabled));
  const [profitTargetAmt, setProfitTargetAmt] = useState(initial.dailyProfitTargetAmount ?? 0);
  const [profitTargetR, setProfitTargetR] = useState(initial.dailyProfitTargetR ?? 3.0);
  const [profitTargetAction, setProfitTargetAction] = useState<'LOCK_BE' | 'FLATTEN_AND_LOCK'>(
    initial.dailyProfitTargetAction || 'LOCK_BE'
  );

  const [nakedRescueEnabled, setNakedRescueEnabled] = useState(Boolean(initial.nakedSlAutoRescueEnabled));
  const [nakedGraceSec, setNakedGraceSec] = useState(initial.nakedSlGraceSeconds ?? 45);
  const [nakedRiskPct, setNakedRiskPct] = useState(initial.nakedSlRiskPercent ?? 1.0);
  const [nakedDefaultPts, setNakedDefaultPts] = useState(initial.nakedSlDefaultPoints ?? 25);

  const [newsPolicy, setNewsPolicy] = useState<'LOCK_BE_IF_GREEN' | 'PARTIAL_50_AND_BE' | 'AUTO_FLATTEN_BEFORE_NEWS'>(
    initial.newsBlackoutPolicy || 'LOCK_BE_IF_GREEN'
  );
  const [newsMinsBefore, setNewsMinsBefore] = useState(initial.newsBlackoutMinutesBefore ?? 3);
  const [weekendShield, setWeekendShield] = useState(Boolean(initial.weekendGapShieldEnabled));
  const [weekendMins, setWeekendMins] = useState(initial.weekendFlattenMinutesBeforeClose ?? 15);
  const [stagEnabled, setStagEnabled] = useState(Boolean(initial.stagnationAutoExitEnabled));
  const [stagMins, setStagMins] = useState(initial.stagnationMinutes ?? 45);
  const [stagMaxR, setStagMaxR] = useState(initial.stagnationMaxMoveR ?? 0.3);

  const [confirmMode, setConfirmMode] = useState<'FULL_AUTO' | 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT'>(
    initial.executionConfirmationMode || 'FULL_AUTO'
  );
  const [countdownSec, setCountdownSec] = useState(initial.countdownAbortSeconds ?? 25);
  const [limitFallbackSec, setLimitFallbackSec] = useState(initial.limitFallbackToMarketSeconds ?? 15);

  const [webhookEnabled, setWebhookEnabled] = useState(Boolean(initial.webhookAutoEntryEnabled));
  const [webhookSecret, setWebhookSecret] = useState(initial.webhookExecutionSecret || '');
  const [webhookAccountId, setWebhookAccountId] = useState(initial.webhookDefaultAccountId || '');
  const [webhookRiskPct, setWebhookRiskPct] = useState(initial.webhookDefaultRiskPercent ?? 1.0);

  const [savingGlobal, setSavingGlobal] = useState(false);
  const [rotatingSecret, setRotatingSecret] = useState(false);

  // Per-Account Override Profile state (Feature #4)
  const [selectedProfileAccountId, setSelectedProfileAccountId] = useState<string>(accounts[0]?.id || '');
  const [accProfile, setAccProfile] = useState<IAccountAutoExecutionProfile>({ enabled: false });
  const [savingAccProfile, setSavingAccProfile] = useState(false);

  useEffect(() => {
    if (!selectedProfileAccountId && accounts.length > 0) {
      setSelectedProfileAccountId(accounts[0].id);
    }
  }, [accounts, selectedProfileAccountId]);

  const { data: accProfileRes } = useQuery({
    queryKey: ['auto-exec-account-profile', selectedProfileAccountId],
    queryFn: () => api.autoExecution.getAccountProfile(selectedProfileAccountId),
    enabled: Boolean(selectedProfileAccountId),
  });

  useEffect(() => {
    if (accProfileRes?.profile) {
      setAccProfile(accProfileRes.profile);
    }
  }, [accProfileRes]);

  const { data: pendingRes, refetch: refetchPending } = useQuery({
    queryKey: ['auto-exec-pending-approvals'],
    queryFn: () => api.autoExecution.listPendingApprovals(),
    refetchInterval: 10000,
  });

  const pendingApprovals = pendingRes?.approvals || [];

  const handleSaveGlobalGuards = async () => {
    setSavingGlobal(true);
    try {
      await api.settings.updateProfile({
        liveWatcherSettings: {
          autoBreakevenEnabled: autoBeEnabled,
          autoBreakevenTriggerR: Number(autoBeTriggerR),
          equityKillSwitchEnabled: killSwitchEnabled,
          dailyLossAutoFlattenPercent: Number(dailyLossFlattenPct),
          dailyProfitTargetLockEnabled: profitLockEnabled,
          dailyProfitTargetAmount: Number(profitTargetAmt),
          dailyProfitTargetR: Number(profitTargetR),
          dailyProfitTargetAction: profitTargetAction,
          nakedSlAutoRescueEnabled: nakedRescueEnabled,
          nakedSlGraceSeconds: Number(nakedGraceSec),
          nakedSlRiskPercent: Number(nakedRiskPct),
          nakedSlDefaultPoints: Number(nakedDefaultPts),
          newsBlackoutPolicy: newsPolicy,
          newsBlackoutMinutesBefore: Number(newsMinsBefore),
          weekendGapShieldEnabled: weekendShield,
          weekendFlattenMinutesBeforeClose: Number(weekendMins),
          stagnationAutoExitEnabled: stagEnabled,
          stagnationMinutes: Number(stagMins),
          stagnationMaxMoveR: Number(stagMaxR),
          executionConfirmationMode: confirmMode,
          countdownAbortSeconds: Number(countdownSec),
          limitFallbackToMarketSeconds: Number(limitFallbackSec),
          webhookAutoEntryEnabled: webhookEnabled,
          webhookDefaultAccountId: webhookAccountId || undefined,
          webhookDefaultRiskPercent: Number(webhookRiskPct),
        },
      });
      await refreshUser();
      toast.success('Auto-Execution Suite guards saved!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save Auto-Execution Suite settings.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleSaveAccountProfile = async () => {
    if (!selectedProfileAccountId) return;
    setSavingAccProfile(true);
    try {
      await api.autoExecution.saveAccountProfile(selectedProfileAccountId, accProfile);
      queryClient.invalidateQueries({ queryKey: ['auto-exec-account-profile', selectedProfileAccountId] });
      toast.success('Per-account Auto-Execution profile saved!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save account profile.');
    } finally {
      setSavingAccProfile(false);
    }
  };

  const handleRotateWebhookSecret = async () => {
    setRotatingSecret(true);
    try {
      const res = await api.autoExecution.rotateWebhookSecret();
      setWebhookSecret(res.secret);
      setWebhookEnabled(res.enabled);
      await refreshUser();
      toast.success('Generated new TradingView webhook secret!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate webhook secret.');
    } finally {
      setRotatingSecret(false);
    }
  };

  const handleResolvePending = async (id: string, decision: 'APPROVE' | 'SKIP' | 'CANCEL') => {
    try {
      const res = await api.autoExecution.resolveApproval(id, decision);
      toast.success(res.message);
      refetchPending();
      queryClient.invalidateQueries({ queryKey: ['auto-exec-audit-logs'] });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to resolve action.');
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const webhookUrl = webhookSecret ? `${origin}/api/v1/auto-execution/webhook/${webhookSecret}` : '';
  const samplePayload = JSON.stringify(
    {
      symbol: 'XAUUSD',
      direction: 'LONG',
      entryPrice: 2650.0,
      stopLoss: 2642.0,
      takeProfit: 2670.0,
      riskPercent: webhookRiskPct,
      strategyName: 'London Sweep',
    },
    null,
    2
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mt: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ShieldRounded color="primary" />
          <Typography variant="h6" sx={{ fontWeight: 900 }}>
            Institutional Auto-Execution Suite
          </Typography>
          <Chip size="small" color="primary" label="9 Active Guards" sx={{ fontWeight: 800, fontSize: '0.68rem' }} />
        </Box>
        <Button
          variant="contained"
          size="small"
          disabled={savingGlobal}
          onClick={handleSaveGlobalGuards}
          sx={{ fontWeight: 800, textTransform: 'none', borderRadius: 1.5 }}
        >
          {savingGlobal ? 'Saving...' : 'Save Suite Rules'}
        </Button>
      </Box>

      {/* Pending Semi-Auto Approvals Queue (Feature #7) */}
      {pendingApprovals.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: 2 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
            Pending Semi-Auto Execution Actions ({pendingApprovals.length})
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {pendingApprovals.map((item) => (
              <Box
                key={item.id}
                sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
              >
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {item.symbol} — {item.summary}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {item.reason} · Mode: {item.mode}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 0.75 }}>
                  <Button
                    size="small"
                    variant="contained"
                    color="success"
                    startIcon={<CheckCircleRounded />}
                    onClick={() => handleResolvePending(item.id, 'APPROVE')}
                    sx={{ textTransform: 'none', fontWeight: 700 }}
                  >
                    Execute
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    startIcon={<CancelRounded />}
                    onClick={() => handleResolvePending(item.id, item.mode === 'COUNTDOWN_ABORT' ? 'CANCEL' : 'SKIP')}
                    sx={{ textTransform: 'none', fontWeight: 700 }}
                  >
                    {item.mode === 'COUNTDOWN_ABORT' ? 'Cancel' : 'Skip'}
                  </Button>
                </Box>
              </Box>
            ))}
          </Box>
        </Alert>
      )}

      <Grid container spacing={2}>
        {/* 1. Standalone Auto-BE + Equity Kill-Switch & Green-Day Lock */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                1. Auto-Breakeven, Equity Kill-Switch &amp; Green-Day Lock
              </Typography>

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Standalone Auto-Breakeven
                </Typography>
                <Switch size="small" checked={autoBeEnabled} onChange={(e) => setAutoBeEnabled(e.target.checked)} />
              </Box>
              <TextField
                label="Auto-BE Trigger (R Multiple)"
                size="small"
                type="number"
                value={autoBeTriggerR}
                onChange={(e) => setAutoBeTriggerR(Number(e.target.value))}
                slotProps={{ htmlInput: { step: '0.1', min: '0.3' } }}
              />

              <Divider />

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Hard Daily / Prop Drawdown Kill-Switch
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Auto-flattens open trades before breaching daily loss limit
                  </Typography>
                </Box>
                <Switch size="small" color="error" checked={killSwitchEnabled} onChange={(e) => setKillSwitchEnabled(e.target.checked)} />
              </Box>
              <TextField
                label="Auto-Flatten at % of Daily Loss Limit"
                size="small"
                type="number"
                value={dailyLossFlattenPct}
                onChange={(e) => setDailyLossFlattenPct(Number(e.target.value))}
                slotProps={{ htmlInput: { min: 50, max: 100 } }}
              />

              <Divider />

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Green-Day Profit Target Lock
                </Typography>
                <Switch size="small" color="success" checked={profitLockEnabled} onChange={(e) => setProfitLockEnabled(e.target.checked)} />
              </Box>
              <Grid container spacing={1}>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Target Amount"
                    size="small"
                    fullWidth
                    type="number"
                    value={profitTargetAmt}
                    onChange={(e) => setProfitTargetAmt(Number(e.target.value))}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Target R"
                    size="small"
                    fullWidth
                    type="number"
                    value={profitTargetR}
                    onChange={(e) => setProfitTargetR(Number(e.target.value))}
                    slotProps={{ htmlInput: { step: '0.5', min: '0' } }}
                  />
                </Grid>
              </Grid>
              <FormControl size="small" fullWidth>
                <InputLabel>On Daily Profit Target Hit</InputLabel>
                <Select
                  label="On Daily Profit Target Hit"
                  value={profitTargetAction}
                  onChange={(e) => setProfitTargetAction(e.target.value as any)}
                >
                  <MenuItem value="LOCK_BE">Lock All Green Trades to Breakeven</MenuItem>
                  <MenuItem value="FLATTEN_AND_LOCK">Flatten All Open Positions &amp; Lock Green Day</MenuItem>
                </Select>
              </FormControl>
            </CardContent>
          </Card>
        </Grid>

        {/* 2. Naked SL Rescue, News Blackout, Weekend & Stagnation + Semi-Auto Mode */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                2. Naked SL Rescue, News/Weekend Shields &amp; Semi-Auto Mode
              </Typography>

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Naked Position Auto-SL Rescue
                </Typography>
                <Switch size="small" checked={nakedRescueEnabled} onChange={(e) => setNakedRescueEnabled(e.target.checked)} />
              </Box>
              <Grid container spacing={1}>
                <Grid size={{ xs: 4 }}>
                  <TextField label="Grace (s)" size="small" fullWidth type="number" value={nakedGraceSec} onChange={(e) => setNakedGraceSec(Number(e.target.value))} />
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <TextField label="Max Risk %" size="small" fullWidth type="number" value={nakedRiskPct} onChange={(e) => setNakedRiskPct(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} />
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <TextField label="Fallback Pts" size="small" fullWidth type="number" value={nakedDefaultPts} onChange={(e) => setNakedDefaultPts(Number(e.target.value))} />
                </Grid>
              </Grid>

              <Divider />

              <Grid container spacing={1}>
                <Grid size={{ xs: 8 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Pre-News Blackout Policy</InputLabel>
                    <Select
                      label="Pre-News Blackout Policy"
                      value={newsPolicy}
                      onChange={(e) => setNewsPolicy(e.target.value as any)}
                    >
                      <MenuItem value="LOCK_BE_IF_GREEN">Lock BE if ≥ +0.8R (Default)</MenuItem>
                      <MenuItem value="PARTIAL_50_AND_BE">Book 50% Partial + Lock BE</MenuItem>
                      <MenuItem value="AUTO_FLATTEN_BEFORE_NEWS">Prop Strict: Auto-Flatten 100% Before News</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <TextField label="Mins Before" size="small" fullWidth type="number" value={newsMinsBefore} onChange={(e) => setNewsMinsBefore(Number(e.target.value))} />
                </Grid>
              </Grid>

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Friday Weekend Gap Shield ({weekendMins}m before close)
                </Typography>
                <Switch size="small" checked={weekendShield} onChange={(e) => setWeekendShield(e.target.checked)} />
              </Box>

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Stagnation Time-Stop Auto-Exit
                </Typography>
                <Switch size="small" checked={stagEnabled} onChange={(e) => setStagEnabled(e.target.checked)} />
              </Box>
              {stagEnabled && (
                <Grid container spacing={1}>
                  <Grid size={{ xs: 6 }}>
                    <TextField label="Max Flat Mins" size="small" fullWidth type="number" value={stagMins} onChange={(e) => setStagMins(Number(e.target.value))} />
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <TextField label="Max Move (±R)" size="small" fullWidth type="number" value={stagMaxR} onChange={(e) => setStagMaxR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} />
                  </Grid>
                </Grid>
              )}

              <Divider />

              <Grid container spacing={1}>
                <Grid size={{ xs: 7 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Execution Confirmation Mode</InputLabel>
                    <Select
                      label="Execution Confirmation Mode"
                      value={confirmMode}
                      onChange={(e) => setConfirmMode(e.target.value as any)}
                    >
                      <MenuItem value="FULL_AUTO">Full Auto (Instant Broker Execution)</MenuItem>
                      <MenuItem value="COUNTDOWN_ABORT">Countdown-Abort (Cancel on Telegram)</MenuItem>
                      <MenuItem value="CONFIRM_TELEGRAM">Semi-Auto (Confirm on Telegram)</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 5 }}>
                  <TextField
                    label={confirmMode === 'COUNTDOWN_ABORT' ? 'Abort Window (s)' : 'Limit->Mkt Fallback (s)'}
                    size="small"
                    fullWidth
                    type="number"
                    value={confirmMode === 'COUNTDOWN_ABORT' ? countdownSec : limitFallbackSec}
                    onChange={(e) =>
                      confirmMode === 'COUNTDOWN_ABORT'
                        ? setCountdownSec(Number(e.target.value))
                        : setLimitFallbackSec(Number(e.target.value))
                    }
                  />
                </Grid>
              </Grid>
            </CardContent>
          </Card>
        </Grid>

        {/* 3. Per-Account Auto-Execution Profile Overrides (Feature #4) */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  3. Per-Account Auto-Execution Profiles
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!selectedProfileAccountId || savingAccProfile}
                  onClick={handleSaveAccountProfile}
                  sx={{ textTransform: 'none', fontWeight: 700 }}
                >
                  {savingAccProfile ? 'Saving...' : 'Save Account Profile'}
                </Button>
              </Box>

              <FormControl size="small" fullWidth>
                <InputLabel>Select Account</InputLabel>
                <Select
                  label="Select Account"
                  value={selectedProfileAccountId}
                  onChange={(e) => setSelectedProfileAccountId(e.target.value)}
                >
                  {accounts.map((a: any) => (
                    <MenuItem key={a.id} value={a.id}>
                      {a.name} ({a.baseCurrency})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Enable Custom Override for This Account
                </Typography>
                <Switch
                  size="small"
                  checked={Boolean(accProfile.enabled)}
                  onChange={(e) => setAccProfile((p) => ({ ...p, enabled: e.target.checked }))}
                />
              </Box>

              {accProfile.enabled && (
                <Grid container spacing={1}>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 0.75, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>Auto-Execute</Typography>
                      <Switch
                        size="small"
                        checked={Boolean(accProfile.defaultAutoExecute)}
                        onChange={(e) => setAccProfile((p) => ({ ...p, defaultAutoExecute: e.target.checked }))}
                      />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 0.75, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>Kill-Switch</Typography>
                      <Switch
                        size="small"
                        color="error"
                        checked={Boolean(accProfile.equityKillSwitchEnabled)}
                        onChange={(e) => setAccProfile((p) => ({ ...p, equityKillSwitchEnabled: e.target.checked }))}
                      />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <TextField
                      label="T1 Target R"
                      size="small"
                      fullWidth
                      type="number"
                      value={accProfile.t1MultipleR ?? ''}
                      onChange={(e) => setAccProfile((p) => ({ ...p, t1MultipleR: e.target.value ? Number(e.target.value) : undefined }))}
                      slotProps={{ htmlInput: { step: '0.1' } }}
                    />
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <TextField
                      label="Giveback Max %"
                      size="small"
                      fullWidth
                      type="number"
                      value={accProfile.givebackMaxPercent ?? ''}
                      onChange={(e) => setAccProfile((p) => ({ ...p, givebackMaxPercent: e.target.value ? Number(e.target.value) : undefined }))}
                    />
                  </Grid>
                  <Grid size={{ xs: 12 }}>
                    <FormControl size="small" fullWidth>
                      <InputLabel>Account News Policy</InputLabel>
                      <Select
                        label="Account News Policy"
                        value={accProfile.newsBlackoutPolicy || ''}
                        onChange={(e) => setAccProfile((p) => ({ ...p, newsBlackoutPolicy: (e.target.value || undefined) as any }))}
                      >
                        <MenuItem value="">Inherit Global Setting</MenuItem>
                        <MenuItem value="LOCK_BE_IF_GREEN">Lock BE if Green</MenuItem>
                        <MenuItem value="PARTIAL_50_AND_BE">Partial 50% + Lock BE</MenuItem>
                        <MenuItem value="AUTO_FLATTEN_BEFORE_NEWS">Auto-Flatten 100% Before News</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                </Grid>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* 4. Guarded TradingView Webhook Auto-Entry (Feature #9) */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <BoltRounded color="warning" sx={{ fontSize: 18 }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                    4. TradingView Guarded Auto-Entry Webhook
                  </Typography>
                </Box>
                <Switch size="small" checked={webhookEnabled} onChange={(e) => setWebhookEnabled(e.target.checked)} />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Signals pass Daily Loss, Max Open Trades, Macro News Blackout &amp; Risk-% Sizing before touching your broker.
              </Typography>

              <Grid container spacing={1}>
                <Grid size={{ xs: 7 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Default Target Account</InputLabel>
                    <Select
                      label="Default Target Account"
                      value={webhookAccountId}
                      onChange={(e) => setWebhookAccountId(e.target.value)}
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
                    value={webhookRiskPct}
                    onChange={(e) => setWebhookRiskPct(Number(e.target.value))}
                    slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '5' } }}
                  />
                </Grid>
              </Grid>

              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField
                  size="small"
                  fullWidth
                  label="Webhook Endpoint URL"
                  value={webhookUrl || 'Click Generate Secret to create your private URL'}
                  slotProps={{ input: { readOnly: true } }}
                />
                <Button
                  size="small"
                  variant="outlined"
                  disabled={rotatingSecret}
                  startIcon={rotatingSecret ? <CircularProgress size={14} /> : <RefreshRounded />}
                  onClick={handleRotateWebhookSecret}
                  sx={{ flexShrink: 0, textTransform: 'none', fontWeight: 700 }}
                >
                  {webhookSecret ? 'Rotate' : 'Generate'}
                </Button>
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
                  p: 1,
                  borderRadius: 1.5,
                  bgcolor: 'action.hover',
                  fontSize: '0.68rem',
                  overflowX: 'auto',
                }}
              >
                {samplePayload}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}
