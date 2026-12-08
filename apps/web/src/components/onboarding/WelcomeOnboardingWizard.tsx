import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Button,
  Stepper,
  Step,
  StepLabel,
  Grid,
  TextField,
  MenuItem,
  Card,
  CardContent,
  Chip,
  Switch,
  FormControlLabel,
  Alert,
  IconButton,
  CircularProgress,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import MenuBookRounded from '@mui/icons-material/MenuBookRounded';
import UploadFileRounded from '@mui/icons-material/UploadFileRounded';
import SyncRounded from '@mui/icons-material/SyncRounded';
import AddCircleOutlineRounded from '@mui/icons-material/AddCircleOutlineRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import TourRounded from '@mui/icons-material/TourRounded';
import {
  CHECKLIST_RULE_PRESETS,
  ChecklistPresetKey,
  PROP_FIRM_ONBOARDING_PRESETS,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';

export interface WelcomeOnboardingWizardProps {
  open: boolean;
  onClose: () => void;
  onOpenTradeModal?: () => void;
  onStartTour?: () => void;
}

const STEPS = ['Account & Capital', 'Risk, Checklist & Playbooks', 'Start Tracking'];

const BROKER_QUICK_PICKS: Record<string, string[]> = {
  FOREX: ['MetaTrader 5 (MT5)', 'Exness', 'IC Markets', 'Pepperstone', 'OANDA'],
  PROP_FIRM: ['The5ers', 'FTMO', 'FundedNext', 'FundingPips', 'Apex'],
  FUTURES_OPTIONS: ['FYERS', 'Zerodha', 'Dhan', 'Upstox', 'Angel One'],
  EQUITY: ['FYERS', 'Zerodha', 'Upstox', 'Interactive Brokers'],
  COMMODITY: ['FYERS', 'Zerodha', 'MetaTrader 5 (MT5)'],
  CRYPTO: ['Binance', 'Bybit', 'Delta Exchange', 'MetaTrader 5 (MT5)'],
  OTHER: ['Manual', 'MT5', 'FYERS'],
};

function getCurrencySym(curr: string): string {
  const c = (curr || 'USD').toUpperCase();
  if (c === 'INR') return '₹';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  return '$';
}

export function WelcomeOnboardingWizard({
  open,
  onClose,
  onOpenTradeModal,
  onStartTour,
}: WelcomeOnboardingWizardProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, refreshUser } = useAuth();
  const { accounts, refetchAccounts } = useAccountScope();

  const starterAccount = useMemo(
    () => accounts.find((a: any) => a.status !== 'ARCHIVED') || accounts[0] || null,
    [accounts]
  );

  const [activeStep, setActiveStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [skipping, setSkipping] = useState(false);

  // Step 1 state
  const [accountName, setAccountName] = useState('Primary Trading Account');
  const [accountType, setAccountType] = useState<string>('FOREX');
  const [broker, setBroker] = useState('MetaTrader 5 (MT5)');
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [initialBalance, setInitialBalance] = useState<string>('10000');
  const [propPresetKey, setPropPresetKey] = useState<string>('THE5ERS_10K');
  const [propDailyLossPct, setPropDailyLossPct] = useState<string>('5');
  const [propMaxLossPct, setPropMaxLossPct] = useState<string>('10');
  const [propTargetPct, setPropTargetPct] = useState<string>('8');

  // Step 2 state
  const [riskProfile, setRiskProfile] = useState<'CONSERVATIVE' | 'STANDARD' | 'AGGRESSIVE'>('STANDARD');
  const [checklistPreset, setChecklistPreset] = useState<ChecklistPresetKey | 'NONE'>('SMC_PRICE_ACTION');
  const [seedPlaybooks, setSeedPlaybooks] = useState(true);
  const [playbookPack, setPlaybookPack] = useState<'GLOBAL_SMC' | 'INDIA_FNO'>('GLOBAL_SMC');

  // Step 3 result summary
  const [completionResult, setCompletionResult] = useState<{
    seededStrategiesCount: number;
    accountName: string;
  } | null>(null);

  // Hydrate initial values from starter account whenever modal opens
  useEffect(() => {
    if (!open) return;
    setActiveStep(0);
    setCompletionResult(null);

    if (starterAccount) {
      const aType = starterAccount.accountType || 'FOREX';
      const aCurr = (starterAccount.baseCurrency || user?.baseCurrency || 'USD').toUpperCase();
      setAccountName(starterAccount.name || 'Primary Trading Account');
      setAccountType(aType);
      setBroker(starterAccount.broker || (aCurr === 'INR' ? 'FYERS' : 'MetaTrader 5 (MT5)'));
      setBaseCurrency(aCurr);
      const rawBal = Number(starterAccount.initialBalance ?? 10000);
      setInitialBalance(Number.isFinite(rawBal) && rawBal > 0 ? String(rawBal) : aCurr === 'INR' ? '100000' : '10000');

      const isIndia = aCurr === 'INR' || ['FUTURES_OPTIONS', 'EQUITY'].includes(aType);
      if (aType === 'PROP_FIRM') {
        setChecklistPreset('PROP_SURVIVAL');
        setRiskProfile('CONSERVATIVE');
        setPlaybookPack('GLOBAL_SMC');
      } else if (isIndia) {
        setChecklistPreset('INDIA_FNO_DISCIPLINE');
        setRiskProfile('STANDARD');
        setPlaybookPack('INDIA_FNO');
      } else {
        setChecklistPreset('SMC_PRICE_ACTION');
        setRiskProfile('STANDARD');
        setPlaybookPack('GLOBAL_SMC');
      }
    }
  }, [open, starterAccount, user?.baseCurrency]);

  const handleAccountTypeChange = (nextType: string) => {
    setAccountType(nextType);
    if (nextType === 'FUTURES_OPTIONS' || nextType === 'EQUITY') {
      setBaseCurrency('INR');
      if (Number(initialBalance) === 10000) setInitialBalance('100000');
      setBroker('FYERS');
      setChecklistPreset('INDIA_FNO_DISCIPLINE');
      setPlaybookPack('INDIA_FNO');
    } else if (nextType === 'PROP_FIRM') {
      setBaseCurrency('USD');
      const preset = PROP_FIRM_ONBOARDING_PRESETS.find((p) => p.key === propPresetKey) || PROP_FIRM_ONBOARDING_PRESETS[1];
      setBroker(preset.brokerLabel);
      setInitialBalance(String(preset.initialBalance));
      setPropDailyLossPct(String(preset.dailyLossLimitPercent));
      setPropMaxLossPct(String(preset.maxLossLimitPercent));
      setPropTargetPct(String(preset.targetProfitPercent));
      setChecklistPreset('PROP_SURVIVAL');
      setRiskProfile('CONSERVATIVE');
      setPlaybookPack('GLOBAL_SMC');
    } else {
      setBaseCurrency('USD');
      if (Number(initialBalance) === 100000) setInitialBalance('10000');
      setBroker(nextType === 'CRYPTO' ? 'Binance' : 'MetaTrader 5 (MT5)');
      setChecklistPreset('SMC_PRICE_ACTION');
      setPlaybookPack('GLOBAL_SMC');
    }
  };

  const handleApplyPropPreset = (key: string) => {
    setPropPresetKey(key);
    const preset = PROP_FIRM_ONBOARDING_PRESETS.find((p) => p.key === key);
    if (preset) {
      setBroker(preset.brokerLabel);
      setAccountName(`${preset.brokerLabel} ${preset.planName.split('(')[0].trim()}`);
      setInitialBalance(String(preset.initialBalance));
      setPropDailyLossPct(String(preset.dailyLossLimitPercent));
      setPropMaxLossPct(String(preset.maxLossLimitPercent));
      setPropTargetPct(String(preset.targetProfitPercent));
    }
  };

  const parsedBalance = Math.max(0, Number(initialBalance) || 0);
  const currSym = getCurrencySym(baseCurrency);
  const brokerSuggestions = BROKER_QUICK_PICKS[accountType] || BROKER_QUICK_PICKS.OTHER;

  const handleSkip = async () => {
    setSkipping(true);
    try {
      await api.onboarding.updateState({ skipped: true, needsWelcomeWizard: false });
      await refreshUser();
    } catch {
      // non-blocking
    } finally {
      setSkipping(false);
      onClose();
    }
  };

  const handleCompleteSetup = async () => {
    if (!accountName.trim() || !broker.trim()) {
      toast.warning('Please enter your account name and broker.');
      setActiveStep(0);
      return;
    }

    setSaving(true);
    try {
      const selectedProp = PROP_FIRM_ONBOARDING_PRESETS.find((p) => p.key === propPresetKey);
      const res = await api.onboarding.complete({
        account: {
          accountId: starterAccount?.id || starterAccount?._id,
          name: accountName.trim(),
          broker: broker.trim(),
          accountType,
          baseCurrency: baseCurrency.toUpperCase(),
          initialBalance: parsedBalance > 0 ? parsedBalance : 10000,
          ...(accountType === 'PROP_FIRM'
            ? {
                propFirmPresetKey: propPresetKey,
                propFirmCustom: {
                  firm: selectedProp?.firm || 'CUSTOM',
                  planName: selectedProp?.planName || `${broker.trim()} Challenge`,
                  dailyLossLimitPercent: Number(propDailyLossPct) || 5,
                  maxLossLimitPercent: Number(propMaxLossPct) || 10,
                  targetProfitPercent: Number(propTargetPct) || 8,
                  minTradingDays: selectedProp?.minTradingDays ?? 3,
                },
              }
            : {}),
        },
        riskProfile,
        checklistPreset,
        seedStarterPlaybooks: seedPlaybooks,
        playbookPack,
      });

      await Promise.all([
        refreshUser(),
        refetchAccounts(),
        queryClient.invalidateQueries({ queryKey: ['strategies'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
      ]);

      setCompletionResult({
        seededStrategiesCount: res.seededStrategiesCount || 0,
        accountName: accountName.trim(),
      });
      toast.success('Workspace configured! Pick how you want to load your first trades.');
      setActiveStep(2);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save onboarding setup');
    } finally {
      setSaving(false);
    }
  };

  const handleFinishAction = (action: 'IMPORT' | 'BROKER' | 'MANUAL' | 'DASHBOARD') => {
    onClose();
    if (action === 'IMPORT') {
      navigate('/reports');
    } else if (action === 'BROKER') {
      navigate('/settings?tab=brokers');
    } else if (action === 'MANUAL') {
      if (onOpenTradeModal) {
        onOpenTradeModal();
      } else {
        navigate('/trades');
      }
    } else {
      navigate('/');
    }
  };

  const previewPlaybooks =
    playbookPack === 'INDIA_FNO'
      ? [
          'Opening Range Breakout (ORB — First 15m)',
          'Intraday Index Trend Continuation (VWAP + 20 EMA)',
          'Mean Reversion Fade at Exhaustion Extremes',
        ]
      : [
          'Bullish HTF Retracement — LTF Liquidity Sweep',
          'Bearish HTF Retracement — LTF Liquidity Sweep',
          'London / NY Killzone Opening Range Breakout',
        ];

  return (
    <Dialog
      open={open}
      onClose={activeStep === 2 ? onClose : undefined}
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
                width: 38,
                height: 38,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: alpha(muiTheme.palette.primary.main, 0.14),
                color: 'primary.main',
              }}
            >
              <RocketLaunchRounded fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
                Welcome to SetupMint{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                60-second setup to tailor your account, risk guardrails, checklist &amp; starter playbooks
              </Typography>
            </Box>
          </Box>
          <IconButton
            size="small"
            onClick={activeStep === 2 ? onClose : handleSkip}
            disabled={skipping}
            aria-label="Close setup wizard"
          >
            <CloseRounded />
          </IconButton>
        </Box>

        <Stepper activeStep={activeStep} alternativeLabel sx={{ mt: 2.25 }}>
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel
                slotProps={{
                  label: {
                    sx: { fontSize: '0.75rem', fontWeight: 700 },
                  },
                }}
              >
                {label}
              </StepLabel>
            </Step>
          ))}
        </Stepper>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2.5 }}>
        {/* ================= STEP 1: ACCOUNT & CAPITAL ================= */}
        {activeStep === 0 && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
            <Typography variant="body2" color="text.secondary">
              Configure your primary trading account. SetupMint automatically adapts fees, trading sessions, and broker tools to match.
            </Typography>

            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Market / Account Type"
                  value={accountType}
                  onChange={(e) => handleAccountTypeChange(e.target.value)}
                >
                  <MenuItem value="FOREX">Forex &amp; CFDs / MT5 (24/5)</MenuItem>
                  <MenuItem value="PROP_FIRM">Prop Firm Challenge (Drawdown Guard)</MenuItem>
                  <MenuItem value="FUTURES_OPTIONS">Indian F&amp;O (NIFTY / BANKNIFTY / MCX)</MenuItem>
                  <MenuItem value="EQUITY">Indian / Global Equities</MenuItem>
                  <MenuItem value="COMMODITY">Commodities (Gold / Crude / MCX)</MenuItem>
                  <MenuItem value="CRYPTO">Crypto Futures / Spot (24/7)</MenuItem>
                </TextField>
              </Grid>

              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  fullWidth
                  size="small"
                  label="Account Name"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="e.g. The5ers 10K or FYERS F&O"
                />
              </Grid>

              {accountType === 'PROP_FIRM' && (
                <Grid size={{ xs: 12 }}>
                  <Box
                    sx={{
                      p: 1.75,
                      borderRadius: 2,
                      border: `1px solid ${alpha(muiTheme.palette.secondary.main, 0.35)}`,
                      bgcolor: alpha(muiTheme.palette.secondary.main, isDark ? 0.08 : 0.04),
                    }}
                  >
                    <Typography variant="caption" sx={{ fontWeight: 800, display: 'block', mb: 1, color: 'secondary.main' }}>
                      1-CLICK PROP FIRM CHALLENGE PRESETS
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.5 }}>
                      {PROP_FIRM_ONBOARDING_PRESETS.map((preset) => (
                        <Chip
                          key={preset.key}
                          label={`${preset.brokerLabel} $${(preset.initialBalance / 1000).toFixed(0)}K`}
                          size="small"
                          clickable
                          color={propPresetKey === preset.key ? 'secondary' : 'default'}
                          variant={propPresetKey === preset.key ? 'filled' : 'outlined'}
                          onClick={() => handleApplyPropPreset(preset.key)}
                          sx={{ fontWeight: 700 }}
                        />
                      ))}
                    </Box>
                    <Grid container spacing={1.5}>
                      <Grid size={{ xs: 4 }}>
                        <TextField
                          size="small"
                          fullWidth
                          type="number"
                          label="Daily Loss %"
                          value={propDailyLossPct}
                          onChange={(e) => setPropDailyLossPct(e.target.value)}
                        />
                      </Grid>
                      <Grid size={{ xs: 4 }}>
                        <TextField
                          size="small"
                          fullWidth
                          type="number"
                          label="Max Loss %"
                          value={propMaxLossPct}
                          onChange={(e) => setPropMaxLossPct(e.target.value)}
                        />
                      </Grid>
                      <Grid size={{ xs: 4 }}>
                        <TextField
                          size="small"
                          fullWidth
                          type="number"
                          label="Profit Target %"
                          value={propTargetPct}
                          onChange={(e) => setPropTargetPct(e.target.value)}
                        />
                      </Grid>
                    </Grid>
                  </Box>
                </Grid>
              )}

              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  fullWidth
                  size="small"
                  label="Broker / Prop Firm"
                  value={broker}
                  onChange={(e) => setBroker(e.target.value)}
                  placeholder="e.g. FYERS, MetaTrader 5 (MT5), The5ers"
                />
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.75 }}>
                  {brokerSuggestions.map((b) => (
                    <Chip
                      key={b}
                      label={b}
                      size="small"
                      clickable
                      variant={broker === b ? 'filled' : 'outlined'}
                      color={broker === b ? 'primary' : 'default'}
                      onClick={() => setBroker(b)}
                      sx={{ height: 22, fontSize: '0.68rem', fontWeight: 600 }}
                    />
                  ))}
                </Box>
              </Grid>

              <Grid size={{ xs: 6, sm: 3 }}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Currency"
                  value={baseCurrency}
                  onChange={(e) => setBaseCurrency(e.target.value)}
                >
                  <MenuItem value="USD">USD ($)</MenuItem>
                  <MenuItem value="INR">INR (₹)</MenuItem>
                  <MenuItem value="EUR">EUR (€)</MenuItem>
                  <MenuItem value="GBP">GBP (£)</MenuItem>
                  <MenuItem value="AED">AED</MenuItem>
                </TextField>
              </Grid>

              <Grid size={{ xs: 6, sm: 3 }}>
                <TextField
                  fullWidth
                  size="small"
                  type="number"
                  label="Starting Capital"
                  value={initialBalance}
                  onChange={(e) => setInitialBalance(e.target.value)}
                  slotProps={{ htmlInput: { min: 0, step: 'any' } }}
                />
              </Grid>
            </Grid>
          </Box>
        )}

        {/* ================= STEP 2: RISK, CHECKLIST & PLAYBOOKS ================= */}
        {activeStep === 1 && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            {/* Risk Profile */}
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1, display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <ShieldRounded fontSize="small" color="primary" />
                1. Choose Risk Guardrail Profile
              </Typography>
              <Grid container spacing={1.25}>
                {[
                  {
                    id: 'CONSERVATIVE' as const,
                    label: 'Conservative (Prop Safe)',
                    riskPct: '0.5% / trade',
                    dailyLossPct: 1.5,
                    trades: 'Max 3 trades/day',
                  },
                  {
                    id: 'STANDARD' as const,
                    label: 'Standard Balanced',
                    riskPct: '1.0% / trade',
                    dailyLossPct: 3.0,
                    trades: 'Max 5 trades/day',
                  },
                  {
                    id: 'AGGRESSIVE' as const,
                    label: 'Active Intraday',
                    riskPct: '2.0% / trade',
                    dailyLossPct: 5.0,
                    trades: 'Max 8 trades/day',
                  },
                ].map((rp) => {
                  const selected = riskProfile === rp.id;
                  const dailyAmt = Math.max(10, Math.round((parsedBalance || 10000) * (rp.dailyLossPct / 100)));
                  return (
                    <Grid key={rp.id} size={{ xs: 12, sm: 4 }}>
                      <Card
                        variant="outlined"
                        onClick={() => setRiskProfile(rp.id)}
                        sx={{
                          cursor: 'pointer',
                          borderRadius: 2,
                          borderColor: selected ? 'primary.main' : 'divider',
                          bgcolor: selected ? alpha(muiTheme.palette.primary.main, isDark ? 0.12 : 0.06) : 'transparent',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                            <Typography variant="body2" sx={{ fontWeight: 800, fontSize: '0.8rem' }}>
                              {rp.label}
                            </Typography>
                            {selected && <CheckCircleRounded sx={{ fontSize: 16, color: 'primary.main' }} />}
                          </Box>
                          <Typography variant="caption" color="primary.main" sx={{ fontWeight: 700, display: 'block' }}>
                            {rp.riskPct} • Daily Cap {currSym}{dailyAmt.toLocaleString()}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {rp.trades}
                          </Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            </Box>

            {/* Pre-Trade Checklist Preset */}
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
                2. Pre-Trade Execution Checklist Pack
              </Typography>
              <Grid container spacing={1.25}>
                {Object.values(CHECKLIST_RULE_PRESETS).map((preset) => {
                  const selected = checklistPreset === preset.key;
                  return (
                    <Grid key={preset.key} size={{ xs: 12, sm: 4 }}>
                      <Card
                        variant="outlined"
                        onClick={() => setChecklistPreset(preset.key)}
                        sx={{
                          height: '100%',
                          cursor: 'pointer',
                          borderRadius: 2,
                          borderColor: selected ? 'success.main' : 'divider',
                          bgcolor: selected ? alpha(muiTheme.palette.success.main, isDark ? 0.1 : 0.05) : 'transparent',
                        }}
                      >
                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                            <Typography variant="body2" sx={{ fontWeight: 800, fontSize: '0.8rem' }}>
                              {preset.label}
                            </Typography>
                            {selected && <CheckCircleRounded sx={{ fontSize: 16, color: 'success.main' }} />}
                          </Box>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.4 }}>
                            {preset.description}
                          </Typography>
                          <Chip
                            label={`${preset.rules.length} rules • ${preset.recommendedMode}`}
                            size="small"
                            variant="outlined"
                            sx={{ mt: 0.75, height: 20, fontSize: '0.65rem', fontWeight: 700 }}
                          />
                        </CardContent>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            </Box>

            {/* Starter Strategy Playbooks */}
            <Box
              sx={{
                p: 1.75,
                borderRadius: 2,
                border: `1px solid ${muiTheme.palette.divider}`,
                bgcolor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.02)',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={seedPlaybooks}
                      onChange={(e) => setSeedPlaybooks(e.target.checked)}
                      color="primary"
                    />
                  }
                  label={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                      <MenuBookRounded fontSize="small" color="primary" />
                      <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                        Load 3 Curated Starter Strategy Playbooks (with Variants &amp; Checklists)
                      </Typography>
                    </Box>
                  }
                />
                {seedPlaybooks && (
                  <Box sx={{ display: 'flex', gap: 0.75 }}>
                    <Chip
                      label="Global SMC & Killzone"
                      size="small"
                      clickable
                      color={playbookPack === 'GLOBAL_SMC' ? 'primary' : 'default'}
                      variant={playbookPack === 'GLOBAL_SMC' ? 'filled' : 'outlined'}
                      onClick={() => setPlaybookPack('GLOBAL_SMC')}
                      sx={{ fontWeight: 700 }}
                    />
                    <Chip
                      label="India NSE / F&O"
                      size="small"
                      clickable
                      color={playbookPack === 'INDIA_FNO' ? 'primary' : 'default'}
                      variant={playbookPack === 'INDIA_FNO' ? 'filled' : 'outlined'}
                      onClick={() => setPlaybookPack('INDIA_FNO')}
                      sx={{ fontWeight: 700 }}
                    />
                  </Box>
                )}
              </Box>
              {seedPlaybooks && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1.25 }}>
                  {previewPlaybooks.map((name) => (
                    <Chip
                      key={name}
                      icon={<AutoAwesomeRounded sx={{ fontSize: '14px !important' }} />}
                      label={name}
                      size="small"
                      variant="outlined"
                      sx={{ fontSize: '0.7rem', fontWeight: 600 }}
                    />
                  ))}
                </Box>
              )}
            </Box>
          </Box>
        )}

        {/* ================= STEP 3: FAST-TRACK FIRST DATA ================= */}
        {activeStep === 2 && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
            <Alert severity="success" icon={<CheckCircleRounded />} sx={{ borderRadius: 2 }}>
              <strong>{completionResult?.accountName || accountName}</strong> is ready with your risk guardrails, checklist rules
              {completionResult && completionResult.seededStrategiesCount > 0
                ? `, and ${completionResult.seededStrategiesCount} starter strategy playbooks`
                : ''}
              ! Pick the fastest way to populate your dashboard:
            </Alert>

            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 4 }}>
                <Card
                  variant="outlined"
                  onClick={() => handleFinishAction('IMPORT')}
                  sx={{
                    height: '100%',
                    cursor: 'pointer',
                    borderRadius: 2.5,
                    borderColor: alpha(muiTheme.palette.primary.main, 0.45),
                    bgcolor: alpha(muiTheme.palette.primary.main, isDark ? 0.08 : 0.04),
                    transition: 'transform 0.15s ease',
                    '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main' },
                  }}
                >
                  <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1, height: '100%' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <UploadFileRounded color="primary" />
                      <Chip label="Fastest Aha!" size="small" color="primary" sx={{ height: 20, fontSize: '0.65rem', fontWeight: 800 }} />
                    </Box>
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                      Import Past Trades (CSV / OCR)
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ flex: 1, lineHeight: 1.5 }}>
                      Upload broker tradebook CSV or PDF/screenshot statements to unlock Equity Curves, MFE/MAE &amp; AI Coach immediately.
                    </Typography>
                    <Typography variant="caption" color="primary.main" sx={{ fontWeight: 800, pt: 0.5 }}>
                      Open Trade Importer →
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>

              <Grid size={{ xs: 12, sm: 4 }}>
                <Card
                  variant="outlined"
                  onClick={() => handleFinishAction('BROKER')}
                  sx={{
                    height: '100%',
                    cursor: 'pointer',
                    borderRadius: 2.5,
                    transition: 'transform 0.15s ease',
                    '&:hover': { transform: 'translateY(-2px)', borderColor: 'success.main' },
                  }}
                >
                  <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1, height: '100%' }}>
                    <SyncRounded color="success" />
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                      Connect Live Broker Sync
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ flex: 1, lineHeight: 1.5 }}>
                      {accountType === 'FUTURES_OPTIONS' || baseCurrency === 'INR'
                        ? 'Connect FYERS OAuth for automated daily trade sync, live SL modification & MIS alerts.'
                        : 'Download your pre-configured MT5 .mq5 Bridge EA for exact live ticks & 2-way auto-sync.'}
                    </Typography>
                    <Typography variant="caption" color="success.main" sx={{ fontWeight: 800, pt: 0.5 }}>
                      Setup Broker Bridge →
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>

              <Grid size={{ xs: 12, sm: 4 }}>
                <Card
                  variant="outlined"
                  onClick={() => handleFinishAction('MANUAL')}
                  sx={{
                    height: '100%',
                    cursor: 'pointer',
                    borderRadius: 2.5,
                    transition: 'transform 0.15s ease',
                    '&:hover': { transform: 'translateY(-2px)', borderColor: 'info.main' },
                  }}
                >
                  <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1, height: '100%' }}>
                    <AddCircleOutlineRounded color="info" />
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                      Log First Trade Manually
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ flex: 1, lineHeight: 1.5 }}>
                      Use Express Mode to log an open or closed trade with auto-calculated P&amp;L, R-multiple &amp; checklist tag.
                    </Typography>
                    <Typography variant="caption" color="info.main" sx={{ fontWeight: 800, pt: 0.5 }}>
                      Open Trade Form →
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.75, justifyContent: 'space-between' }}>
        {activeStep === 0 && (
          <>
            <Button
              size="small"
              color="inherit"
              onClick={handleSkip}
              disabled={skipping}
              sx={{ textTransform: 'none', fontWeight: 600, color: 'text.secondary' }}
            >
              {skipping ? 'Skipping...' : 'Skip setup for now'}
            </Button>
            <Button
              variant="contained"
              endIcon={<ArrowForwardRounded />}
              onClick={() => setActiveStep(1)}
              sx={{ fontWeight: 700, borderRadius: 1.5 }}
            >
              Next: Risk &amp; Playbooks
            </Button>
          </>
        )}

        {activeStep === 1 && (
          <>
            <Button
              size="small"
              color="inherit"
              startIcon={<ArrowBackRounded />}
              onClick={() => setActiveStep(0)}
              disabled={saving}
              sx={{ textTransform: 'none', fontWeight: 600 }}
            >
              Back
            </Button>
            <Button
              variant="contained"
              disabled={saving}
              endIcon={saving ? <CircularProgress size={16} color="inherit" /> : <CheckCircleRounded />}
              onClick={handleCompleteSetup}
              sx={{ fontWeight: 700, borderRadius: 1.5 }}
            >
              {saving ? 'Configuring Workspace...' : 'Save & Continue'}
            </Button>
          </>
        )}

        {activeStep === 2 && (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              {onStartTour ? (
                <Button
                  size="small"
                  variant="outlined"
                  color="secondary"
                  startIcon={<TourRounded fontSize="small" />}
                  onClick={() => {
                    onClose();
                    onStartTour();
                  }}
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
                >
                  Take 1-Min Interactive Tour
                </Button>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  You can re-open this wizard anytime from <strong>Explore Features</strong>.
                </Typography>
              )}
            </Box>
            <Button
              variant="contained"
              onClick={() => handleFinishAction('DASHBOARD')}
              sx={{ fontWeight: 700, borderRadius: 1.5 }}
            >
              Go to Dashboard
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
