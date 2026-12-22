import React, { useState } from 'react';
import {
  Box,
  Typography,
  Button,
  Grid,
  Card,
  CardContent,
  TextField,
  Divider,
  Switch,
  Alert,
  Chip,
  IconButton,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  ToggleButtonGroup,
  ToggleButton,
  Checkbox,
  FormControlLabel,
  Tooltip,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import LockClockRounded from '@mui/icons-material/LockClockRounded';
import FlashOnRounded from '@mui/icons-material/FlashOnRounded';
import TrendingUpRounded from '@mui/icons-material/TrendingUpRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import AddRounded from '@mui/icons-material/AddRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import ArrowUpwardRounded from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRounded from '@mui/icons-material/ArrowDownwardRounded';
import RestartAltRounded from '@mui/icons-material/RestartAltRounded';
import {
  CHECKLIST_RULE_PRESETS,
  ChecklistPresetKey,
  DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
  IPreTradeChecklistRule,
  IPreTradeChecklistSettings,
  PreTradeChecklistEnforcementMode,
  PreTradeChecklistRuleCategory,
} from '@tradevault/shared';
import { useQueryClient } from '@tanstack/react-query';
import { HelpHint } from '../../components/help/index.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';
import { getCurrencySymbol } from '../../lib/utils.js';

export interface RiskGuardrailsTabProps {
  currSym: string;
  maxDailyLoss: number;
  setMaxDailyLoss: (val: number) => void;
  maxDailyTrades: number;
  setMaxDailyTrades: (val: number) => void;
  maxOpenTrades: number;
  setMaxOpenTrades: (val: number) => void;
  maxRiskPerTradePercent: number;
  setMaxRiskPerTradePercent: (val: number) => void;
  revengeTradingMinutes: number;
  setRevengeTradingMinutes: (val: number) => void;
  hardDisciplineLockoutEnabled: boolean;
  setHardDisciplineLockoutEnabled: (val: boolean) => void;
  hardDisciplineLockoutDurationMins: number;
  setHardDisciplineLockoutDurationMins: (val: number) => void;
  enforceTelegramOrderGuardrails: boolean;
  setEnforceTelegramOrderGuardrails: (val: boolean) => void;
  enforceAdaptiveDayRiskGuardrails: boolean;
  setEnforceAdaptiveDayRiskGuardrails: (val: boolean) => void;
  preTradeChecklistSettings: IPreTradeChecklistSettings;
  setPreTradeChecklistSettings: React.Dispatch<React.SetStateAction<IPreTradeChecklistSettings>>;
  isSaving: boolean;
  saveSuccess: boolean;
  saveError: string | null;
  onSave: (e: React.FormEvent) => void;
}

export function RiskGuardrailsTab({
  currSym,
  maxDailyLoss,
  setMaxDailyLoss,
  maxDailyTrades,
  setMaxDailyTrades,
  maxOpenTrades,
  setMaxOpenTrades,
  maxRiskPerTradePercent,
  setMaxRiskPerTradePercent,
  revengeTradingMinutes,
  setRevengeTradingMinutes,
  hardDisciplineLockoutEnabled,
  setHardDisciplineLockoutEnabled,
  hardDisciplineLockoutDurationMins,
  setHardDisciplineLockoutDurationMins,
  enforceTelegramOrderGuardrails,
  setEnforceTelegramOrderGuardrails,
  enforceAdaptiveDayRiskGuardrails,
  setEnforceAdaptiveDayRiskGuardrails,
  preTradeChecklistSettings,
  setPreTradeChecklistSettings,
  isSaving,
  saveSuccess,
  saveError,
  onSave,
}: RiskGuardrailsTabProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();
  const { accounts } = useAccountScope();
  const [accountLimitsDraft, setAccountLimitsDraft] = useState<
    Record<string, { maxDailyLoss: string; maxOpenTrades: string; maxRiskPerTradePercent: string }>
  >({});
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);

  const getAccountDraft = (acc: any) => {
    const existing = accountLimitsDraft[acc.id];
    if (existing) return existing;
    return {
      maxDailyLoss:
        acc.riskRules?.maxDailyLoss !== undefined && acc.riskRules?.maxDailyLoss !== null
          ? String(acc.riskRules.maxDailyLoss)
          : '',
      maxOpenTrades:
        acc.riskRules?.maxOpenTrades !== undefined && acc.riskRules?.maxOpenTrades !== null
          ? String(acc.riskRules.maxOpenTrades)
          : '',
      maxRiskPerTradePercent:
        acc.riskRules?.maxRiskPerTradePercent !== undefined && acc.riskRules?.maxRiskPerTradePercent !== null
          ? String(acc.riskRules.maxRiskPerTradePercent)
          : '',
    };
  };

  const updateAccountDraft = (
    acc: any,
    field: 'maxDailyLoss' | 'maxOpenTrades' | 'maxRiskPerTradePercent',
    val: string
  ) => {
    const base = getAccountDraft(acc);
    setAccountLimitsDraft((prev) => ({
      ...prev,
      [acc.id]: { ...base, [field]: val },
    }));
  };

  const handleSaveAccountRiskRules = async (acc: any) => {
    const draft = getAccountDraft(acc);
    setSavingAccountId(acc.id);
    try {
      const parsedDailyLoss = draft.maxDailyLoss.trim() === '' ? undefined : Number(draft.maxDailyLoss);
      const parsedOpenTrades = draft.maxOpenTrades.trim() === '' ? undefined : Number(draft.maxOpenTrades);
      const parsedRiskPct =
        draft.maxRiskPerTradePercent.trim() === '' ? undefined : Number(draft.maxRiskPerTradePercent);
      await api.accounts.update(acc.id, {
        riskRules: {
          ...(acc.riskRules || {}),
          maxDailyLoss: parsedDailyLoss,
          maxOpenTrades: parsedOpenTrades,
          maxRiskPerTradePercent: parsedRiskPct,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
      const sym = getCurrencySymbol(acc.baseCurrency || acc.profile?.baseCurrency || 'INR');
      toast.success(
        `Saved ${acc.name} risk limits${parsedDailyLoss ? ` (Daily Loss: ${sym}${parsedDailyLoss})` : ''}!`
      );
    } catch (err: any) {
      toast.error(err?.message || `Failed to save risk limits for ${acc.name}.`);
    } finally {
      setSavingAccountId(null);
    }
  };

  const [newRuleLabel, setNewRuleLabel] = useState('');
  const [newRuleCategory, setNewRuleCategory] = useState<PreTradeChecklistRuleCategory>('STRUCTURE');
  const [newRuleRequired, setNewRuleRequired] = useState(true);

  const handleAddChecklistRule = () => {
    const trimmed = newRuleLabel.trim();
    if (!trimmed) return;
    const rule: IPreTradeChecklistRule = {
      id: `custom-${Date.now()}`,
      label: trimmed,
      required: newRuleRequired,
      category: newRuleCategory,
      active: true,
    };
    setPreTradeChecklistSettings((prev) => ({
      ...prev,
      globalRules: [...(prev.globalRules || []), rule],
    }));
    setNewRuleLabel('');
  };

  const handleDeleteChecklistRule = (id: string) => {
    setPreTradeChecklistSettings((prev) => ({
      ...prev,
      globalRules: (prev.globalRules || []).filter((r) => r.id !== id),
    }));
  };

  const handleToggleRuleRequired = (id: string) => {
    setPreTradeChecklistSettings((prev) => ({
      ...prev,
      globalRules: (prev.globalRules || []).map((r) =>
        r.id === id ? { ...r, required: !r.required } : r
      ),
    }));
  };

  const handleMoveRule = (index: number, delta: -1 | 1) => {
    setPreTradeChecklistSettings((prev) => {
      const next = [...(prev.globalRules || [])];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      return { ...prev, globalRules: next };
    });
  };

  const handleResetChecklistDefaults = () => {
    setPreTradeChecklistSettings({
      ...DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
      autoGuards: { ...DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS.autoGuards },
      globalRules: DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS.globalRules.map((r) => ({ ...r })),
    });
  };

  const handleApplyChecklistPreset = (presetKey: ChecklistPresetKey) => {
    const preset = CHECKLIST_RULE_PRESETS[presetKey];
    if (!preset) return;
    setPreTradeChecklistSettings((prev) => ({
      ...prev,
      enforcementMode: preset.recommendedMode,
      minRiskRewardDefault: preset.minRiskRewardDefault,
      globalRules: preset.rules.map((r) => ({ ...r })),
    }));
  };

  return (
    <form onSubmit={onSave} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Top Banner */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, p: 2, borderRadius: 2, bgcolor: isDark ? 'rgba(255,255,255,0.03)' : 'grey.50', border: 1, borderColor: 'divider' }}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
            <ShieldRounded sx={{ color: 'primary.main', fontSize: 22 }} />
            Capital Preservation & Discipline Guardrails
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Enforced across all charts, trade entries, live watchers, and automated execution pipelines.
          </Typography>
        </Box>
        <Button
          type="submit"
          variant="contained"
          color="primary"
          disabled={isSaving}
          sx={{ fontWeight: 700, px: 3 }}
        >
          {isSaving ? 'Saving Guardrails...' : 'Save Guardrails'}
        </Button>
      </Box>

      {saveSuccess && (
        <Alert severity="success" icon={<CheckCircleRounded fontSize="inherit" />}>
          Discipline guardrails and remote order policies saved successfully.
        </Alert>
      )}

      {saveError && (
        <Alert severity="error">
          {saveError}
        </Alert>
      )}

      {/* Card 0: Per-Account Daily Loss & Risk Limits ($ vs ₹) */}
      {accounts && accounts.length > 0 && (
        <Card variant="outlined" sx={{ p: 1, borderColor: alpha(muiTheme.palette.primary.main, 0.35) }}>
          <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ShieldRounded sx={{ color: 'primary.main' }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Per-Account Daily Loss &amp; Risk Limits ($ vs ₹)
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Configure separate daily loss limits in each account&apos;s native currency (e.g., USD $ for Elefin / The5ers, INR ₹ for FYERS). Telegram alerts, Live Watcher, and Pre-Trade checks enforce each account independently.
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {accounts
                .filter((a: any) => a.status !== 'ARCHIVED')
                .map((acc: any) => {
                  const accCurr = String(acc.baseCurrency || acc.profile?.baseCurrency || 'INR').toUpperCase();
                  const accSym = getCurrencySymbol(accCurr);
                  const draft = getAccountDraft(acc);
                  const isUsd = accCurr === 'USD';
                  return (
                    <Box
                      key={acc.id}
                      sx={{
                        p: 1.75,
                        borderRadius: 2,
                        border: `1px solid ${muiTheme.palette.divider}`,
                        bgcolor: isDark ? alpha('#ffffff', 0.02) : alpha('#0f172a', 0.015),
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 1.5,
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                            {acc.name}
                          </Typography>
                          <Chip
                            size="small"
                            label={`${accCurr} (${accSym})`}
                            sx={{
                              height: 20,
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              bgcolor: alpha(isUsd ? '#10B981' : '#F59E0B', 0.14),
                              color: isUsd ? '#10B981' : '#D97706',
                            }}
                          />
                          {acc.broker && (
                            <Typography variant="caption" color="text.secondary">
                              {acc.broker}
                            </Typography>
                          )}
                        </Box>
                        <Button
                          size="small"
                          variant="contained"
                          disabled={savingAccountId === acc.id}
                          onClick={() => handleSaveAccountRiskRules(acc)}
                          sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
                        >
                          {savingAccountId === acc.id ? 'Saving...' : `Save ${acc.name}`}
                        </Button>
                      </Box>

                      <Grid container spacing={1.5}>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            label={`Max Daily Loss (${accSym} ${accCurr})`}
                            type="number"
                            size="small"
                            fullWidth
                            placeholder={isUsd ? 'e.g. 50' : 'e.g. 3000'}
                            value={draft.maxDailyLoss}
                            onChange={(e) => updateAccountDraft(acc, 'maxDailyLoss', e.target.value)}
                            slotProps={{ htmlInput: { min: '0', step: isUsd ? '1' : '100' } }}
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            label="Max Open Positions"
                            type="number"
                            size="small"
                            fullWidth
                            placeholder="e.g. 3"
                            value={draft.maxOpenTrades}
                            onChange={(e) => updateAccountDraft(acc, 'maxOpenTrades', e.target.value)}
                            slotProps={{ htmlInput: { min: '1', step: '1' } }}
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            label="Max Risk / Trade (%)"
                            type="number"
                            size="small"
                            fullWidth
                            placeholder="e.g. 1.5"
                            value={draft.maxRiskPerTradePercent}
                            onChange={(e) => updateAccountDraft(acc, 'maxRiskPerTradePercent', e.target.value)}
                            slotProps={{ htmlInput: { min: '0.1', step: '0.1' } }}
                          />
                        </Grid>
                      </Grid>
                    </Box>
                  );
                })}
            </Box>
          </CardContent>
        </Card>
      )}

      {/* Card 1: Global Default Fallback Limits */}
      <Card variant="outlined" sx={{ p: 1 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ShieldRounded sx={{ color: 'primary.main' }} />
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                  Global Default Fallback Limits
                </Typography>
                <HelpHint hintKey="settings.riskGuardrails" />
              </Box>
              <Typography variant="body2" color="text.secondary">
                Fallback parameters used only when an account does not have a custom per-account limit configured above.
              </Typography>
            </Box>
          </Box>

          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={`Max Daily Loss Limit (${currSym}) *`}
                type="number"
                size="small"
                required
                fullWidth
                value={maxDailyLoss}
                onChange={(e) => setMaxDailyLoss(Number(e.target.value))}
                helperText="Critical warning banner fires across all tabs when breached"
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label="Max Trades Per Day *"
                type="number"
                size="small"
                required
                fullWidth
                value={maxDailyTrades}
                onChange={(e) => setMaxDailyTrades(Number(e.target.value))}
                helperText="Flags overtrading beyond this threshold"
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label="Max Concurrent Open Positions *"
                type="number"
                size="small"
                required
                fullWidth
                value={maxOpenTrades}
                onChange={(e) => setMaxOpenTrades(Number(e.target.value))}
                helperText="Max allowed simultaneous open risk exposures"
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label="Max Risk Per Trade (% of Capital) *"
                type="number"
                size="small"
                required
                fullWidth
                value={maxRiskPerTradePercent}
                onChange={(e) => setMaxRiskPerTradePercent(Number(e.target.value))}
                helperText="Flags oversized positions as discipline mistakes"
                slotProps={{ htmlInput: { step: '0.1', min: '0.1' } }}
              />
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Card 2: Psychological Discipline & Hard Lockout */}
      <Card variant="outlined" sx={{ p: 1 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <LockClockRounded sx={{ color: 'error.main' }} />
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Psychological Discipline & Hard Lockout
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Anti-tilt mechanisms that protect your capital from emotional spirals and revenge trading.
              </Typography>
            </Box>
          </Box>

          <Grid container spacing={2.5}>
            {/* Revenge Trading Cooldown */}
            <Grid size={{ xs: 12, md: 6 }}>
              <TextField
                label="Revenge Trading Cooldown Window (Minutes) *"
                type="number"
                size="small"
                required
                fullWidth
                value={revengeTradingMinutes}
                onChange={(e) => setRevengeTradingMinutes(Number(e.target.value))}
                helperText="Flags trades entered with equal or larger size within N minutes of an emotional loss"
              />
            </Grid>

            {/* Hard Discipline Lockout */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Box sx={{ p: 2, borderRadius: 2, border: 1, borderColor: hardDisciplineLockoutEnabled ? 'error.main' : 'divider', bgcolor: hardDisciplineLockoutEnabled ? alpha('#EF4444', 0.08) : 'transparent' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <LockClockRounded sx={{ color: hardDisciplineLockoutEnabled ? 'error.main' : 'text.secondary', fontSize: 20 }} />
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      Hard Discipline Lockout Mode
                    </Typography>
                  </Box>
                  <Switch
                    checked={hardDisciplineLockoutEnabled}
                    onChange={(e) => setHardDisciplineLockoutEnabled(e.target.checked)}
                    color="error"
                  />
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
                  Opt-in hard guardrail: If daily loss limit is breached or 3 consecutive losses occur, new trade logging and entry actions are hard-locked for the cooldown window to eliminate revenge trading.
                </Typography>
                {hardDisciplineLockoutEnabled && (
                  <TextField
                    size="small"
                    type="number"
                    label="Lockout Cooldown (Minutes)"
                    value={hardDisciplineLockoutDurationMins}
                    onChange={(e) => setHardDisciplineLockoutDurationMins(Math.max(15, Number(e.target.value)))}
                    sx={{ width: 220 }}
                    helperText="Recommended: 45–60 mins"
                  />
                )}
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Card 3: Remote & Telegram Order Enforcement Policies */}
      <Card variant="outlined" sx={{ p: 1 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <FlashOnRounded sx={{ color: 'primary.main' }} />
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Remote & Telegram Order Execution Policies
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Control whether discipline guardrails and dynamic daily limits strictly block 1-tap orders placed from Telegram.
              </Typography>
            </Box>
          </Box>

          <Grid container spacing={2}>
            {/* Telegram Order Pre-Trade Guardrails */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Box
                sx={{
                  p: 2,
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: enforceTelegramOrderGuardrails ? 'success.main' : 'warning.main',
                  bgcolor: enforceTelegramOrderGuardrails
                    ? (isDark ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.04)')
                    : (isDark ? 'rgba(234, 179, 8, 0.08)' : 'rgba(234, 179, 8, 0.04)'),
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1.5,
                }}
              >
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    Telegram Order Guardrails
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {enforceTelegramOrderGuardrails
                      ? '🛡️ ENFORCED: Stale quotes, max positions, per-trade risk, revenge cooldown'
                      : '⚡ BYPASSED (OPTIONAL): 1-tap orders execute without being blocked'}
                  </Typography>
                </Box>
                <Switch
                  checked={enforceTelegramOrderGuardrails}
                  onChange={(e) => setEnforceTelegramOrderGuardrails(e.target.checked)}
                  color="success"
                />
              </Box>
            </Grid>

            {/* Adaptive Day-Risk Guardrails */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Box
                sx={{
                  p: 2,
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: enforceAdaptiveDayRiskGuardrails ? 'info.main' : 'warning.main',
                  bgcolor: enforceAdaptiveDayRiskGuardrails
                    ? (isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(14, 165, 233, 0.04)')
                    : (isDark ? 'rgba(234, 179, 8, 0.08)' : 'rgba(234, 179, 8, 0.04)'),
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1.5,
                }}
              >
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    Adaptive Day-Risk Guardrails
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {enforceAdaptiveDayRiskGuardrails
                      ? '📈 ENFORCED: Dynamic daily trade limits, loss limit & defensive lot caps'
                      : '⚡ BYPASSED (OPTIONAL): Adaptive limits do not block trade execution'}
                  </Typography>
                </Box>
                <Switch
                  checked={enforceAdaptiveDayRiskGuardrails}
                  onChange={(e) => setEnforceAdaptiveDayRiskGuardrails(e.target.checked)}
                  color="info"
                />
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Card 4: Pre-Trade Execution Checklist Builder */}
      <Card variant="outlined" sx={{ p: 1 }}>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <FactCheckRounded sx={{ color: '#10B981' }} />
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                  Pre-Trade Execution Checklist & Go/No-Go Gate
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Enforce a 3-layer readiness check (Auto-Guards + Global Rules + Strategy Playbook Rules) before taking trades on Web or Telegram.
                </Typography>
              </Box>
            </Box>
            <Button
              size="small"
              variant="text"
              color="inherit"
              startIcon={<RestartAltRounded />}
              onClick={handleResetChecklistDefaults}
              sx={{ textTransform: 'none', fontWeight: 600 }}
            >
              Reset Defaults
            </Button>
          </Box>

          {/* 1-Click Starter Checklist Rule Packs */}
          <Box
            sx={{
              p: 1.5,
              borderRadius: 2,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.02)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
              Quick-Load Rule Pack:
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
              {Object.values(CHECKLIST_RULE_PRESETS).map((preset) => (
                <Tooltip key={preset.key} title={preset.description} arrow>
                  <Chip
                    label={`${preset.label} (${preset.rules.length})`}
                    size="small"
                    clickable
                    variant="outlined"
                    color="primary"
                    onClick={() => handleApplyChecklistPreset(preset.key)}
                    sx={{ fontWeight: 700, fontSize: '0.72rem' }}
                  />
                </Tooltip>
              ))}
            </Box>
          </Box>

          {/* Enforcement Mode & Telegram Gate */}
          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 1, color: 'text.secondary', textTransform: 'uppercase' }}>
                Web Entry Enforcement Mode
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                fullWidth
                value={preTradeChecklistSettings.enforcementMode}
                onChange={(_, val: PreTradeChecklistEnforcementMode | null) => {
                  if (!val) return;
                  setPreTradeChecklistSettings((prev) => ({ ...prev, enforcementMode: val }));
                }}
              >
                <ToggleButton value="OFF" sx={{ fontWeight: 700, textTransform: 'none' }}>
                  Off (Manual)
                </ToggleButton>
                <ToggleButton value="ADVISORY" color="warning" sx={{ fontWeight: 700, textTransform: 'none' }}>
                  Advisory Warn
                </ToggleButton>
                <ToggleButton value="STRICT" color="error" sx={{ fontWeight: 700, textTransform: 'none' }}>
                  Strict Gate
                </ToggleButton>
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                {preTradeChecklistSettings.enforcementMode === 'STRICT'
                  ? '🔒 Blocks OPEN/PLANNED trade submission until all Required rules pass (or an audited Override Reason is logged).'
                  : preTradeChecklistSettings.enforcementMode === 'ADVISORY'
                  ? '⚠️ Displays readiness checklist before entry and logs exact compliance score without hard-blocking.'
                  : '⚪ Hidden from trade entry flow; still accessible manually via Cmd+K or /checklist.'}
              </Typography>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Box
                sx={{
                  p: 1.75,
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: preTradeChecklistSettings.telegramGateEnabled ? 'success.main' : 'divider',
                  bgcolor: preTradeChecklistSettings.telegramGateEnabled
                    ? alpha('#10B981', isDark ? 0.08 : 0.04)
                    : 'transparent',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1.5,
                }}
              >
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    Telegram 1-Tap Pre-Execution Checklist Gate
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {preTradeChecklistSettings.telegramGateEnabled
                      ? '✅ ACTIVE: Intercepts /gold, /eth & cockpit orders with a 1-tap checklist confirmation card before MT5 execution.'
                      : '⚡ OFF: Telegram orders execute immediately without the extra checklist card (use /checklist anytime).'}
                  </Typography>
                </Box>
                <Switch
                  checked={Boolean(preTradeChecklistSettings.telegramGateEnabled)}
                  onChange={(e) =>
                    setPreTradeChecklistSettings((prev) => ({
                      ...prev,
                      telegramGateEnabled: e.target.checked,
                    }))
                  }
                  color="success"
                />
              </Box>
            </Grid>
          </Grid>

          <Divider />

          {/* Auto-Verified System Guards Toggles */}
          <Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                Auto-Verified System Guards (Evaluated Automatically)
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <TextField
                  size="small"
                  type="number"
                  label="Default Min R:R"
                  value={preTradeChecklistSettings.minRiskRewardDefault}
                  onChange={(e) =>
                    setPreTradeChecklistSettings((prev) => ({
                      ...prev,
                      minRiskRewardDefault: Math.max(0.5, Number(e.target.value) || 1.5),
                    }))
                  }
                  slotProps={{ htmlInput: { step: '0.1', min: '0.5', max: '10' } }}
                  sx={{ width: 135 }}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Win Cooldown (m)"
                  value={preTradeChecklistSettings.postProfitCooldownMinutes ?? 15}
                  onChange={(e) =>
                    setPreTradeChecklistSettings((prev) => ({
                      ...prev,
                      postProfitCooldownMinutes: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  slotProps={{ htmlInput: { step: '5', min: '0', max: '240' } }}
                  sx={{ width: 145 }}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Wins Before Pause"
                  value={preTradeChecklistSettings.maxDailyWinsBeforePause ?? 3}
                  onChange={(e) =>
                    setPreTradeChecklistSettings((prev) => ({
                      ...prev,
                      maxDailyWinsBeforePause: Math.max(1, Number(e.target.value) || 3),
                    }))
                  }
                  slotProps={{ htmlInput: { min: '1', max: '20' } }}
                  sx={{ width: 145 }}
                />
              </Box>
            </Box>

            <Grid container spacing={1}>
              {(
                [
                  ['checkDailyLoss', 'Daily Loss Limit Buffer'],
                  ['checkMaxTrades', 'Max Daily Trades Cap'],
                  ['checkMaxOpenTrades', 'Max Open Positions'],
                  ['checkRevengeCooldown', 'Revenge Cooldown Window'],
                  ['checkHighImpactNews', 'Red-Folder Macro News Blackout'],
                  ['checkMinRiskReward', 'Stop Loss & Minimum R:R'],
                  ['checkPropGuardrails', 'Prop Firm Drawdown Guardrails'],
                  ['checkPostLossRiskEscalation', 'No Post-Loss Risk Escalation'],
                  ['checkPostProfitOvertrading', 'No Post-Profit Overtrading'],
                  ['checkUnreviewedPreviousTrade', 'Previous Trade Reviewed Nudge'],
                ] as const
              ).map(([key, label]) => (
                <Grid key={key} size={{ xs: 12, sm: 6, md: 4 }}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={Boolean(preTradeChecklistSettings.autoGuards[key])}
                        onChange={(e) =>
                          setPreTradeChecklistSettings((prev) => ({
                            ...prev,
                            autoGuards: {
                              ...prev.autoGuards,
                              [key]: e.target.checked,
                            },
                          }))
                        }
                      />
                    }
                    label={<Typography variant="body2">{label}</Typography>}
                  />
                </Grid>
              ))}
            </Grid>
          </Box>

          <Divider />

          {/* Personal Global Rules List */}
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
              Personal Global Pre-Trade Rules ({preTradeChecklistSettings.globalRules.length})
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
              These rules appear on every pre-trade check and automatically merge with your selected Strategy / Variant checklist items.
            </Typography>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 2 }}>
              {preTradeChecklistSettings.globalRules.map((rule, idx) => (
                <Box
                  key={rule.id}
                  sx={{
                    px: 1.5,
                    py: 1,
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: isDark ? 'rgba(255,255,255,0.02)' : 'grey.50',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    flexWrap: 'wrap',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: 1, minWidth: 220 }}>
                    <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', minWidth: 20 }}>
                      {idx + 1}.
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {rule.label}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                    <Chip
                      size="small"
                      label={rule.category || 'EXECUTION'}
                      variant="outlined"
                      sx={{ fontSize: '0.65rem', height: 22, fontWeight: 700 }}
                    />
                    <Tooltip title="Click to toggle Required vs Optional">
                      <Chip
                        size="small"
                        label={rule.required ? 'Required' : 'Optional'}
                        color={rule.required ? 'warning' : 'default'}
                        onClick={() => handleToggleRuleRequired(rule.id)}
                        sx={{ fontSize: '0.68rem', height: 22, fontWeight: 700, cursor: 'pointer' }}
                      />
                    </Tooltip>
                    <IconButton size="small" disabled={idx === 0} onClick={() => handleMoveRule(idx, -1)}>
                      <ArrowUpwardRounded fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={idx === preTradeChecklistSettings.globalRules.length - 1}
                      onClick={() => handleMoveRule(idx, 1)}
                    >
                      <ArrowDownwardRounded fontSize="small" />
                    </IconButton>
                    <IconButton size="small" color="error" onClick={() => handleDeleteChecklistRule(rule.id)}>
                      <DeleteOutlineRounded fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
              ))}
            </Box>

            {/* Add New Rule Row */}
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap',
              }}
            >
              <TextField
                size="small"
                placeholder="Add custom rule (e.g., Liquidity swept & 5m MSS confirmed)"
                value={newRuleLabel}
                onChange={(e) => setNewRuleLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddChecklistRule();
                  }
                }}
                sx={{ flex: 1, minWidth: 240 }}
              />
              <FormControl size="small" sx={{ minWidth: 130 }}>
                <InputLabel>Category</InputLabel>
                <Select
                  label="Category"
                  value={newRuleCategory}
                  onChange={(e) => setNewRuleCategory(e.target.value as PreTradeChecklistRuleCategory)}
                >
                  <MenuItem value="STRUCTURE">Structure</MenuItem>
                  <MenuItem value="RISK">Risk</MenuItem>
                  <MenuItem value="PSYCHOLOGY">Psychology</MenuItem>
                  <MenuItem value="EXECUTION">Execution</MenuItem>
                </Select>
              </FormControl>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={newRuleRequired}
                    onChange={(e) => setNewRuleRequired(e.target.checked)}
                  />
                }
                label={<Typography variant="caption" sx={{ fontWeight: 700 }}>Required</Typography>}
                sx={{ mr: 0 }}
              />
              <Button
                variant="outlined"
                color="success"
                startIcon={<AddRounded />}
                onClick={handleAddChecklistRule}
                disabled={!newRuleLabel.trim()}
                sx={{ fontWeight: 700, textTransform: 'none' }}
              >
                Add Rule
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>

      {/* Bottom Save Button */}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1.5, pt: 1 }}>
        <Button
          type="submit"
          variant="contained"
          color="primary"
          disabled={isSaving}
          sx={{ fontWeight: 700, px: 3 }}
        >
          {isSaving ? 'Saving Guardrails...' : 'Save Guardrails'}
        </Button>
      </Box>
    </form>
  );
}

