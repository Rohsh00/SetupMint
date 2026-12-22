import React, { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  MenuItem,
  Select,
  Switch,
  Tab,
  Tabs,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import BoltRounded from '@mui/icons-material/BoltRounded';
import PublicRounded from '@mui/icons-material/PublicRounded';
import AccountBalanceWalletRounded from '@mui/icons-material/AccountBalanceWalletRounded';
import TrackChangesRounded from '@mui/icons-material/TrackChangesRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import HubRounded from '@mui/icons-material/HubRounded';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import ScienceRounded from '@mui/icons-material/ScienceRounded';
import SaveRounded from '@mui/icons-material/SaveRounded';
import RestartAltRounded from '@mui/icons-material/RestartAltRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type IAccountAutoExecutionProfile,
  type ILiveWatcherSettings,
  type ISymbolAutoExecutionProfile,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';
import { buildBlueprintChips } from '../../lib/autoExecutionMapper.js';
import { TargetsAndRunnersTab } from './auto-execution/TargetsAndRunnersTab.js';
import { SafetyAndGuardsTab } from './auto-execution/SafetyAndGuardsTab.js';
import { RoutingAndWebhooksTab } from './auto-execution/RoutingAndWebhooksTab.js';
import { QueueAndAuditTab } from './auto-execution/QueueAndAuditTab.js';

function buildAccountProfilePayload(draft: ILiveWatcherSettings, enabled: boolean): IAccountAutoExecutionProfile {
  return {
    enabled,
    defaultAutoExecute: Boolean(draft.defaultAutoExecute),
    t1MultipleR: Number(draft.t1MultipleR ?? 1.0),
    t1ExitRatio: Number(draft.t1ExitRatio ?? 0.5),
    t1TrailingAction: draft.t1TrailingAction || 'TRUE_BE_WITH_FEES',
    t1TrailPoints: Number(draft.t1TrailPoints ?? 15),
    beCushionTicks: Number(draft.beCushionTicks ?? 2),
    t2Enabled: Boolean(draft.t2Enabled),
    t2MultipleR: Number(draft.t2MultipleR ?? 2.0),
    t2ExitRatio: Number(draft.t2ExitRatio ?? 0.25),
    t2TrailingAction: draft.t2TrailingAction || 'TRAIL_T1',
    t2TrailPoints: Number(draft.t2TrailPoints ?? 30),
    isFreeRunner: Boolean(draft.isFreeRunner),
    t3MultipleR: Number(draft.t3MultipleR ?? 3.5),
    autoBreakevenEnabled: Boolean(draft.autoBreakevenEnabled),
    autoBreakevenTriggerR: Number(draft.autoBreakevenTriggerR ?? 1.0),
    appliedScenarioName: draft.appliedScenarioName,
    appliedAt: draft.appliedAt,
    dynamicTrailingEnabled: Boolean(draft.dynamicTrailingEnabled),
    dynamicTriggerR: Number(draft.dynamicTriggerR ?? 1.5),
    dynamicTrailType: draft.dynamicTrailType || 'STEP_R',
    dynamicStepR: Number(draft.dynamicStepR ?? 0.5),
    dynamicTrailPoints: Number(draft.dynamicTrailPoints ?? 15),
    givebackAutoExitEnabled: Boolean(draft.givebackAutoExitEnabled),
    givebackMinPeakR: Number(draft.givebackMinPeakR ?? 1.5),
    givebackMaxPercent: Number(draft.givebackMaxPercent ?? 35),
    equityKillSwitchEnabled: Boolean(draft.equityKillSwitchEnabled),
    dailyLossAutoFlattenPercent: Number(draft.dailyLossAutoFlattenPercent ?? 90),
    dailyProfitTargetLockEnabled: Boolean(draft.dailyProfitTargetLockEnabled),
    dailyProfitTargetAmount: Number(draft.dailyProfitTargetAmount ?? 0),
    dailyProfitTargetR: Number(draft.dailyProfitTargetR ?? 3.0),
    dailyProfitTargetAction: draft.dailyProfitTargetAction || 'LOCK_BE',
    nakedSlAutoRescueEnabled: Boolean(draft.nakedSlAutoRescueEnabled),
    nakedSlRunIndependently: draft.nakedSlRunIndependently !== false,
    nakedSlMode: draft.nakedSlMode || 'HYBRID_ADAPTIVE',
    nakedSlGraceSeconds: Number(draft.nakedSlGraceSeconds ?? 0),
    nakedSlRiskPercent: Number(draft.nakedSlRiskPercent ?? 1.0),
    nakedSlDefaultPoints: Number(draft.nakedSlDefaultPoints ?? 25),
    nakedSlAtrMultiplier: Number(draft.nakedSlAtrMultiplier ?? 1.5),
    nakedSlAtrTimeframe: draft.nakedSlAtrTimeframe || '5m',
    nakedSlMaePercentile: Number(draft.nakedSlMaePercentile ?? 80),
    nakedSlMinPoints: draft.nakedSlMinPoints ? Number(draft.nakedSlMinPoints) : undefined,
    nakedSlMaxPoints: draft.nakedSlMaxPoints ? Number(draft.nakedSlMaxPoints) : undefined,
    newsBlackoutPolicy: draft.newsBlackoutPolicy || 'LOCK_BE_IF_GREEN',
    newsBlackoutMinutesBefore: Number(draft.newsBlackoutMinutesBefore ?? 3),
    weekendGapShieldEnabled: Boolean(draft.weekendGapShieldEnabled),
    weekendFlattenMinutesBeforeClose: Number(draft.weekendFlattenMinutesBeforeClose ?? 15),
    stagnationAutoExitEnabled: Boolean(draft.stagnationAutoExitEnabled),
    stagnationMinutes: Number(draft.stagnationMinutes ?? 45),
    stagnationMaxMoveR: Number(draft.stagnationMaxMoveR ?? 0.3),
    scaleInEnabled: Boolean(draft.scaleInEnabled),
    scaleInTriggerR: Number(draft.scaleInTriggerR ?? 1.5),
    scaleInSizePercent: Number(draft.scaleInSizePercent ?? 50),
    scaleInCondition: draft.scaleInCondition || 'AFTER_TRUE_BE',
    executionConfirmationMode: draft.executionConfirmationMode || 'FULL_AUTO',
    countdownAbortSeconds: Number(draft.countdownAbortSeconds ?? 25),
    limitFallbackToMarketSeconds: Number(draft.limitFallbackToMarketSeconds ?? 15),
    misSquareOffEnabled: Boolean(draft.misSquareOffEnabled),
    misSquareOffTime: draft.misSquareOffTime || '15:14',
  };
}

export function AutoExecutionCommandCenter() {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const location = useLocation();
  const queryClient = useQueryClient();
  const { user, refreshUser } = useAuth();
  const { accounts } = useAccountScope();

  const initialAccountParam = useMemo(() => {
    const acc = new URLSearchParams(location.search).get('account');
    return acc && acc !== 'ALL' ? acc : 'GLOBAL';
  }, [location.search]);

  const initialSymbolParam = useMemo(() => {
    const sym = new URLSearchParams(location.search).get('symbol');
    return sym && sym !== 'ALL' ? sym.toUpperCase() : 'ALL';
  }, [location.search]);

  const [scope, setScope] = useState<string>(initialAccountParam);
  const [symbolScope, setSymbolScope] = useState<string>(initialSymbolParam);
  const [subTab, setSubTab] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [deletingSymbol, setDeletingSymbol] = useState(false);
  const [dirty, setDirty] = useState(false);

  const globalMerged: ILiveWatcherSettings = useMemo(
    () => ({
      ...DEFAULT_LIVE_WATCHER_SETTINGS,
      ...(user?.liveWatcherSettings || {}),
    }),
    [user?.liveWatcherSettings]
  );

  // Validate scope if accounts load later
  useEffect(() => {
    if (scope !== 'GLOBAL' && accounts.length > 0 && !accounts.some((a: any) => a.id === scope)) {
      setScope('GLOBAL');
    }
  }, [accounts, scope]);

  const isAccountScope = scope !== 'GLOBAL';
  const isSymbolScope = symbolScope !== 'ALL';
  const selectedAccount = accounts.find((a: any) => a.id === scope);

  const { data: accProfileRes, isLoading: loadingAccProfile } = useQuery({
    queryKey: ['auto-exec-account-profile', scope],
    queryFn: () => api.autoExecution.getAccountProfile(scope),
    enabled: isAccountScope,
  });

  const { data: symProfilesRes } = useQuery({
    queryKey: ['auto-exec-symbol-profiles', scope],
    queryFn: () => api.autoExecution.listSymbolProfiles(scope),
  });
  const savedSymbolProfiles: Record<string, ISymbolAutoExecutionProfile> = symProfilesRes?.profiles || {};
  const savedSymbolKeys = useMemo(() => Object.keys(savedSymbolProfiles).sort(), [savedSymbolProfiles]);

  const { data: tradedSymbolsRes } = useQuery({
    queryKey: ['auto-exec-traded-symbols', scope],
    queryFn: () => api.autoExecution.listSymbols({ accountId: isAccountScope ? scope : undefined }),
  });
  const tradedSymbols = tradedSymbolsRes?.symbols || [];

  const { data: pendingRes } = useQuery({
    queryKey: ['auto-exec-pending-approvals'],
    queryFn: () => api.autoExecution.listPendingApprovals(),
    refetchInterval: 15000,
  });
  const pendingCount = pendingRes?.approvals?.length || 0;

  const [overrideEnabled, setOverrideEnabled] = useState<boolean>(false);
  const [symbolOverrideEnabled, setSymbolOverrideEnabled] = useState<boolean>(true);
  const [draft, setDraft] = useState<ILiveWatcherSettings>(globalMerged);

  const baseForCurrentScope: ILiveWatcherSettings = useMemo(() => {
    if (!isAccountScope) return globalMerged;
    const accProf = accProfileRes?.profile;
    return accProf?.enabled ? ({ ...globalMerged, ...(accProf as any) } as ILiveWatcherSettings) : globalMerged;
  }, [isAccountScope, globalMerged, accProfileRes]);

  // Sync draft whenever scope, symbolScope, global settings, or fetched profiles change
  useEffect(() => {
    if (isSymbolScope) {
      const symProf = savedSymbolProfiles[symbolScope];
      setSymbolOverrideEnabled(symProf ? Boolean(symProf.enabled) : true);
      setDraft(symProf ? ({ ...baseForCurrentScope, ...(symProf as any) } as ILiveWatcherSettings) : baseForCurrentScope);
      setDirty(false);
      return;
    }
    if (!isAccountScope) {
      setOverrideEnabled(true);
      setDraft(globalMerged);
      setDirty(false);
      return;
    }
    const profile = accProfileRes?.profile;
    const enabled = Boolean(profile?.enabled);
    setOverrideEnabled(enabled);
    setDraft(enabled ? { ...globalMerged, ...(profile as any) } : globalMerged);
    setDirty(false);
  }, [isAccountScope, isSymbolScope, symbolScope, globalMerged, accProfileRes, savedSymbolProfiles, baseForCurrentScope]);

  const handlePatch = (patch: Partial<ILiveWatcherSettings>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const handleToggleOverride = (checked: boolean) => {
    setOverrideEnabled(checked);
    if (checked && !accProfileRes?.profile?.enabled) {
      setDraft({ ...globalMerged });
    }
    setDirty(true);
  };

  const handleDeleteSymbolOverride = async () => {
    if (!isSymbolScope) return;
    setDeletingSymbol(true);
    try {
      await api.autoExecution.deleteSymbolProfile(symbolScope, isAccountScope ? scope : undefined);
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-symbol-profiles', scope] });
      if (!isAccountScope) await refreshUser();
      toast.success(`Removed custom rule for ${symbolScope} — now inherits ${isAccountScope ? selectedAccount?.name : 'Global'} default.`);
      setSymbolScope('ALL');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete symbol rule.');
    } finally {
      setDeletingSymbol(false);
    }
  };

  const handleResetDraft = () => {
    if (isSymbolScope) {
      const symProf = savedSymbolProfiles[symbolScope];
      setSymbolOverrideEnabled(symProf ? Boolean(symProf.enabled) : true);
      setDraft(symProf ? ({ ...baseForCurrentScope, ...(symProf as any) } as ILiveWatcherSettings) : baseForCurrentScope);
    } else if (!isAccountScope) {
      setDraft(globalMerged);
    } else {
      const profile = accProfileRes?.profile;
      const enabled = Boolean(profile?.enabled);
      setOverrideEnabled(enabled);
      setDraft(enabled ? { ...globalMerged, ...(profile as any) } : globalMerged);
    }
    setDirty(false);
    toast.info('Reverted unsaved changes.');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (isSymbolScope) {
        await api.autoExecution.saveSymbolProfile(
          symbolScope,
          {
            symbol: symbolScope,
            enabled: symbolOverrideEnabled,
            defaultAutoExecute: Boolean(draft.defaultAutoExecute),
            defaultTargetMode: draft.defaultTargetMode,
            t1MultipleR: Number(draft.t1MultipleR ?? 1.0),
            t1ExitRatio: Number(draft.t1ExitRatio ?? 0.5),
            t1TrailingAction: draft.t1TrailingAction || 'TRUE_BE_WITH_FEES',
            t1TrailPoints: Number(draft.t1TrailPoints ?? 15),
            beCushionTicks: Number(draft.beCushionTicks ?? 2),
            t2Enabled: Boolean(draft.t2Enabled),
            t2MultipleR: Number(draft.t2MultipleR ?? 2.0),
            t2ExitRatio: Number(draft.t2ExitRatio ?? 0.25),
            t2TrailingAction: draft.t2TrailingAction || 'TRAIL_T1',
            t2TrailPoints: Number(draft.t2TrailPoints ?? 30),
            isFreeRunner: Boolean(draft.isFreeRunner),
            t3MultipleR: Number(draft.t3MultipleR ?? 3.5),
            autoBreakevenEnabled: Boolean(draft.autoBreakevenEnabled),
            autoBreakevenTriggerR: Number(draft.autoBreakevenTriggerR ?? 1.0),
            dynamicTrailingEnabled: Boolean(draft.dynamicTrailingEnabled),
            dynamicTriggerR: Number(draft.dynamicTriggerR ?? 1.5),
            dynamicTrailType: draft.dynamicTrailType || 'STEP_R',
            dynamicStepR: Number(draft.dynamicStepR ?? 0.5),
            dynamicTrailPoints: Number(draft.dynamicTrailPoints ?? 15),
            givebackAutoExitEnabled: Boolean(draft.givebackAutoExitEnabled),
            givebackMinPeakR: Number(draft.givebackMinPeakR ?? 1.5),
            givebackMaxPercent: Number(draft.givebackMaxPercent ?? 35),
            stagnationAutoExitEnabled: Boolean(draft.stagnationAutoExitEnabled),
            stagnationMinutes: Number(draft.stagnationMinutes ?? 45),
            stagnationMaxMoveR: Number(draft.stagnationMaxMoveR ?? 0.3),
            nakedSlAutoRescueEnabled: Boolean(draft.nakedSlAutoRescueEnabled),
            nakedSlRunIndependently: draft.nakedSlRunIndependently !== false,
            nakedSlMode: draft.nakedSlMode || 'HYBRID_ADAPTIVE',
            nakedSlGraceSeconds: Number(draft.nakedSlGraceSeconds ?? 0),
            nakedSlRiskPercent: Number(draft.nakedSlRiskPercent ?? 1.0),
            nakedSlDefaultPoints: Number(draft.nakedSlDefaultPoints ?? 25),
            nakedSlAtrMultiplier: Number(draft.nakedSlAtrMultiplier ?? 1.5),
            nakedSlAtrTimeframe: draft.nakedSlAtrTimeframe || '5m',
            nakedSlMaePercentile: Number(draft.nakedSlMaePercentile ?? 80),
            nakedSlMinPoints: draft.nakedSlMinPoints ? Number(draft.nakedSlMinPoints) : undefined,
            nakedSlMaxPoints: draft.nakedSlMaxPoints ? Number(draft.nakedSlMaxPoints) : undefined,
            appliedScenarioName: draft.appliedScenarioName,
            appliedAt: new Date().toISOString(),
          },
          isAccountScope ? scope : undefined
        );
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-symbol-profiles', scope] });
        if (!isAccountScope) await refreshUser();
        setDirty(false);
        toast.success(
          `Saved ${symbolScope} Auto-Execution rules (${isAccountScope ? selectedAccount?.name : 'Global'})!`
        );
      } else if (isAccountScope && selectedAccount) {
        const payload = buildAccountProfilePayload(draft, overrideEnabled);
        await api.autoExecution.saveAccountProfile(selectedAccount.id, payload);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-account-profile', selectedAccount.id] });
        setDirty(false);
        toast.success(
          overrideEnabled
            ? `Saved custom Auto-Execution rules for ${selectedAccount.name}!`
            : `${selectedAccount.name} now inherits your Global Default rules.`
        );
      } else {
        await api.settings.updateProfile({
          liveWatcherSettings: {
            defaultAutoExecute: Boolean(draft.defaultAutoExecute),
            defaultTargetMode: draft.defaultTargetMode,
            t1MultipleR: Number(draft.t1MultipleR),
            t1ExitRatio: Number(draft.t1ExitRatio),
            t1TrailingAction: draft.t1TrailingAction,
            t1TrailPoints: Number(draft.t1TrailPoints ?? 15),
            beCushionTicks: Number(draft.beCushionTicks ?? 2),
            t2Enabled: Boolean(draft.t2Enabled),
            t2MultipleR: Number(draft.t2MultipleR),
            t2ExitRatio: Number(draft.t2ExitRatio),
            t2TrailingAction: draft.t2TrailingAction,
            t2TrailPoints: Number(draft.t2TrailPoints ?? 30),
            isFreeRunner: Boolean(draft.isFreeRunner),
            t3MultipleR: Number(draft.t3MultipleR),
            autoBreakevenEnabled: Boolean(draft.autoBreakevenEnabled),
            autoBreakevenTriggerR: Number(draft.autoBreakevenTriggerR ?? 1.0),
            dynamicTrailingEnabled: Boolean(draft.dynamicTrailingEnabled),
            dynamicTriggerR: Number(draft.dynamicTriggerR),
            dynamicTrailType: draft.dynamicTrailType,
            dynamicStepR: Number(draft.dynamicStepR ?? 0.5),
            dynamicTrailPoints: Number(draft.dynamicTrailPoints ?? 15),
            givebackAutoExitEnabled: Boolean(draft.givebackAutoExitEnabled),
            givebackMinPeakR: Number(draft.givebackMinPeakR),
            givebackMaxPercent: Number(draft.givebackMaxPercent),
            stagnationAutoExitEnabled: Boolean(draft.stagnationAutoExitEnabled),
            stagnationMinutes: Number(draft.stagnationMinutes ?? 45),
            stagnationMaxMoveR: Number(draft.stagnationMaxMoveR ?? 0.3),
            equityKillSwitchEnabled: Boolean(draft.equityKillSwitchEnabled),
            dailyLossAutoFlattenPercent: Number(draft.dailyLossAutoFlattenPercent ?? 90),
            dailyProfitTargetLockEnabled: Boolean(draft.dailyProfitTargetLockEnabled),
            dailyProfitTargetAmount: Number(draft.dailyProfitTargetAmount ?? 0),
            dailyProfitTargetR: Number(draft.dailyProfitTargetR ?? 3.0),
            dailyProfitTargetAction: draft.dailyProfitTargetAction,
            nakedSlAutoRescueEnabled: Boolean(draft.nakedSlAutoRescueEnabled),
            nakedSlRunIndependently: draft.nakedSlRunIndependently !== false,
            nakedSlMode: draft.nakedSlMode || 'HYBRID_ADAPTIVE',
            nakedSlGraceSeconds: Number(draft.nakedSlGraceSeconds ?? 0),
            nakedSlRiskPercent: Number(draft.nakedSlRiskPercent ?? 1.0),
            nakedSlDefaultPoints: Number(draft.nakedSlDefaultPoints ?? 25),
            nakedSlAtrMultiplier: Number(draft.nakedSlAtrMultiplier ?? 1.5),
            nakedSlAtrTimeframe: draft.nakedSlAtrTimeframe || '5m',
            nakedSlMaePercentile: Number(draft.nakedSlMaePercentile ?? 80),
            nakedSlMinPoints: draft.nakedSlMinPoints ? Number(draft.nakedSlMinPoints) : undefined,
            nakedSlMaxPoints: draft.nakedSlMaxPoints ? Number(draft.nakedSlMaxPoints) : undefined,
            newsBlackoutPolicy: draft.newsBlackoutPolicy,
            newsBlackoutMinutesBefore: Number(draft.newsBlackoutMinutesBefore ?? 3),
            weekendGapShieldEnabled: Boolean(draft.weekendGapShieldEnabled),
            weekendFlattenMinutesBeforeClose: Number(draft.weekendFlattenMinutesBeforeClose ?? 15),
            misSquareOffEnabled: Boolean(draft.misSquareOffEnabled),
            misSquareOffTime: draft.misSquareOffTime,
            macroNewsLockoutEnabled: Boolean(draft.macroNewsLockoutEnabled),
            openingBellFreezeEnabled: Boolean(draft.openingBellFreezeEnabled),
            openingBellFreezeMinutes: Number(draft.openingBellFreezeMinutes ?? 5),
            executionConfirmationMode: draft.executionConfirmationMode,
            countdownAbortSeconds: Number(draft.countdownAbortSeconds ?? 25),
            limitFallbackToMarketSeconds: Number(draft.limitFallbackToMarketSeconds ?? 15),
            executionAlgorithm: draft.executionAlgorithm,
            maxSlippagePercent: Number(draft.maxSlippagePercent ?? 0.05),
            maxSlippagePoints: Number(draft.maxSlippagePoints ?? 2),
            spreadSurgeProtectionEnabled: Boolean(draft.spreadSurgeProtectionEnabled),
            spreadSurgeMultiplier: Number(draft.spreadSurgeMultiplier ?? 2.0),
            antiLoopProtectionEnabled: Boolean(draft.antiLoopProtectionEnabled),
            orderRateLimitPer5Sec: Number(draft.orderRateLimitPer5Sec ?? 3),
            scaleInEnabled: Boolean(draft.scaleInEnabled),
            scaleInTriggerR: Number(draft.scaleInTriggerR ?? 1.5),
            scaleInSizePercent: Number(draft.scaleInSizePercent ?? 50),
            scaleInCondition: draft.scaleInCondition,
            serverSideExecutionEnabled: Boolean(draft.serverSideExecutionEnabled),
            paperExecutionMode: Boolean(draft.paperExecutionMode),
            telegramNotifyOnAutoExecution: Boolean(draft.telegramNotifyOnAutoExecution),
            webhookAutoEntryEnabled: Boolean(draft.webhookAutoEntryEnabled),
            webhookDefaultAccountId: draft.webhookDefaultAccountId || undefined,
            webhookDefaultRiskPercent: Number(draft.webhookDefaultRiskPercent ?? 1.0),
          },
        });
        await refreshUser();
        setDirty(false);
        toast.success('Saved Global Live Auto-Execution rules!');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save Auto-Execution rules.');
    } finally {
      setSaving(false);
    }
  };

  const blueprintChips = useMemo(() => buildBlueprintChips(draft), [draft]);
  const isArmed = Boolean(draft.defaultAutoExecute);
  const fieldsDisabled = isSymbolScope ? !symbolOverrideEnabled : isAccountScope && !overrideEnabled;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* TOP COMMAND HEADER */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: isArmed ? alpha('#10B981', 0.45) : 'divider',
          bgcolor: isArmed
            ? alpha('#10B981', isDark ? 0.07 : 0.03)
            : isDark
              ? 'rgba(255,255,255,0.015)'
              : 'background.paper',
        }}
      >
        <CardContent sx={{ p: { xs: 2, sm: 2.5 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {/* Row 1: Title + Master Arm + Single Unified Save Button */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
              <BoltRounded sx={{ fontSize: 26, color: isArmed ? 'success.main' : 'text.secondary' }} />
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <Typography variant="h6" sx={{ fontWeight: 900, letterSpacing: '-0.02em' }}>
                    Auto-Execution Command Center
                  </Typography>
                  <Chip
                    size="small"
                    color={isArmed ? 'success' : 'default'}
                    label={isArmed ? '⚡ ARMED — LIVE AUTO-EXECUTE' : '✋ MANUAL CONFIRMATION MODE'}
                    sx={{ fontWeight: 900, fontSize: '0.7rem' }}
                  />
                  {dirty && (
                    <Chip
                      size="small"
                      color="warning"
                      variant="outlined"
                      label="Unsaved Changes"
                      sx={{ fontWeight: 800, fontSize: '0.68rem' }}
                    />
                  )}
                </Box>
                <Typography variant="caption" color="text.secondary">
                  Single source of truth for Global and Per-Account targets, runners, safety guards, and Rule Simulator deployments.
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Button
                component={RouterLink}
                to="/rule-simulator"
                size="small"
                variant="outlined"
                color="secondary"
                startIcon={<ScienceRounded />}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                Rule Simulator Lab
              </Button>
              {dirty && (
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  startIcon={<RestartAltRounded />}
                  onClick={handleResetDraft}
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
                >
                  Revert
                </Button>
              )}
              <Button
                size="small"
                variant="contained"
                color="primary"
                disabled={saving}
                startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <SaveRounded />}
                onClick={handleSave}
                sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2, px: 2 }}
              >
                {saving
                  ? 'Saving...'
                  : isSymbolScope
                    ? `Save ${symbolScope} Rules`
                    : isAccountScope
                      ? `Save ${selectedAccount?.name || 'Account'} Rules`
                      : 'Save Global Rules'}
              </Button>
            </Box>
          </Box>

          <Divider />

          {/* Row 2: Unified Scope Switcher (Global Default + Every Real Account) */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', mr: 0.5, textTransform: 'uppercase' }}>
                Rule Scope:
              </Typography>
              <Chip
                icon={<PublicRounded sx={{ fontSize: 16 }} />}
                label="Global Default"
                clickable
                color={scope === 'GLOBAL' ? 'primary' : 'default'}
                variant={scope === 'GLOBAL' ? 'filled' : 'outlined'}
                onClick={() => {
                  setScope('GLOBAL');
                  setSymbolScope('ALL');
                }}
                sx={{ fontWeight: 800 }}
              />
              {accounts.map((acc: any) => {
                const isSelected = scope === acc.id;
                return (
                  <Chip
                    key={acc.id}
                    icon={<AccountBalanceWalletRounded sx={{ fontSize: 15 }} />}
                    label={`${acc.name} (${acc.baseCurrency})`}
                    clickable
                    color={isSelected ? 'primary' : 'default'}
                    variant={isSelected ? 'filled' : 'outlined'}
                    onClick={() => {
                      setScope(acc.id);
                      setSymbolScope('ALL');
                    }}
                    sx={{ fontWeight: 800 }}
                  />
                );
              })}
            </Box>

            {/* Master Arming Toggle for Active Scope */}
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                px: 1.5,
                py: 0.5,
                borderRadius: 2,
                border: '1px solid',
                borderColor: isArmed ? alpha('#10B981', 0.4) : 'divider',
                bgcolor: isArmed ? alpha('#10B981', 0.08) : 'transparent',
                opacity: fieldsDisabled ? 0.55 : 1,
              }}
            >
              <Typography variant="caption" sx={{ fontWeight: 800 }}>
                Auto-Execute Live
              </Typography>
              <Switch
                size="small"
                color="success"
                disabled={fieldsDisabled}
                checked={isArmed}
                onChange={(e) => handlePatch({ defaultAutoExecute: e.target.checked })}
              />
            </Box>
          </Box>

          {/* Row 2B: Symbol-Wise Override Bar */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', mr: 0.5, textTransform: 'uppercase' }}>
                Symbol Rule:
              </Typography>
              <Chip
                size="small"
                label="All Symbols (Base)"
                clickable
                color={symbolScope === 'ALL' ? 'secondary' : 'default'}
                variant={symbolScope === 'ALL' ? 'filled' : 'outlined'}
                onClick={() => setSymbolScope('ALL')}
                sx={{ fontWeight: 800 }}
              />
              {savedSymbolKeys.map((sym) => {
                const prof = savedSymbolProfiles[sym];
                const isSel = symbolScope === sym;
                return (
                  <Chip
                    key={sym}
                    size="small"
                    icon={<CandlestickChartRounded sx={{ fontSize: 14 }} />}
                    label={`${sym}${prof?.enabled ? ' ✓' : ' (Off)'}`}
                    clickable
                    color={isSel ? 'secondary' : prof?.enabled ? 'success' : 'default'}
                    variant={isSel ? 'filled' : 'outlined'}
                    onClick={() => {
                      setSymbolScope(sym);
                      setSubTab(0);
                    }}
                    sx={{ fontWeight: 800 }}
                  />
                );
              })}
              {isSymbolScope && !savedSymbolKeys.includes(symbolScope) && (
                <Chip
                  size="small"
                  icon={<CandlestickChartRounded sx={{ fontSize: 14 }} />}
                  label={`${symbolScope} (New)`}
                  color="secondary"
                  sx={{ fontWeight: 800 }}
                />
              )}
              <FormControl size="small" sx={{ minWidth: 165 }}>
                <Select
                  displayEmpty
                  value=""
                  onChange={(e) => {
                    const picked = String(e.target.value || '');
                    if (!picked) return;
                    setSymbolScope(picked.toUpperCase());
                    setSubTab(0);
                    setDirty(true);
                  }}
                  sx={{ height: 28, fontSize: '0.76rem', fontWeight: 700, borderRadius: 4 }}
                >
                  <MenuItem value="" disabled>
                    + Add Symbol Override...
                  </MenuItem>
                  {tradedSymbols
                    .filter((s) => !savedSymbolKeys.includes(s.symbol.toUpperCase()))
                    .map((s) => (
                      <MenuItem key={s.symbol} value={s.symbol}>
                        {s.symbol} ({s.count} trades)
                      </MenuItem>
                    ))}
                </Select>
              </FormControl>
            </Box>
          </Box>

          {/* Per-Symbol Override Control Strip */}
          {isSymbolScope && (
            <Alert
              severity={symbolOverrideEnabled ? 'success' : 'info'}
              icon={<CandlestickChartRounded fontSize="small" />}
              sx={{ borderRadius: 2, py: 0.5 }}
              action={
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                    Active
                  </Typography>
                  <Switch
                    size="small"
                    color="success"
                    checked={symbolOverrideEnabled}
                    onChange={(e) => {
                      setSymbolOverrideEnabled(e.target.checked);
                      setDirty(true);
                    }}
                  />
                  {savedSymbolKeys.includes(symbolScope) && (
                    <Button
                      size="small"
                      color="error"
                      variant="outlined"
                      disabled={deletingSymbol}
                      startIcon={<DeleteOutlineRounded sx={{ fontSize: 15 }} />}
                      onClick={handleDeleteSymbolOverride}
                      sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5, py: 0.25 }}
                    >
                      Remove
                    </Button>
                  )}
                </Box>
              }
            >
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                <strong>Symbol-Wise Override ({symbolScope})</strong> on{' '}
                <strong>{isAccountScope ? selectedAccount?.name : 'Global Default'}</strong> — takes highest priority over account &amp; global defaults for all future <strong>{symbolScope}</strong> trades.
              </Typography>
            </Alert>
          )}

          {/* Per-Account Override Control Strip */}
          {!isSymbolScope && isAccountScope && selectedAccount && (
            <Alert
              severity={overrideEnabled ? 'success' : 'info'}
              icon={overrideEnabled ? <CheckCircleRounded fontSize="small" /> : undefined}
              sx={{ borderRadius: 2, py: 0.5 }}
              action={
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800 }}>
                    Custom Override
                  </Typography>
                  <Switch
                    size="small"
                    color="success"
                    checked={overrideEnabled}
                    onChange={(e) => handleToggleOverride(e.target.checked)}
                  />
                </Box>
              }
            >
              {loadingAccProfile ? (
                <Typography variant="caption">Loading {selectedAccount.name} profile...</Typography>
              ) : overrideEnabled ? (
                <Typography variant="caption" sx={{ fontWeight: 700 }}>
                  <strong>{selectedAccount.name}</strong> uses its own dedicated Auto-Execution rules (independent from Global Default).
                </Typography>
              ) : (
                <Typography variant="caption">
                  <strong>{selectedAccount.name}</strong> currently inherits your <strong>Global Default</strong> rules. Toggle <strong>Custom Override</strong> ON to customize targets, runners, or guards specifically for this account.
                </Typography>
              )}
            </Alert>
          )}

          {/* Row 3: Live Rule Blueprint Pipeline */}
          <Box
            sx={{
              p: 1.25,
              borderRadius: 2,
              bgcolor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
              border: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              <Typography variant="caption" sx={{ fontWeight: 900, color: 'text.secondary', textTransform: 'uppercase', mr: 0.5 }}>
                Active Blueprint:
              </Typography>
              {blueprintChips.map((chip, idx) => (
                <Chip
                  key={idx}
                  size="small"
                  color={chip.color}
                  variant="outlined"
                  label={chip.label}
                  sx={{ fontWeight: 800, fontSize: '0.72rem' }}
                />
              ))}
            </Box>
            {draft.appliedScenarioName && (
              <Chip
                size="small"
                color="secondary"
                label={`Applied from Simulator: ${draft.appliedScenarioName}`}
                sx={{ fontWeight: 800, fontSize: '0.68rem' }}
              />
            )}
          </Box>
        </CardContent>
      </Card>

      {/* CLEAN 4-TAB ARCHITECTURE */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs
          value={subTab}
          onChange={(_, v) => setSubTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{
            '& .MuiTab-root': { textTransform: 'none', fontWeight: 800, minHeight: 46 },
          }}
        >
          <Tab icon={<TrackChangesRounded sx={{ fontSize: 18 }} />} iconPosition="start" label="Targets & Runners" />
          <Tab icon={<ShieldRounded sx={{ fontSize: 18 }} />} iconPosition="start" label="Safety & Prop Guards" />
          <Tab icon={<HubRounded sx={{ fontSize: 18 }} />} iconPosition="start" label="Routing & Webhooks" />
          <Tab
            icon={
              <Badge badgeContent={pendingCount} color="warning">
                <HistoryRounded sx={{ fontSize: 18 }} />
              </Badge>
            }
            iconPosition="start"
            label="Live Queue & Audit"
          />
        </Tabs>
      </Box>

      {subTab === 0 && (
        <TargetsAndRunnersTab draft={draft} onPatch={handlePatch} disabled={fieldsDisabled} />
      )}
      {subTab === 1 && (
        <SafetyAndGuardsTab
          draft={draft}
          onPatch={handlePatch}
          disabled={fieldsDisabled}
          isAccountScope={isAccountScope}
          accountId={isAccountScope ? scope : undefined}
          symbolScope={isSymbolScope ? symbolScope : undefined}
          tradedSymbols={tradedSymbols.map((s) => s.symbol)}
          currencySymbol={
            selectedAccount
              ? (selectedAccount.baseCurrency || selectedAccount.profile?.baseCurrency || 'INR').toUpperCase() === 'USD'
                ? '$'
                : '₹'
              : undefined
          }
        />
      )}
      {subTab === 2 && (
        <RoutingAndWebhooksTab
          draft={draft}
          onPatch={handlePatch}
          accounts={accounts}
          isAccountScope={isAccountScope}
          disabled={fieldsDisabled}
          onRefreshUser={refreshUser}
        />
      )}
      {subTab === 3 && <QueueAndAuditTab selectedAccountId={scope} />}
    </Box>
  );
}
