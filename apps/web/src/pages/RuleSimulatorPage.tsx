import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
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
  LinearProgress,
  MenuItem,
  Select,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import ScienceRounded from '@mui/icons-material/ScienceRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import TuneRounded from '@mui/icons-material/TuneRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import SettingsRounded from '@mui/icons-material/SettingsRounded';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type IAccountAutoExecutionProfile,
  type IAutoExecutionOptimizerCandidate,
  type IAutoExecutionSimulationInput,
  type IAutoExecutionSimulationJobStatus,
  type IAutoExecutionSimulationResult,
  type MarketRegimeType,
} from '@tradevault/shared';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.js';
import { useAccountScope } from '../context/AccountScopeContext.js';
import { useDateRange } from '../context/DateRangeContext.js';
import { toast } from '../context/ToastContext.js';
import { SimulatorResultsView } from '../components/simulator/SimulatorResultsView.js';
import { AutoOptimizerPanel } from '../components/simulator/AutoOptimizerPanel.js';
import { ShadowTestAndDecayPanel } from '../components/simulator/ShadowTestAndDecayPanel.js';
import { QuantRiskLabPanel } from '../components/simulator/QuantRiskLabPanel.js';
import {
  mapLiveProfileToSimRules,
  mapSimRulesToLivePayload,
  summarizeLiveProfile,
} from '../lib/autoExecutionMapper.js';

function FieldHelp({ tip }: { tip: string }) {
  return (
    <Tooltip title={tip} arrow placement="top">
      <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer', flexShrink: 0 }} />
    </Tooltip>
  );
}

const STAGE_STEPS = [
  { key: 'LOADING_TRADES', label: '1. Trades' },
  { key: 'LOADING_CANDLES', label: '2. OHLC Candles' },
  { key: 'REPLAYING_BARS', label: '3. Bar-by-Bar Replay' },
  { key: 'COMPUTING_METRICS', label: '4. Curves & Math' },
];

export function RuleSimulatorPage() {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const queryClient = useQueryClient();
  const { user, refreshUser } = useAuth();
  const { accounts, selectedAccountId } = useAccountScope();
  const { startDate: globalStart, endDate: globalEnd } = useDateRange();

  const [accountId, setAccountId] = useState<string>(selectedAccountId || 'ALL');
  const [symbol, setSymbol] = useState<string>('ALL');
  const [direction, setDirection] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [session, setSession] = useState<string>('ALL');
  const [marketRegime, setMarketRegime] = useState<'ALL' | MarketRegimeType>('ALL');
  const [availableSymbols, setAvailableSymbols] = useState<Array<{ symbol: string; count: number; currencies: string[] }>>([]);
  const [ohlcCoverage, setOhlcCoverage] = useState<{
    totalTrades: number;
    exact1mCount: number;
    exact5mCount: number;
    coveredCount: number;
    missingCount: number;
    coveragePercent: number;
    vaultDaysCount: number;
  } | null>(null);
  const [backfillingOhlc, setBackfillingOhlc] = useState(false);
  const [startDate, setStartDate] = useState<string>(globalStart || '');
  const [endDate, setEndDate] = useState<string>(globalEnd || '');

  // Custom simulation rule state
  const [autoBe, setAutoBe] = useState(true);
  const [beR, setBeR] = useState(1.0);
  const [beCushionTicks, setBeCushionTicks] = useState(2);
  const [t1R, setT1R] = useState(1.0);
  const [t1Ratio, setT1Ratio] = useState(0.5);
  const [t1MoveBe, setT1MoveBe] = useState(true);
  const [t2Enabled, setT2Enabled] = useState(true);
  const [t2R, setT2R] = useState(2.0);
  const [t2Ratio, setT2Ratio] = useState(0.25);
  const [finalTargetEnabled, setFinalTargetEnabled] = useState(false);
  const [finalTargetR, setFinalTargetR] = useState(5.0);
  const [allowPostExitCandles, setAllowPostExitCandles] = useState(false);
  const [trailEnabled, setTrailEnabled] = useState(true);
  const [trailType, setTrailType] = useState<'STEP_R' | 'HIGH_WATER_POINTS'>('STEP_R');
  const [trailTriggerR, setTrailTriggerR] = useState(1.5);
  const [trailStepR, setTrailStepR] = useState(0.5);
  const [trailPoints, setTrailPoints] = useState(15);
  const [givebackEnabled, setGivebackEnabled] = useState(true);
  const [givebackMinPeakR, setGivebackMinPeakR] = useState(1.5);
  const [givebackMaxPct, setGivebackMaxPct] = useState(35);
  const [stagEnabled, setStagEnabled] = useState(false);
  const [stagMins, setStagMins] = useState(45);
  const [stagMaxR, setStagMaxR] = useState(0.3);
  const [slippageR, setSlippageR] = useState(0.02);
  const [onlyCandles, setOnlyCandles] = useState(false);

  const [activeTab, setActiveTab] = useState<'OPTIMIZER' | 'CUSTOM' | 'SHADOW_DECAY' | 'RISK_LAB'>('OPTIMIZER');
  const [applyingOptimizerName, setApplyingOptimizerName] = useState<string | null>(null);
  const [accountOverride, setAccountOverride] = useState<IAccountAutoExecutionProfile | null>(null);
  const [symbolProfiles, setSymbolProfiles] = useState<Record<string, any>>({});
  const [loadingLiveProfile, setLoadingLiveProfile] = useState(false);
  const [togglingArm, setTogglingArm] = useState(false);

  // Live progress job & results state
  const [job, setJob] = useState<IAutoExecutionSimulationJobStatus | null>(null);
  const [result, setResult] = useState<IAutoExecutionSimulationResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [applyingTarget, setApplyingTarget] = useState<'GLOBAL' | 'ACCOUNT' | 'SYMBOL' | null>(null);
  const pollRef = useRef<number | null>(null);

  const fetchAccountLiveProfile = useCallback(async (accId: string) => {
    setLoadingLiveProfile(true);
    try {
      const [accRes, symRes] = await Promise.all([
        accId && accId !== 'ALL' ? api.autoExecution.getAccountProfile(accId).catch(() => null) : Promise.resolve(null),
        api.autoExecution.listSymbolProfiles(accId !== 'ALL' ? accId : undefined).catch(() => null),
      ]);
      setAccountOverride(accRes?.profile || null);
      setSymbolProfiles(symRes?.profiles || {});
    } finally {
      setLoadingLiveProfile(false);
    }
  }, []);

  useEffect(() => {
    setAccountId(selectedAccountId || 'ALL');
  }, [selectedAccountId]);

  useEffect(() => {
    void fetchAccountLiveProfile(accountId);
  }, [accountId, fetchAccountLiveProfile]);

  useEffect(() => {
    let cancelled = false;
    api.autoExecution
      .listSymbols({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      })
      .then((res) => {
        if (cancelled) return;
        const list = res.symbols || [];
        setAvailableSymbols(list);
        if (symbol !== 'ALL' && !list.some((s) => s.symbol === symbol)) {
          setSymbol('ALL');
        }
      })
      .catch(() => {
        if (!cancelled) setAvailableSymbols([]);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, startDate, endDate]);

  useEffect(() => {
    let cancelled = false;
    api.autoExecution
      .getOhlcCoverage({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol !== 'ALL' ? symbol : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      })
      .then((res) => {
        if (!cancelled) setOhlcCoverage(res);
      })
      .catch(() => {
        if (!cancelled) setOhlcCoverage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, symbol, startDate, endDate]);

  const handleBackfillOhlc = async () => {
    if (backfillingOhlc) return;
    setBackfillingOhlc(true);
    try {
      const res = await api.autoExecution.backfillOhlc({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol !== 'ALL' ? symbol : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        maxFetch: 15,
      });
      setOhlcCoverage(res.coverage);
      if (res.rateLimited) {
        toast.warning(
          res.rateLimitMessage ||
            `Broker OHLC API rate-limited (429). Fetched ${res.fetchedCount} trade(s) before pausing — retry in a few minutes.`
        );
      } else {
        toast.success(
          `OHLC Vault updated: ${res.coverage.coveredCount}/${res.coverage.totalTrades} trades covered (${res.coverage.coveragePercent}%) · ${res.fetchedCount} fetched, ${res.vaultDaysUpdated} vault days compressed.`
        );
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to backfill OHLC candles.');
    } finally {
      setBackfillingOhlc(false);
    }
  };

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  const applyDatePreset = (preset: '7D' | 'THIS_WEEK' | '14D' | '30D' | 'THIS_MONTH' | '90D' | 'ALL') => {
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const end = toYmd(now);
    const startObj = new Date(now);
    if (preset === '7D') startObj.setDate(now.getDate() - 6);
    else if (preset === '14D') startObj.setDate(now.getDate() - 13);
    else if (preset === '30D') startObj.setDate(now.getDate() - 29);
    else if (preset === '90D') startObj.setDate(now.getDate() - 89);
    else if (preset === 'THIS_WEEK') {
      const day = now.getDay() || 7; // Mon=1..Sun=7
      startObj.setDate(now.getDate() - (day - 1));
    } else if (preset === 'THIS_MONTH') {
      startObj.setDate(1);
    }
    setStartDate(toYmd(startObj));
    setEndDate(end);
  };

  const applyPreset = (preset: 'LIVE' | 'BALANCED' | 'PROTECTOR' | 'RUNNER' | 'PROP') => {
    if (preset === 'LIVE') {
      const s = mapLiveProfileToSimRules(effectiveLiveRules);
      setAutoBe(Boolean(s.autoBreakevenEnabled));
      setBeR(s.autoBreakevenTriggerR ?? 1.0);
      setBeCushionTicks(s.beCushionTicks ?? 2);
      setT1R(s.t1MultipleR ?? 1.0);
      setT1Ratio(s.t1ExitRatio ?? 0.5);
      setT1MoveBe(Boolean(s.t1MoveSlToBe));
      setT2Enabled(Boolean(s.t2Enabled));
      setT2R(s.t2MultipleR ?? 2.0);
      setT2Ratio(s.t2ExitRatio ?? 0.25);
      setFinalTargetEnabled(Boolean(s.finalTargetEnabled));
      setFinalTargetR(s.finalTargetR ?? 5.0);
      setTrailEnabled(Boolean(s.dynamicTrailingEnabled));
      setTrailType(s.dynamicTrailType === 'HIGH_WATER_POINTS' ? 'HIGH_WATER_POINTS' : 'STEP_R');
      setTrailTriggerR(s.dynamicTriggerR ?? 1.5);
      setTrailStepR(s.dynamicStepR ?? 0.5);
      setTrailPoints(s.dynamicTrailPoints ?? 15);
      setGivebackEnabled(Boolean(s.givebackAutoExitEnabled));
      setGivebackMinPeakR(s.givebackMinPeakR ?? 1.5);
      setGivebackMaxPct(s.givebackMaxPercent ?? 35);
      setStagEnabled(Boolean(s.stagnationAutoExitEnabled));
      setStagMins(s.stagnationMinutes ?? 45);
      setStagMaxR(s.stagnationMaxMoveR ?? 0.3);
      toast.info(
        `Loaded live Auto-Execution rules for ${accountId !== 'ALL' ? selectedAccObj?.name || 'selected account' : 'Global Live'}.`
      );
      return;
    }

    if (preset === 'BALANCED') {
      setAutoBe(true); setBeR(1.0); setT1R(1.0); setT1Ratio(0.5); setT1MoveBe(true);
      setT2Enabled(true); setT2R(2.0); setT2Ratio(0.25);
      setTrailEnabled(true); setTrailType('STEP_R'); setTrailTriggerR(1.5); setTrailStepR(0.5);
      setGivebackEnabled(true); setGivebackMinPeakR(1.5); setGivebackMaxPct(35);
      setStagEnabled(false);
    } else if (preset === 'PROTECTOR') {
      setAutoBe(true); setBeR(0.8); setT1R(1.0); setT1Ratio(0.6); setT1MoveBe(true);
      setT2Enabled(true); setT2R(1.5); setT2Ratio(0.25);
      setTrailEnabled(true); setTrailType('STEP_R'); setTrailTriggerR(1.2); setTrailStepR(0.35);
      setGivebackEnabled(true); setGivebackMinPeakR(1.2); setGivebackMaxPct(25);
      setStagEnabled(true); setStagMins(40); setStagMaxR(0.25);
    } else if (preset === 'RUNNER') {
      setAutoBe(true); setBeR(1.2); setT1R(1.5); setT1Ratio(0.3); setT1MoveBe(true);
      setT2Enabled(false);
      setTrailEnabled(true); setTrailType('STEP_R'); setTrailTriggerR(2.0); setTrailStepR(0.75);
      setGivebackEnabled(true); setGivebackMinPeakR(2.5); setGivebackMaxPct(40);
      setStagEnabled(false);
    } else if (preset === 'PROP') {
      setAutoBe(true); setBeR(0.9); setT1R(1.0); setT1Ratio(0.5); setT1MoveBe(true);
      setT2Enabled(true); setT2R(1.8); setT2Ratio(0.3);
      setTrailEnabled(true); setTrailType('STEP_R'); setTrailTriggerR(1.4); setTrailStepR(0.4);
      setGivebackEnabled(true); setGivebackMinPeakR(1.3); setGivebackMaxPct(30);
      setStagEnabled(true); setStagMins(45); setStagMaxR(0.25);
    }
    toast.info(`Preset "${preset}" loaded — click Run Exact Simulation to test!`);
  };

  const handleRunSimulation = async (overrideRules?: IAutoExecutionSimulationInput) => {
    if (isRunning) return;
    if (pollRef.current) window.clearInterval(pollRef.current);

    setIsRunning(true);
    setJob({
      jobId: 'init',
      status: 'RUNNING',
      stage: 'LOADING_TRADES',
      progressPercent: 5,
      currentStatusText: 'Initializing bar-by-bar simulation job...',
      processedTrades: 0,
      totalTrades: 0,
      candlesScanned: 0,
      candleReplayedSoFar: 0,
      elapsedMs: 0,
    });

    const payload: IAutoExecutionSimulationInput = overrideRules
      ? {
          ...overrideRules,
          accountId: accountId !== 'ALL' ? accountId : undefined,
          symbol: symbol !== 'ALL' ? symbol : undefined,
          direction: direction !== 'ALL' ? direction : undefined,
          session: session !== 'ALL' ? session : undefined,
          marketRegime: marketRegime !== 'ALL' ? marketRegime : undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        }
      : {
          accountId: accountId !== 'ALL' ? accountId : undefined,
          symbol: symbol !== 'ALL' ? symbol : undefined,
          direction: direction !== 'ALL' ? direction : undefined,
          session: session !== 'ALL' ? session : undefined,
          marketRegime: marketRegime !== 'ALL' ? marketRegime : undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          autoBreakevenEnabled: autoBe,
          autoBreakevenTriggerR: Number(beR),
          beCushionTicks: Number(beCushionTicks),
          t1MultipleR: Number(t1R),
          t1ExitRatio: Number(t1Ratio),
          t1MoveSlToBe: t1MoveBe,
          t2Enabled,
          t2MultipleR: Number(t2R),
          t2ExitRatio: Number(t2Ratio),
          finalTargetEnabled,
          finalTargetR: Number(finalTargetR),
          allowPostExitCandles,
          dynamicTrailingEnabled: trailEnabled,
          dynamicTriggerR: Number(trailTriggerR),
          dynamicTrailType: trailType,
          dynamicStepR: Number(trailStepR),
          dynamicTrailPoints: Number(trailPoints),
          givebackAutoExitEnabled: givebackEnabled,
          givebackMinPeakR: Number(givebackMinPeakR),
          givebackMaxPercent: Number(givebackMaxPct),
          stagnationAutoExitEnabled: stagEnabled,
          stagnationMinutes: Number(stagMins),
          stagnationMaxMoveR: Number(stagMaxR),
          slippageRPerFill: Number(slippageR),
          onlyCandleReplayed: onlyCandles,
        };

    try {
      const started = await api.autoExecution.startSimulation(payload);
      setJob(started);

      let inFlight = false;
      let settled = false;
      pollRef.current = window.setInterval(async () => {
        if (inFlight || settled) return;
        inFlight = true;
        try {
          const status = await api.autoExecution.getSimulationJob(started.jobId);
          if (settled) return;
          setJob(status);
          if (status.status === 'COMPLETED') {
            settled = true;
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setIsRunning(false);
            if (status.result) {
              setResult(status.result);
              toast.success(
                `Analysis complete (${status.result.tradesEvaluated} trades · ${status.result.totalCandlesScanned.toLocaleString()} OHLC bars replayed)!`,
                { id: `sim-done-${started.jobId}` }
              );
            }
          } else if (status.status === 'FAILED') {
            settled = true;
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setIsRunning(false);
            toast.error(status.error || 'Simulation failed.', { id: `sim-err-${started.jobId}` });
          }
        } catch (pollErr: any) {
          if (settled) return;
          settled = true;
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          setIsRunning(false);
          toast.error(pollErr?.message || 'Lost connection to simulation job.', { id: `sim-err-${started.jobId}` });
        } finally {
          inFlight = false;
        }
      }, 450);
    } catch (err: any) {
      setIsRunning(false);
      setJob(null);
      toast.error(err?.message || 'Unable to start simulation.');
    }
  };

  const handleApplyRules = async (target: 'GLOBAL' | 'ACCOUNT' | 'SYMBOL') => {
    setApplyingTarget(target);
    const customRules: IAutoExecutionSimulationInput = {
      autoBreakevenEnabled: autoBe,
      autoBreakevenTriggerR: Number(beR),
      beCushionTicks: Number(beCushionTicks),
      t1MultipleR: Number(t1R),
      t1ExitRatio: Number(t1Ratio),
      t1MoveSlToBe: t1MoveBe,
      t2Enabled,
      t2MultipleR: Number(t2R),
      t2ExitRatio: Number(t2Ratio),
      finalTargetEnabled,
      finalTargetR: Number(finalTargetR),
      dynamicTrailingEnabled: trailEnabled,
      dynamicTriggerR: Number(trailTriggerR),
      dynamicTrailType: trailType,
      dynamicStepR: Number(trailStepR),
      dynamicTrailPoints: Number(trailPoints),
      givebackAutoExitEnabled: givebackEnabled,
      givebackMinPeakR: Number(givebackMinPeakR),
      givebackMaxPercent: Number(givebackMaxPct),
      stagnationAutoExitEnabled: stagEnabled,
      stagnationMinutes: Number(stagMins),
      stagnationMaxMoveR: Number(stagMaxR),
    };
    const label = finalTargetEnabled && t1Ratio <= 0 ? `Custom Fixed 1:${finalTargetR} Target` : 'Custom Simulator Rules';
    try {
      if (target === 'SYMBOL' && symbol !== 'ALL') {
        const mapped = mapSimRulesToLivePayload(customRules, label, effectiveLiveRules.defaultAutoExecute);
        await api.autoExecution.saveSymbolProfile(
          symbol,
          { symbol, enabled: true, ...mapped },
          accountId !== 'ALL' ? accountId : undefined
        );
        await fetchAccountLiveProfile(accountId);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-symbol-profiles'] });
        if (accountId === 'ALL') await refreshUser();
        toast.success(
          `Applied custom rules specifically to ${symbol} (${accountId !== 'ALL' ? selectedAccObj?.name || 'selected account' : 'Global'})!`
        );
      } else if (target === 'ACCOUNT' && accountId !== 'ALL') {
        const mapped = mapSimRulesToLivePayload(customRules, label, accountOverride?.defaultAutoExecute);
        await api.autoExecution.saveAccountProfile(accountId, { enabled: true, ...mapped });
        await fetchAccountLiveProfile(accountId);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-account-profile', accountId] });
        toast.success('Applied custom rules to the selected account profile!');
      } else {
        const mapped = mapSimRulesToLivePayload(customRules, label);
        await api.settings.updateProfile({
          liveWatcherSettings: {
            ...mapped,
            beCushionTicks: Number(beCushionTicks),
          },
        });
        await refreshUser();
        toast.success('Applied custom rules to your Global Live Auto-Execution settings!');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to apply custom rules.');
    } finally {
      setApplyingTarget(null);
    }
  };

  const handleInspectOptimizedScenario = (rules: IAutoExecutionSimulationInput, name: string) => {
    setAutoBe(Boolean(rules.autoBreakevenEnabled));
    setBeR(rules.autoBreakevenTriggerR ?? 1.0);
    setBeCushionTicks(rules.beCushionTicks ?? 2);
    setT1R(rules.t1MultipleR ?? 1.0);
    setT1Ratio(rules.t1ExitRatio ?? 0);
    setT1MoveBe(Boolean(rules.t1MoveSlToBe));
    setT2Enabled(Boolean(rules.t2Enabled));
    setT2R(rules.t2MultipleR ?? 2.0);
    setT2Ratio(rules.t2ExitRatio ?? 0.25);
    setFinalTargetEnabled(Boolean(rules.finalTargetEnabled));
    setFinalTargetR(rules.finalTargetR ?? 5.0);
    setAllowPostExitCandles(Boolean(rules.allowPostExitCandles));
    setTrailEnabled(Boolean(rules.dynamicTrailingEnabled));
    setTrailType(rules.dynamicTrailType === 'HIGH_WATER_POINTS' ? 'HIGH_WATER_POINTS' : 'STEP_R');
    setTrailTriggerR(rules.dynamicTriggerR ?? 1.5);
    setTrailStepR(rules.dynamicStepR ?? 0.5);
    setTrailPoints(rules.dynamicTrailPoints ?? 15);
    setGivebackEnabled(Boolean(rules.givebackAutoExitEnabled));
    setGivebackMinPeakR(rules.givebackMinPeakR ?? 1.5);
    setGivebackMaxPct(rules.givebackMaxPercent ?? 35);
    setStagEnabled(Boolean(rules.stagnationAutoExitEnabled));
    setStagMins(rules.stagnationMinutes ?? 45);
    setStagMaxR(rules.stagnationMaxMoveR ?? 0.3);
    setActiveTab('CUSTOM');
    toast.info(`Loaded "${name}" — running full equity curve & trade math proof...`);
    void handleRunSimulation(rules);
  };

  const { data: shadowTestsData } = useQuery({
    queryKey: ['auto-exec-shadow-tests'],
    queryFn: () => api.autoExecution.listShadowTests(),
    staleTime: 30_000,
  });

  const isScenarioShadowing = useCallback(
    (cand: IAutoExecutionOptimizerCandidate) => {
      const scorecards = shadowTestsData?.scorecards || [];
      const normAcc = accountId && accountId !== 'ALL' ? accountId : '';
      const normSym = symbol && symbol !== 'ALL' ? symbol.trim().toUpperCase() : '';
      const normDir = direction && direction !== 'ALL' ? direction : 'ALL';
      const normSess = session && session !== 'ALL' ? session.trim().toUpperCase() : '';
      const normName = String(cand.name || '').trim().toLowerCase();
      const normSummary = String(cand.ruleSummary || '').trim().toLowerCase();

      return scorecards.some((sc) => {
        const cfg = sc.config;
        if (cfg.status !== 'ACTIVE') return false;
        const cAcc = cfg.accountId && cfg.accountId !== 'ALL' ? cfg.accountId : '';
        const cSym = cfg.symbol && cfg.symbol !== 'ALL' ? cfg.symbol.trim().toUpperCase() : '';
        const cDir = cfg.direction && cfg.direction !== 'ALL' ? cfg.direction : 'ALL';
        const cSess = cfg.session && cfg.session !== 'ALL' ? cfg.session.trim().toUpperCase() : '';
        if (cAcc !== normAcc || cSym !== normSym || cDir !== normDir || cSess !== normSess) {
          return false;
        }
        const cName = String(cfg.name || '').trim().toLowerCase();
        const cSummary = String(cfg.ruleSummary || '').trim().toLowerCase();
        return cName === normName || (normSummary.length > 0 && cSummary === normSummary);
      });
    },
    [shadowTestsData, accountId, symbol, direction, session]
  );

  const handleStartShadowTest = async (cand: IAutoExecutionOptimizerCandidate) => {
    if (isScenarioShadowing(cand)) {
      toast.info(`"${cand.name}" is already running in Shadow-Test mode for this scope.`);
      return;
    }
    try {
      await api.autoExecution.startShadowTest({
        name: cand.name,
        ruleSummary: cand.ruleSummary,
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol !== 'ALL' ? symbol : undefined,
        direction: direction !== 'ALL' ? direction : undefined,
        session: session !== 'ALL' ? session : undefined,
        durationDays: 7,
        rules: cand.rules,
      });
      await queryClient.invalidateQueries({ queryKey: ['auto-exec-shadow-tests'] });
      toast.success(
        `Started 7-Day Live Shadow-Test for "${cand.name}"! Track forward P&L vs. Manual in the Shadow-Tests & Edge Decay tab.`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to start shadow-test.');
    }
  };

  const handleApplyOptimizedScenario = async (
    rules: IAutoExecutionSimulationInput,
    name: string,
    symbolOverride?: string
  ) => {
    const targetSym = symbolOverride || (symbol !== 'ALL' ? symbol : undefined);
    const applyKey = symbolOverride ? `${symbolOverride}:${name}` : name;
    setApplyingOptimizerName(applyKey);
    try {
      if (targetSym) {
        const mapped = mapSimRulesToLivePayload(rules, name, effectiveLiveRules.defaultAutoExecute);
        await api.autoExecution.saveSymbolProfile(
          targetSym,
          { symbol: targetSym, enabled: true, ...mapped },
          accountId !== 'ALL' ? accountId : undefined
        );
        await fetchAccountLiveProfile(accountId);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-symbol-profiles'] });
        if (accountId === 'ALL') await refreshUser();
        toast.success(
          `Applied "${name}" directly to ${targetSym} (${accountId !== 'ALL' ? selectedAccObj?.name || 'selected account' : 'Global'})!`
        );
      } else if (accountId !== 'ALL') {
        const mapped = mapSimRulesToLivePayload(rules, name, accountOverride?.defaultAutoExecute);
        await api.autoExecution.saveAccountProfile(accountId, { enabled: true, ...mapped });
        await fetchAccountLiveProfile(accountId);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-account-profile', accountId] });
        toast.success(`Applied "${name}" to selected account live Auto-Execution profile!`);
      } else {
        const mapped = mapSimRulesToLivePayload(rules, name);
        await api.settings.updateProfile({
          liveWatcherSettings: {
            ...mapped,
            beCushionTicks: Number(rules.beCushionTicks ?? 2),
          },
        });
        await refreshUser();
        toast.success(`Applied "${name}" to your Global Live Auto-Execution settings!`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to apply scenario settings.');
    } finally {
      setApplyingOptimizerName(null);
    }
  };

  const globalLiveSettings = { ...DEFAULT_LIVE_WATCHER_SETTINGS, ...(user?.liveWatcherSettings || {}) };
  const selectedAccObj = accounts.find((a: any) => a.id === accountId);
  const usingAccountOverride = Boolean(accountId !== 'ALL' && accountOverride?.enabled);
  const activeSymbolProfile = symbol !== 'ALL' ? symbolProfiles[symbol.toUpperCase()] : null;
  const usingSymbolOverride = Boolean(activeSymbolProfile?.enabled);
  const baseAccountOrGlobal: any = usingAccountOverride
    ? { ...globalLiveSettings, ...accountOverride }
    : globalLiveSettings;
  const effectiveLiveRules: any = usingSymbolOverride
    ? { ...baseAccountOrGlobal, ...activeSymbolProfile }
    : baseAccountOrGlobal;
  const isLiveArmed = Boolean(effectiveLiveRules.defaultAutoExecute);

  const handleToggleArmLive = async () => {
    if (togglingArm) return;
    setTogglingArm(true);
    const nextArmed = !isLiveArmed;
    try {
      if (accountId !== 'ALL') {
        const baseProfile = usingAccountOverride && accountOverride ? accountOverride : { enabled: true };
        await api.autoExecution.saveAccountProfile(accountId, {
          ...baseProfile,
          enabled: true,
          defaultAutoExecute: nextArmed,
        });
        await fetchAccountLiveProfile(accountId);
        await queryClient.invalidateQueries({ queryKey: ['auto-exec-account-profile', accountId] });
      } else {
        await api.settings.updateProfile({
          liveWatcherSettings: { defaultAutoExecute: nextArmed },
        });
        await refreshUser();
      }
      toast.success(
        nextArmed
          ? `⚡ Auto-Execution ARMED for ${accountId !== 'ALL' ? selectedAccObj?.name || 'selected account' : 'Global Live'}!`
          : `✋ Auto-Execution paused (Manual Confirmation Mode).`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Unable to toggle Auto-Execution arming.');
    } finally {
      setTogglingArm(false);
    }
  };

  const runnerPct = Math.max(0, Math.round((1 - t1Ratio - (t2Enabled ? t2Ratio : 0)) * 100));
  const activeStageIndex = job
    ? job.stage === 'COMPLETED'
      ? 4
      : STAGE_STEPS.findIndex((s) => s.key === job.stage)
    : -1;

  return (
    <Box sx={{ maxWidth: 1400, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2.5, pb: 4 }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <CandlestickChartRounded sx={{ fontSize: 28, color: 'secondary.main' }} />
            <Typography variant="h5" sx={{ fontWeight: 900, letterSpacing: '-0.02em' }}>
              Auto-Execution Rule Simulator Lab
            </Typography>
            <Tooltip
              title="Replays your actual closed trades bar-by-bar on stored 1m/5m OHLC candles using 30-digit Decimal.js precision. Checks moved protective stops BEFORE favorable excursion on each candle to eliminate lookahead bias."
              arrow
            >
              <Chip
                size="small"
                color="secondary"
                label="OHLC Bar-by-Bar · Zero Lookahead"
                sx={{ fontWeight: 800, fontSize: '0.7rem', cursor: 'pointer' }}
              />
            </Tooltip>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Test custom breakeven, partial profit ladders, dynamic trailing stops, giveback shields, and time-stops on your real historical trades before arming them live.
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {result && (
            <>
              {symbol !== 'ALL' && (
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  disabled={Boolean(applyingTarget)}
                  startIcon={<CheckCircleRounded />}
                  onClick={() => handleApplyRules('SYMBOL')}
                  sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2 }}
                >
                  {applyingTarget === 'SYMBOL' ? 'Saving...' : `Apply to ${symbol} Live`}
                </Button>
              )}
              {accountId !== 'ALL' && (
                <Button
                  size="small"
                  variant="outlined"
                  color="primary"
                  disabled={Boolean(applyingTarget)}
                  startIcon={<CheckCircleRounded />}
                  onClick={() => handleApplyRules('ACCOUNT')}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                >
                  {applyingTarget === 'ACCOUNT' ? 'Saving...' : 'Apply to Selected Account'}
                </Button>
              )}
              <Button
                size="small"
                variant="outlined"
                color="success"
                disabled={Boolean(applyingTarget)}
                startIcon={<CheckCircleRounded />}
                onClick={() => handleApplyRules('GLOBAL')}
                sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
              >
                {applyingTarget === 'GLOBAL' ? 'Saving...' : 'Apply to Global Live'}
              </Button>
            </>
          )}
          {activeTab === 'CUSTOM' && (
            <Button
              variant="contained"
              color="secondary"
              disabled={isRunning}
              startIcon={isRunning ? <CircularProgress size={16} color="inherit" /> : <ScienceRounded />}
              onClick={() => handleRunSimulation()}
              sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2, px: 2.5 }}
            >
              {isRunning ? `Analyzing (${job?.progressPercent ?? 0}%)...` : 'Run Exact Simulation'}
            </Button>
          )}
        </Box>
      </Box>

      {/* Currently Applied Live Rules Verification Banner */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: isLiveArmed ? 'success.main' : 'warning.main',
          bgcolor: alpha(isLiveArmed ? '#10b981' : '#f59e0b', isDark ? 0.08 : 0.04),
        }}
      >
        <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.25 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.4 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <BoltRounded sx={{ fontSize: 19, color: isLiveArmed ? 'success.main' : 'warning.main' }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  Currently Applied Live Rules:{' '}
                  {symbol !== 'ALL'
                    ? `${symbol} on ${accountId !== 'ALL' ? selectedAccObj?.name || 'Selected Account' : 'Global'} ${
                        usingSymbolOverride ? '(Symbol Override ✓)' : '(Inheriting Base Rules)'
                      }`
                    : accountId !== 'ALL'
                      ? `${selectedAccObj?.name || 'Selected Account'} ${usingAccountOverride ? '(Account Override ✓)' : '(Inheriting Global Rules)'}`
                      : 'Global Live Settings'}
                </Typography>
                <Chip
                  size="small"
                  color={isLiveArmed ? 'success' : 'warning'}
                  label={isLiveArmed ? '⚡ AUTO-EXECUTE ARMED' : '✋ MANUAL MODE (NOT ARMED)'}
                  sx={{ fontWeight: 900, height: 21, fontSize: '0.66rem' }}
                />
                {effectiveLiveRules.appliedScenarioName && (
                  <Chip
                    size="small"
                    color="secondary"
                    variant="outlined"
                    label={`Applied: ${effectiveLiveRules.appliedScenarioName}`}
                    sx={{ fontWeight: 800, height: 21, fontSize: '0.66rem' }}
                  />
                )}
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                {loadingLiveProfile ? 'Checking live settings...' : summarizeLiveProfile(effectiveLiveRules)}
                {effectiveLiveRules.appliedAt
                  ? ` · Saved ${new Date(effectiveLiveRules.appliedAt).toLocaleString()}`
                  : ''}
                {!isLiveArmed
                  ? ' · Click "Arm Auto-Execute" on the right so future trades execute automatically.'
                  : ' · Active in background Server-Side Watcher for future trades.'}
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Tooltip
                title={
                  isLiveArmed
                    ? 'Auto-Execution is currently ARMED. Click to pause back to Manual Confirmation Mode.'
                    : 'Click to ARM Auto-Execution so these applied rules execute automatically on future open trades.'
                }
                arrow
              >
                <Button
                  size="small"
                  variant={isLiveArmed ? 'outlined' : 'contained'}
                  color={isLiveArmed ? 'warning' : 'success'}
                  disabled={togglingArm}
                  startIcon={<BoltRounded />}
                  onClick={handleToggleArmLive}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                >
                  {togglingArm ? 'Updating...' : isLiveArmed ? 'Pause Auto-Execute' : 'Arm Auto-Execute'}
                </Button>
              </Tooltip>
              <Button
                size="small"
                variant="outlined"
                color="inherit"
                component={RouterLink}
                to={`/settings?tab=execution${accountId !== 'ALL' ? `&account=${accountId}` : ''}${symbol !== 'ALL' ? `&symbol=${encodeURIComponent(symbol)}` : ''}`}
                startIcon={<SettingsRounded />}
                sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}
              >
                Manage in Auto-Execution Center
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>

      {/* Lab Mode Tabs: Auto-Find Best Settings vs Custom Rule Builder */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <Box sx={{ px: 2, pt: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
          <Tabs
            value={activeTab}
            onChange={(_, v) => setActiveTab(v)}
            textColor="secondary"
            indicatorColor="secondary"
          >
            <Tab
              value="OPTIMIZER"
              icon={<AutoAwesomeRounded sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Auto-Find Best Settings (1:1 → 1:10 Edge Scan)"
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 44 }}
            />
            <Tab
              value="CUSTOM"
              icon={<TuneRounded sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Custom Rule Simulator & Math Proof"
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 44 }}
            />
            <Tab
              value="SHADOW_DECAY"
              icon={<VisibilityRounded sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="Shadow-Tests & Edge Decay"
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 44 }}
            />
            <Tab
              value="RISK_LAB"
              icon={<ShieldRounded sx={{ fontSize: 18 }} />}
              iconPosition="start"
              label="SL Optimizer & Portfolio Lab"
              sx={{ textTransform: 'none', fontWeight: 800, minHeight: 44 }}
            />
          </Tabs>
          <Tooltip title="Scope controls (Account, Dates, Slippage, Exact Candles) apply to BOTH the Auto-Edge Scanner and the Custom Rule Simulator." arrow>
            <Chip size="small" variant="outlined" label="Shared Scope & Realism Controls Below" sx={{ fontWeight: 700, fontSize: '0.68rem' }} />
          </Tooltip>
        </Box>

        {/* Shared Scope & Realism Bar */}
        <CardContent sx={{ p: 1.75, pt: 1.5, '&:last-child': { pb: 1.75 } }}>
          <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, sm: 2.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Account Scope</InputLabel>
                  <Select label="Account Scope" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    <MenuItem value="ALL">All Accounts (Per-Currency)</MenuItem>
                    {accounts.map((a: any) => (
                      <MenuItem key={a.id} value={a.id}>
                        {a.name} ({a.baseCurrency})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <FieldHelp tip="Choose a specific account (e.g. FYERS INR or Elefin USD) or test across all accounts with strict currency separation." />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 2.25 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Symbol</InputLabel>
                  <Select label="Symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
                    <MenuItem value="ALL">All Symbols ({availableSymbols.reduce((s, x) => s + x.count, 0)})</MenuItem>
                    {availableSymbols.map((s) => (
                      <MenuItem key={s.symbol} value={s.symbol}>
                        {s.symbol} ({s.count} trades)
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <FieldHelp tip="Run the Auto-Edge Scan or Custom Rule Simulator strictly for ONE symbol (e.g. CRUDEOILMINI vs NIFTY vs XAUUSD), or keep All Symbols to see the automatic Best Scenario By Symbol matrix." />
              </Box>
            </Grid>
            <Grid size={{ xs: 6, sm: 1.75 }}>
              <TextField
                label="From Date"
                size="small"
                fullWidth
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.75 }}>
              <TextField
                label="To Date"
                size="small"
                fullWidth
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 1.75 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <TextField
                  label="Slippage / Fill (R)"
                  size="small"
                  fullWidth
                  type="number"
                  value={slippageR}
                  onChange={(e) => setSlippageR(Number(e.target.value))}
                  slotProps={{ htmlInput: { step: '0.01', min: '0', max: '0.2' } }}
                />
                <FieldHelp tip="Realistic spread, slippage & brokerage friction deducted on every simulated partial fill or stop-out (e.g. 0.02R = 2% of 1R per fill)." />
              </Box>
            </Grid>
            <Grid size={{ xs: 6, sm: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Switch size="small" checked={onlyCandles} onChange={(e) => setOnlyCandles(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 700 }}>Exact Candles</Typography>
                <FieldHelp tip="When ON, skips trades without stored OHLC candle snapshots so 100% of evaluated trades are exact bar-by-bar candle replays." />
              </Box>
            </Grid>
          </Grid>

          {/* 1-Click Quick Timeframe Presets + Direction & Session Filters */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mt: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', mr: 0.25 }}>
                Quick Period:
              </Typography>
              {(
                [
                  { key: '7D', label: 'Last 7D' },
                  { key: 'THIS_WEEK', label: 'This Week' },
                  { key: '14D', label: 'Last 14D' },
                  { key: '30D', label: 'Last 30D' },
                  { key: 'THIS_MONTH', label: 'This Month' },
                  { key: '90D', label: 'Last 90D' },
                  { key: 'ALL', label: 'All Time' },
                ] as const
              ).map((p) => (
                <Chip
                  key={p.key}
                  size="small"
                  clickable
                  variant={p.key === 'ALL' && !startDate && !endDate ? 'filled' : 'outlined'}
                  color={p.key === 'ALL' && !startDate && !endDate ? 'secondary' : 'default'}
                  label={p.label}
                  onClick={() => applyDatePreset(p.key)}
                  sx={{ height: 22, fontSize: '0.68rem', fontWeight: 800 }}
                />
              ))}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <FormControl size="small" sx={{ minWidth: 118 }}>
                <InputLabel>Direction</InputLabel>
                <Select
                  label="Direction"
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
                  sx={{ fontSize: '0.78rem' }}
                >
                  <MenuItem value="ALL">All Directions</MenuItem>
                  <MenuItem value="LONG">LONG Only</MenuItem>
                  <MenuItem value="SHORT">SHORT Only</MenuItem>
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 155 }}>
                <InputLabel>Session</InputLabel>
                <Select
                  label="Session"
                  value={session}
                  onChange={(e) => setSession(e.target.value)}
                  sx={{ fontSize: '0.78rem' }}
                >
                  <MenuItem value="ALL">All Sessions</MenuItem>
                  <MenuItem value="NSE_REGULAR">NSE / MCX Day</MenuItem>
                  <MenuItem value="MCX_EVENING">MCX Evening</MenuItem>
                  <MenuItem value="ASIA">Asia Session</MenuItem>
                  <MenuItem value="LONDON">London Session</MenuItem>
                  <MenuItem value="NEW_YORK">New York Session</MenuItem>
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 155 }}>
                <InputLabel>Market Phase</InputLabel>
                <Select
                  label="Market Phase"
                  value={marketRegime}
                  onChange={(e) => setMarketRegime(e.target.value as 'ALL' | MarketRegimeType)}
                  sx={{ fontSize: '0.78rem' }}
                >
                  <MenuItem value="ALL">All Phases</MenuItem>
                  <MenuItem value="BULLISH_TREND">Bullish Trend</MenuItem>
                  <MenuItem value="BEARISH_TREND">Bearish Trend</MenuItem>
                  <MenuItem value="CONSOLIDATION">Consolidation / Chop</MenuItem>
                  <MenuItem value="VOLATILE_BREAKOUT">Volatile Breakout</MenuItem>
                </Select>
              </FormControl>
            </Box>
          </Box>

          {/* Shared OHLC Vault Coverage Health Strip */}
          {ohlcCoverage && ohlcCoverage.totalTrades > 0 && (
            <Box
              sx={{
                mt: 1.25,
                pt: 1.25,
                borderTop: '1px dashed',
                borderColor: 'divider',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  color={ohlcCoverage.coveragePercent >= 95 ? 'success' : ohlcCoverage.coveragePercent >= 70 ? 'warning' : 'error'}
                  label={`OHLC Vault: ${ohlcCoverage.coveredCount}/${ohlcCoverage.totalTrades} Exact (${ohlcCoverage.coveragePercent}%)`}
                  sx={{ fontWeight: 800, fontSize: '0.7rem' }}
                />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                  {ohlcCoverage.exact1mCount} × 1m
                  {ohlcCoverage.exact5mCount > 0 ? ` · ${ohlcCoverage.exact5mCount} × 5m` : ''}
                  {ohlcCoverage.vaultDaysCount > 0 ? ` · ${ohlcCoverage.vaultDaysCount} compressed vault day(s)` : ''}
                  {ohlcCoverage.missingCount > 0 ? ` · ${ohlcCoverage.missingCount} trade(s) missing OHLC` : ' · 100% ready for instant replay'}
                </Typography>
              </Box>
              {(ohlcCoverage.missingCount > 0 || ohlcCoverage.vaultDaysCount === 0) && (
                <Button
                  size="small"
                  variant="outlined"
                  color={ohlcCoverage.missingCount > 0 ? 'warning' : 'secondary'}
                  disabled={backfillingOhlc}
                  startIcon={backfillingOhlc ? <CircularProgress size={13} color="inherit" /> : <CandlestickChartRounded sx={{ fontSize: 15 }} />}
                  onClick={handleBackfillOhlc}
                  sx={{ textTransform: 'none', fontWeight: 800, fontSize: '0.72rem', borderRadius: 1.5, py: 0.25 }}
                >
                  {backfillingOhlc
                    ? 'Syncing OHLC Vault...'
                    : ohlcCoverage.missingCount > 0
                      ? `Backfill Missing OHLC (${Math.min(15, ohlcCoverage.missingCount)})`
                      : 'Optimize Shared OHLC Vault'}
                </Button>
              )}
            </Box>
          )}
        </CardContent>
      </Card>

      {activeTab === 'OPTIMIZER' && (
        <AutoOptimizerPanel
          accountId={accountId}
          symbol={symbol}
          direction={direction}
          session={session}
          marketRegime={marketRegime}
          startDate={startDate}
          endDate={endDate}
          slippageR={slippageR}
          onlyCandles={onlyCandles}
          onSelectSymbolFilter={(sym) => {
            setSymbol(sym);
            toast.info(`Filtered Rule Simulator scope to ${sym} — click Run Auto-Edge Scan to deep-scan ${sym} only!`);
          }}
          onSelectDirectionFilter={(dir) => {
            setDirection(dir);
            toast.info(`Filtered Rule Simulator scope to ${dir} trades — click Run Auto-Edge Scan to deep-scan ${dir} only!`);
          }}
          onSelectSessionFilter={(sess) => {
            setSession(sess);
            toast.info(`Filtered Rule Simulator scope to ${sess} session — click Run Auto-Edge Scan!`);
          }}
          onSelectRegimeFilter={(reg) => {
            setMarketRegime(reg);
            toast.info(`Filtered Rule Simulator scope to ${reg.replace('_', ' ')} phase — click Run Auto-Edge Scan!`);
          }}
          onInspectScenario={handleInspectOptimizedScenario}
          onApplyScenario={handleApplyOptimizedScenario}
          onStartShadowTest={handleStartShadowTest}
          isScenarioShadowing={isScenarioShadowing}
          applyingName={applyingOptimizerName}
        />
      )}

      {activeTab === 'SHADOW_DECAY' && (
        <ShadowTestAndDecayPanel
          onPromoted={() => {
            void fetchAccountLiveProfile(accountId);
            void refreshUser();
          }}
        />
      )}

      {activeTab === 'RISK_LAB' && (
        <QuantRiskLabPanel
          accountId={accountId}
          symbol={symbol}
          direction={direction}
          session={session}
          startDate={startDate}
          endDate={endDate}
          onlyCandles={onlyCandles}
        />
      )}

      {activeTab === 'CUSTOM' && (
        <>

      {/* 1-Click Presets Strip */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mr: 1 }}>
              <AutoAwesomeRounded sx={{ fontSize: 16, color: 'secondary.main' }} />
              <Typography variant="caption" sx={{ fontWeight: 800, textTransform: 'uppercase' }}>
                Quick Rule Presets:
              </Typography>
              <FieldHelp tip="Load a proven execution profile in one click, then tweak any rule below and run the exact candle replay to compare results." />
            </Box>
            <Tooltip title="Loads the exact Auto-Execution settings currently saved in your Settings -> Execution & Scaling tab." arrow>
              <Chip label="My Live Settings" clickable color="primary" variant="outlined" size="small" onClick={() => applyPreset('LIVE')} sx={{ fontWeight: 700 }} />
            </Tooltip>
            <Tooltip title="50% booked at +1R (SL->BE), 25% at +2R, 25% runner trailed by 0.5R steps with 35% giveback shield." arrow>
              <Chip label="Balanced 50/25/25 Ladder" clickable size="small" onClick={() => applyPreset('BALANCED')} sx={{ fontWeight: 700 }} />
            </Tooltip>
            <Tooltip title="Early BE at +0.8R, 60% off at +1R, tight 25% giveback shield + 40m stagnation exit. Ideal for stopping round-trip givebacks." arrow>
              <Chip label="Capital Protector (Anti-Giveback)" clickable size="small" onClick={() => applyPreset('PROTECTOR')} sx={{ fontWeight: 700 }} />
            </Tooltip>
            <Tooltip title="Light 30% T1 at +1.5R, 70% uncapped runner trailed by 0.75R steps. Designed for big trend sessions." arrow>
              <Chip label="Trend Runner Trail" clickable size="small" onClick={() => applyPreset('RUNNER')} sx={{ fontWeight: 700 }} />
            </Tooltip>
            <Tooltip title="Tuned for Prop Firm evaluations (The5ers/FTMO): smooth equity curve, 0.9R BE, 50% at 1R, 30% at 1.8R, 30% giveback cap." arrow>
              <Chip label="Prop Challenge Shield" clickable size="small" onClick={() => applyPreset('PROP')} sx={{ fontWeight: 700 }} />
            </Tooltip>
          </Box>
        </CardContent>
      </Card>

      {/* Custom Rule Builder Card (Every field has detailed tooltip!) */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <TuneRounded color="primary" sx={{ fontSize: 19 }} />
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Custom Execution Rules &amp; High-RR Runner Targets
              </Typography>
            </Box>
            <Chip
              size="small"
              variant="outlined"
              label={`Tranche Split: T1 ${Math.round(t1Ratio * 100)}% · T2 ${t2Enabled ? Math.round(t2Ratio * 100) : 0}% · Runner ${runnerPct}%${finalTargetEnabled ? ` (Cap 1:${finalTargetR})` : ''}`}
              sx={{ fontWeight: 800, fontSize: '0.7rem' }}
            />
          </Box>

          <Divider />

          {/* 3 Rule Sections */}
          <Grid container spacing={2}>
            {/* Section A: Breakeven & Partial Profit Ladder */}
            <Grid size={{ xs: 12, md: 4 }}>
              <Box sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', height: '100%', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>A. Auto-BE &amp; Target Ladder</Typography>
                    <FieldHelp tip="Controls standalone Breakeven movement and partial profit-taking at T1 and T2 milestones." />
                  </Box>
                  <Switch size="small" checked={autoBe} onChange={(e) => setAutoBe(e.target.checked)} />
                </Box>
                <Grid container spacing={1}>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="Auto-BE (R)" size="small" fullWidth type="number" value={beR} onChange={(e) => setBeR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1', min: '0.2' } }} disabled={!autoBe} />
                      <FieldHelp tip="Once candle high/low reaches this R multiple, moves SL to Entry + BE cushion starting on the next bar." />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="BE Cushion Ticks" size="small" fullWidth type="number" value={beCushionTicks} onChange={(e) => setBeCushionTicks(Number(e.target.value))} slotProps={{ htmlInput: { min: 0, max: 20 } }} />
                      <FieldHelp tip="Extra favorable ticks added above/below Entry when locking Breakeven to cover commissions and fees." />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="T1 Target (R)" size="small" fullWidth type="number" value={t1R} onChange={(e) => setT1R(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1', min: '0.2' } }} />
                      <FieldHelp tip="First partial profit target R-multiple (e.g. 1.0R = 1:1 risk-reward)." />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="T1 Exit Ratio" size="small" fullWidth type="number" value={t1Ratio} onChange={(e) => setT1Ratio(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.05', min: '0', max: '1' } }} />
                      <FieldHelp tip="Fraction of position closed at T1 (0.5 = 50%, 0 = disabled). Remaining size continues as runner." />
                    </Box>
                  </Grid>
                </Grid>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>Move SL → BE when T1 fills</Typography>
                    <FieldHelp tip="Automatically shifts Stop Loss to Entry + cushion as soon as T1 partial profit is booked." />
                  </Box>
                  <Switch size="small" checked={t1MoveBe} onChange={(e) => setT1MoveBe(e.target.checked)} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>Enable Target 2 (T2) Partial</Typography>
                  <Switch size="small" checked={t2Enabled} onChange={(e) => setT2Enabled(e.target.checked)} />
                </Box>
                {t2Enabled && (
                  <Grid container spacing={1}>
                    <Grid size={{ xs: 6 }}>
                      <TextField label="T2 Target (R)" size="small" fullWidth type="number" value={t2R} onChange={(e) => setT2R(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.1' } }} />
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                      <TextField label="T2 Exit Ratio" size="small" fullWidth type="number" value={t2Ratio} onChange={(e) => setT2Ratio(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.05', min: '0', max: '1' } }} />
                    </Grid>
                  </Grid>
                )}
                <Divider />
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>Final Runner Target (1:5 / 1:10)</Typography>
                    <FieldHelp tip="Closes 100% of remaining runner once price reaches this exact Risk-Reward multiple (e.g. 3R, 5R, 7R, 10R)." />
                  </Box>
                  <Switch size="small" checked={finalTargetEnabled} onChange={(e) => setFinalTargetEnabled(e.target.checked)} />
                </Box>
                {finalTargetEnabled && (
                  <Grid container spacing={1} sx={{ alignItems: 'center' }}>
                    <Grid size={{ xs: 6 }}>
                      <TextField label="Final Target (R)" size="small" fullWidth type="number" value={finalTargetR} onChange={(e) => setFinalTargetR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.5', min: '1', max: '20' } }} />
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                        <Switch size="small" checked={allowPostExitCandles} onChange={(e) => setAllowPostExitCandles(e.target.checked)} />
                        <Typography variant="caption" sx={{ fontSize: '0.68rem', fontWeight: 700 }}>Post-Exit Bars</Typography>
                        <FieldHelp tip="Continues replaying stored post-exit OHLC candles (checking original -1R SL first) to test holding for 1:5 or 1:10." />
                      </Box>
                    </Grid>
                  </Grid>
                )}
              </Box>
            </Grid>

            {/* Section B: Dynamic Trailing Stop */}
            <Grid size={{ xs: 12, md: 4 }}>
              <Box sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', height: '100%', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>B. Continuous Dynamic Trail</Typography>
                    <FieldHelp tip="Continuously ratchets your runner's stop-loss forward as price prints new highs/lows. Stop-loss ONLY tightens, never widens." />
                  </Box>
                  <Switch size="small" checked={trailEnabled} onChange={(e) => setTrailEnabled(e.target.checked)} />
                </Box>
                <FormControl size="small" fullWidth disabled={!trailEnabled}>
                  <InputLabel>Trailing Method</InputLabel>
                  <Select label="Trailing Method" value={trailType} onChange={(e) => setTrailType(e.target.value as any)}>
                    <MenuItem value="STEP_R">Step-R Ratchet (Lock R Increments)</MenuItem>
                    <MenuItem value="HIGH_WATER_POINTS">Fixed Points Behind Peak Price</MenuItem>
                  </Select>
                </FormControl>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <TextField label="Activation Trigger (R)" size="small" fullWidth type="number" value={trailTriggerR} onChange={(e) => setTrailTriggerR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} disabled={!trailEnabled} />
                  <FieldHelp tip="Minimum unrealized R the trade must reach before continuous trailing starts ratcheting the stop." />
                </Box>
                {trailType === 'STEP_R' ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <TextField label="Ratchet Step Size (R)" size="small" fullWidth type="number" value={trailStepR} onChange={(e) => setTrailStepR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25', min: '0.25' } }} disabled={!trailEnabled} />
                    <FieldHelp tip="Formula: Locked R = floor(Peak R / Step) × Step − Step. Example: at +2.1R with 0.5R step, locks +1.5R." />
                  </Box>
                ) : (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <TextField label="Trail Distance (Points)" size="small" fullWidth type="number" value={trailPoints} onChange={(e) => setTrailPoints(Number(e.target.value))} disabled={!trailEnabled} />
                    <FieldHelp tip="Maintains a fixed point buffer behind peak favorable candle high/low." />
                  </Box>
                )}
              </Box>
            </Grid>

            {/* Section C: Giveback Shield & Stagnation Time-Stop */}
            <Grid size={{ xs: 12, md: 4 }}>
              <Box sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', height: '100%', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>C. Giveback &amp; Stagnation</Typography>
                    <FieldHelp tip="Protects unrealized winners from round-tripping into losses and exits dead flat trades early." />
                  </Box>
                  <Switch size="small" checked={givebackEnabled} onChange={(e) => setGivebackEnabled(e.target.checked)} />
                </Box>
                <Grid container spacing={1}>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="Min Peak (R)" size="small" fullWidth type="number" value={givebackMinPeakR} onChange={(e) => setGivebackMinPeakR(Number(e.target.value))} slotProps={{ htmlInput: { step: '0.25' } }} disabled={!givebackEnabled} />
                      <FieldHelp tip="Giveback radar arms only after the trade reaches at least this peak R." />
                    </Box>
                  </Grid>
                  <Grid size={{ xs: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <TextField label="Max Giveback %" size="small" fullWidth type="number" value={givebackMaxPct} onChange={(e) => setGivebackMaxPct(Number(e.target.value))} slotProps={{ htmlInput: { min: 10, max: 90 } }} disabled={!givebackEnabled} />
                      <FieldHelp tip="Exits remaining runner if price gives back this % of peak unrealized R (e.g. 35% off +2.0R peak exits at +1.30R)." />
                    </Box>
                  </Grid>
                </Grid>

                <Divider />

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>Stagnation Time-Stop Auto-Exit</Typography>
                    <FieldHelp tip="Exits a trade at candle close if it stays trapped within ±Max Move R for longer than Max Flat Minutes." />
                  </Box>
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
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Live Analysis Progress & Status Telemetry Banner */}
      {job && (
        <Card
          variant="outlined"
          sx={{
            borderRadius: 2.5,
            borderColor: job.status === 'FAILED' ? 'error.main' : job.status === 'COMPLETED' ? 'success.main' : 'secondary.main',
            bgcolor: alpha(
              job.status === 'FAILED' ? '#ef4444' : job.status === 'COMPLETED' ? '#10b981' : '#8b5cf6',
              isDark ? 0.08 : 0.05
            ),
          }}
        >
          <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                {job.status === 'RUNNING' && <CircularProgress size={16} color="secondary" />}
                {job.status === 'COMPLETED' && <CheckCircleRounded sx={{ fontSize: 18, color: 'success.main' }} />}
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  {job.status === 'RUNNING'
                    ? 'Live Candle-Replay Analysis in Progress'
                    : job.status === 'COMPLETED'
                      ? 'Analysis Completed'
                      : 'Analysis Failed'}
                </Typography>
                <Chip
                  size="small"
                  color={job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'error' : 'secondary'}
                  label={`${job.progressPercent}%`}
                  sx={{ fontWeight: 900, height: 22 }}
                />
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                  {(job.elapsedMs / 1000).toFixed(2)}s
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                {STAGE_STEPS.map((st, idx) => {
                  const done = activeStageIndex > idx || job.status === 'COMPLETED';
                  const active = activeStageIndex === idx && job.status === 'RUNNING';
                  return (
                    <Chip
                      key={st.key}
                      size="small"
                      label={st.label}
                      color={done ? 'success' : active ? 'secondary' : 'default'}
                      variant={done || active ? 'filled' : 'outlined'}
                      sx={{ height: 20, fontSize: '0.66rem', fontWeight: 700 }}
                    />
                  );
                })}
              </Box>
            </Box>

            <LinearProgress
              variant="determinate"
              value={job.progressPercent}
              color={job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'error' : 'secondary'}
              sx={{ height: 8, borderRadius: 4, mb: 1 }}
            />

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                Status: {job.currentStatusText}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                Trades: {job.processedTrades}/{job.totalTrades} · Exact Candles: {job.candleReplayedSoFar} · OHLC Bars Scanned: {job.candlesScanned.toLocaleString()}
              </Typography>
            </Box>
          </CardContent>
        </Card>
      )}

      {/* Results View or First-Run Explainer */}
      {result ? (
        <SimulatorResultsView result={result} />
      ) : (
        <Alert severity="info" sx={{ borderRadius: 2.5 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
            Ready to replay your trade history with 30-digit Decimal.js accuracy
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Pick a Quick Preset (or load your live settings), hover any ⓘ icon for exact formulas, and click <strong>Run Exact Simulation</strong> to see live progress, Before vs. After equity curves, per-currency P&amp;L deltas, and expandable tranche-by-tranche math proofs for every trade.
          </Typography>
        </Alert>
      )}
        </>
      )}
    </Box>
  );
}
