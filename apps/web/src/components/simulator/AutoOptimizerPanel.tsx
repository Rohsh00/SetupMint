import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  Grid,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Switch,
  Tooltip,
  Typography,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import type {
  IAutoExecutionOptimizerCandidate,
  IAutoExecutionOptimizerJobStatus,
  IAutoExecutionOptimizerResult,
  IAutoExecutionSimulationInput,
  MarketRegimeType,
  OptimizationObjective,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';
import { OptimizerResultsSection } from './OptimizerResultsSection.js';
import { OptimizerAiAdvisorCard } from './OptimizerAiAdvisorCard.js';
import { ScenarioDrilldownDialog } from './ScenarioDrilldownDialog.js';
import { ScenarioComparatorDialog } from './ScenarioComparatorDialog.js';

interface Props {
  accountId: string;
  symbol: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  marketRegime?: 'ALL' | MarketRegimeType;
  startDate: string;
  endDate: string;
  slippageR: number;
  onlyCandles: boolean;
  onSelectSymbolFilter?: (symbol: string) => void;
  onSelectDirectionFilter?: (direction: 'ALL' | 'LONG' | 'SHORT') => void;
  onSelectSessionFilter?: (session: string) => void;
  onSelectRegimeFilter?: (regime: 'ALL' | MarketRegimeType) => void;
  onInspectScenario: (rules: IAutoExecutionSimulationInput, name: string) => void;
  onApplyScenario: (rules: IAutoExecutionSimulationInput, name: string, symbolOverride?: string) => void;
  onStartShadowTest?: (cand: IAutoExecutionOptimizerCandidate) => void;
  isScenarioShadowing?: (cand: IAutoExecutionOptimizerCandidate) => boolean;
  applyingName?: string | null;
}

function Hint({ tip }: { tip: string }) {
  return (
    <Tooltip title={tip} arrow placement="top">
      <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer', flexShrink: 0 }} />
    </Tooltip>
  );
}

const OPT_STAGES = [
  { key: 'LOADING_TRADES', label: '1. Trades' },
  { key: 'LOADING_CANDLES', label: '2. OHLC Candles' },
  { key: 'SCANNING_SCENARIOS', label: '3. 1:1→1:10 Multi-Scan' },
  { key: 'WALK_FORWARD_CHECK', label: '4. 70/30 Edge Check' },
];

export function AutoOptimizerPanel({
  accountId,
  symbol,
  direction = 'ALL',
  session = 'ALL',
  marketRegime = 'ALL',
  startDate,
  endDate,
  slippageR,
  onlyCandles,
  onSelectSymbolFilter,
  onSelectDirectionFilter,
  onSelectSessionFilter,
  onSelectRegimeFilter,
  onInspectScenario,
  onApplyScenario,
  onStartShadowTest,
  isScenarioShadowing,
  applyingName,
}: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [objective, setObjective] = useState<OptimizationObjective>('CONSISTENT_PROFIT');
  const [includeHighRr, setIncludeHighRr] = useState(true);
  const [allowPostExit, setAllowPostExit] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [job, setJob] = useState<IAutoExecutionOptimizerJobStatus | null>(null);
  const [result, setResult] = useState<IAutoExecutionOptimizerResult | null>(null);
  const [drilldownState, setDrilldownState] = useState<{
    open: boolean;
    name: string;
    symbolOverride?: string;
    candidate: IAutoExecutionOptimizerCandidate | null;
    rules: IAutoExecutionSimulationInput | null;
  }>({ open: false, name: '', candidate: null, rules: null });
  const [pinnedScenarios, setPinnedScenarios] = useState<IAutoExecutionOptimizerCandidate[]>([]);
  const [comparatorOpen, setComparatorOpen] = useState(false);
  const pollRef = useRef<number | null>(null);

  const handleTogglePin = (cand: IAutoExecutionOptimizerCandidate) => {
    setPinnedScenarios((prev) => {
      if (prev.some((p) => p.id === cand.id)) {
        return prev.filter((p) => p.id !== cand.id);
      }
      if (prev.length >= 3) return prev;
      return [...prev, cand];
    });
  };

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  const handleRunOptimizer = async () => {
    if (isScanning) return;
    if (pollRef.current) window.clearInterval(pollRef.current);

    setIsScanning(true);
    setJob({
      jobId: 'init',
      status: 'RUNNING',
      stage: 'LOADING_TRADES',
      progressPercent: 4,
      currentStatusText: 'Initializing exhaustive multi-scenario Auto-Optimizer...',
      scenariosCompleted: 0,
      totalScenarios: 0,
      totalTrades: 0,
      candlesScanned: 0,
      elapsedMs: 0,
    });

    try {
      const started = await api.autoExecution.startOptimization({
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol && symbol !== 'ALL' ? symbol : undefined,
        direction: direction && direction !== 'ALL' ? direction : undefined,
        session: session && session !== 'ALL' ? session : undefined,
        marketRegime: marketRegime && marketRegime !== 'ALL' ? marketRegime : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        objective,
        slippageRPerFill: slippageR,
        onlyCandleReplayed: onlyCandles,
        includeHighRrScenarios: includeHighRr,
        allowPostExitCandles: allowPostExit,
      });
      setJob(started);

      let inFlight = false;
      let settled = false;
      pollRef.current = window.setInterval(async () => {
        if (inFlight || settled) return;
        inFlight = true;
        try {
          const status = await api.autoExecution.getOptimizationJob(started.jobId);
          if (settled) return;
          setJob(status);
          if (status.status === 'COMPLETED') {
            settled = true;
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setIsScanning(false);
            if (status.result) {
              setResult(status.result);
              toast.success(
                `Auto-Scan complete! Best: ${status.result.maxProfitScenario.name} (${status.result.maxProfitScenario.simulatedTotalR >= 0 ? '+' : ''}${status.result.maxProfitScenario.simulatedTotalR.toFixed(2)}R).`,
                { id: `opt-done-${started.jobId}` }
              );
            }
          } else if (status.status === 'FAILED') {
            settled = true;
            if (pollRef.current) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setIsScanning(false);
            toast.error(status.error || 'Auto-optimization failed.', { id: `opt-err-${started.jobId}` });
          }
        } catch (err: any) {
          if (settled) return;
          settled = true;
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          setIsScanning(false);
          toast.error(err?.message || 'Lost connection to Auto-Optimizer job.', { id: `opt-err-${started.jobId}` });
        } finally {
          inFlight = false;
        }
      }, 450);
    } catch (err: any) {
      setIsScanning(false);
      setJob(null);
      toast.error(err?.message || 'Unable to launch Auto-Optimizer.');
    }
  };

  const activeStageIndex = job
    ? job.stage === 'COMPLETED'
      ? 4
      : OPT_STAGES.findIndex((s) => s.key === job.stage)
    : -1;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
      {/* Auto-Optimizer Control Card */}
      <Card
        variant="outlined"
        sx={{
          borderRadius: 2.5,
          borderColor: alpha('#8b5cf6', 0.45),
          bgcolor: alpha('#8b5cf6', isDark ? 0.06 : 0.03),
        }}
      >
        <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                <AutoAwesomeRounded sx={{ color: 'secondary.main', fontSize: 22 }} />
                <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
                  Auto-Find Best Settings (Exhaustive 1:1 → 1:5 → 1:10 Edge Scanner)
                </Typography>
                <Hint tip="Automatically replays 150+ unique auto-execution scenarios across ALL 8 strategy families (Pure BE, Fixed Full-Exit 1:1–1:10, High-RR Runners, Partial Ladders, Dynamic Trail, Giveback Shield, Stagnation Stop, and Hybrid Suites) on your real historical trades & OHLC candles." />
              </Box>
              <Typography variant="caption" color="text.secondary">
                No manual guesswork — scan every scenario family including 1:3, 1:5, 1:7, and 1:10 runners to find the exact rules where you make maximum profit and strongest 70/30 verified edge.
              </Typography>
            </Box>
            <Button
              variant="contained"
              color="secondary"
              disabled={isScanning}
              startIcon={isScanning ? <CircularProgress size={16} color="inherit" /> : <RocketLaunchRounded />}
              onClick={handleRunOptimizer}
              sx={{ textTransform: 'none', fontWeight: 900, borderRadius: 2, px: 2.5 }}
            >
              {isScanning ? `Scanning (${job?.progressPercent ?? 0}%)...` : 'Run Auto-Edge Scan'}
            </Button>
          </Box>

          <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Optimization Goal</InputLabel>
                  <Select
                    label="Optimization Goal"
                    value={objective}
                    onChange={(e) => setObjective(e.target.value as OptimizationObjective)}
                  >
                    <MenuItem value="CONSISTENT_PROFIT">Best Consistent Overall Profit (Recommended)</MenuItem>
                    <MenuItem value="RECENT_CONSISTENT">🔥 Recency-Weighted Consistent Edge (Best Right Now)</MenuItem>
                    <MenuItem value="BEST_EDGE">Best Risk-Adjusted Edge</MenuItem>
                    <MenuItem value="MAX_PROFIT">Maximum Raw Profit (Allows 1-Trade Spikes)</MenuItem>
                    <MenuItem value="PROP_SAFE">Prop-Safe / Minimum Drawdown Survival</MenuItem>
                  </Select>
                </FormControl>
                <Hint tip="Best Consistent Overall Profit finds the rule with the highest real money profit that works steadily across MANY trades, days, and weeks — automatically downgrading 1-trade lucky spikes. Maximum Raw Profit ranks strictly by highest raw total even if 1 trade carried it." />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Switch size="small" checked={includeHighRr} onChange={(e) => setIncludeHighRr(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 800 }}>
                  Include High-RR Scans (1:4, 1:5, 1:7, 1:10)
                </Typography>
                <Hint tip="Includes full-exit targets, 1-stage/2-stage partial runners, and loose trailing suites specifically targeting 1:4, 1:5, 1:7, and 1:10 Risk-Reward." />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Switch size="small" checked={allowPostExit} onChange={(e) => setAllowPostExit(e.target.checked)} />
                <Typography variant="caption" sx={{ fontWeight: 800 }}>
                  Hypothetical Post-Exit Hold (Experimental)
                </Typography>
                <Hint tip="OFF (Recommended): Replays strictly inside each trade's actual holding window — respects your real exit if a rule didn't trigger before you closed. ON: True Hands-Off Replay — continues past your manual exit for ALL rule families (Auto-BE, Partials, Step/Swing/ATR Trail, Giveback Shield, Stagnation Stop, and Fixed Targets) until Target, moved SL, or original -1R SL hits (can turn early winners into losses if price reversed after you exited)." />
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Live Scan Progress & Telemetry Banner */}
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
                    ? 'Multi-Scenario Edge Scan Running'
                    : job.status === 'COMPLETED'
                      ? 'Auto-Edge Scan Completed'
                      : 'Auto-Edge Scan Failed'}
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
                {OPT_STAGES.map((st, idx) => {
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
                {job.currentStatusText}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                Scenarios: {job.scenariosCompleted}/{job.totalScenarios} · Trades: {job.totalTrades} · OHLC Bars: {job.candlesScanned.toLocaleString()}
                {job.bestSoFarName && typeof job.bestSoFarTotalR === 'number'
                  ? ` · Best So Far: ${job.bestSoFarTotalR >= 0 ? '+' : ''}${job.bestSoFarTotalR.toFixed(2)}R`
                  : ''}
              </Typography>
            </Box>
          </CardContent>
        </Card>
      )}

      {/* Full Optimizer Output + AI Quant Strategist + Interactive Drill-Down */}
      {result ? (
        <>
          <OptimizerAiAdvisorCard
            optimizerResult={result}
            onDrillDown={(rules, name) =>
              setDrilldownState({
                open: true,
                name,
                candidate:
                  result.allScenarios.find((s) => s.name === name) || result.maxProfitScenario,
                rules,
              })
            }
            onApply={onApplyScenario}
            applyingName={applyingName}
          />
          <OptimizerResultsSection
            result={result}
            onDrillDownScenario={(cand, symbolOverride) =>
              setDrilldownState({
                open: true,
                name: cand.name,
                symbolOverride,
                candidate: cand,
                rules: cand.rules,
              })
            }
            onSelectSymbolFilter={onSelectSymbolFilter}
            onSelectDirectionFilter={onSelectDirectionFilter}
            onSelectSessionFilter={onSelectSessionFilter}
            onSelectRegimeFilter={onSelectRegimeFilter}
            onInspectScenario={onInspectScenario}
            onApplyScenario={onApplyScenario}
            onStartShadowTest={onStartShadowTest}
            isScenarioShadowing={isScenarioShadowing}
            pinnedIds={pinnedScenarios.map((p) => p.id)}
            onTogglePin={handleTogglePin}
            onOpenComparator={() => setComparatorOpen(true)}
            applyingName={applyingName}
          />
        </>
      ) : (
        <Alert severity="info" sx={{ borderRadius: 2.5 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
            Discover exactly which Auto-Execution rules &amp; RR targets (1:1 → 1:5 → 1:15) maximize your profit
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Click <strong>Run Auto-Edge Scan</strong> above to automatically test 195+ complete scenarios across all 8 families, compare every Risk-Reward tier from 1:1 up to 1:15, unlock AI Quant Execution Strategist insights, verify 70/30 out-of-sample robustness, and drill down into exact Symbol/Direction/Day &amp; Trade-by-Trade proofs.
          </Typography>
        </Alert>
      )}

      <ScenarioDrilldownDialog
        open={drilldownState.open}
        onClose={() => setDrilldownState((prev) => ({ ...prev, open: false }))}
        scenarioName={drilldownState.name}
        candidate={drilldownState.candidate}
        rules={drilldownState.rules}
        accountId={accountId}
        symbol={drilldownState.symbolOverride || symbol}
        direction={direction}
        session={session}
        startDate={startDate}
        endDate={endDate}
        onOpenInBuilder={onInspectScenario}
        onApplyLive={(rules, name) => onApplyScenario(rules, name, drilldownState.symbolOverride)}
        applyingName={applyingName}
      />

      <ScenarioComparatorDialog
        open={comparatorOpen}
        onClose={() => setComparatorOpen(false)}
        pinnedScenarios={pinnedScenarios}
        accountId={accountId}
        symbol={symbol}
        direction={direction}
        session={session}
        startDate={startDate}
        endDate={endDate}
        onRemovePinned={(id) => setPinnedScenarios((prev) => prev.filter((p) => p.id !== id))}
        onApplyLive={(rules, name) => onApplyScenario(rules, name)}
        onStartShadowTest={onStartShadowTest}
        isScenarioShadowing={isScenarioShadowing}
        applyingName={applyingName}
      />
    </Box>
  );
}
