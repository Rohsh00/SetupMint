import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  Typography,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import TuneRounded from '@mui/icons-material/TuneRounded';
import type {
  IAutoExecutionOptimizerCandidate,
  IAutoExecutionSimulationInput,
  IAutoExecutionSimulationResult,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { SimulatorResultsView } from './SimulatorResultsView.js';
import { ScenarioPeriodBreakdownView } from './PeriodRegimePanel.js';

interface Props {
  open: boolean;
  onClose: () => void;
  scenarioName: string;
  candidate?: IAutoExecutionOptimizerCandidate | null;
  rules: IAutoExecutionSimulationInput | null;
  accountId: string;
  symbol?: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  startDate: string;
  endDate: string;
  onOpenInBuilder: (rules: IAutoExecutionSimulationInput, name: string) => void;
  onApplyLive: (rules: IAutoExecutionSimulationInput, name: string) => void;
  applyingName?: string | null;
}

export function ScenarioDrilldownDialog({
  open,
  onClose,
  scenarioName,
  candidate,
  rules,
  accountId,
  symbol,
  direction,
  session,
  startDate,
  endDate,
  onOpenInBuilder,
  onApplyLive,
  applyingName,
}: Props) {
  const [simResult, setSimResult] = useState<IAutoExecutionSimulationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !rules) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSimResult(null);

    api.autoExecution
      .simulate({
        ...rules,
        accountId: accountId !== 'ALL' ? accountId : undefined,
        symbol: symbol && symbol !== 'ALL' ? symbol : undefined,
        direction: direction && direction !== 'ALL' ? direction : undefined,
        session: session && session !== 'ALL' ? session : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      })
      .then((res) => {
        if (!cancelled) setSimResult(res);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Failed to load scenario drill-down.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, rules, accountId, symbol, direction, session, startDate, endDate]);

  const paramChips: Array<{ label: string; value: string }> = rules
    ? [
        {
          label: 'Auto-BE',
          value: rules.autoBreakevenEnabled
            ? `@ +${rules.autoBreakevenTriggerR ?? 1}R (+${rules.beCushionTicks ?? 2} ticks)`
            : 'OFF',
        },
        {
          label: 'Target 1 (T1)',
          value:
            (rules.t1ExitRatio ?? 0) > 0
              ? `${Math.round((rules.t1ExitRatio ?? 0) * 100)}% @ +${rules.t1MultipleR ?? 1}R${rules.t1MoveSlToBe ? ' (SL→BE)' : ''}`
              : 'OFF',
        },
        {
          label: 'Target 2 (T2)',
          value:
            rules.t2Enabled && (rules.t2ExitRatio ?? 0) > 0
              ? `${Math.round((rules.t2ExitRatio ?? 0) * 100)}% @ +${rules.t2MultipleR ?? 2}R`
              : 'OFF',
        },
        {
          label: 'Final Target',
          value: rules.finalTargetEnabled ? `1:${rules.finalTargetR ?? 5} RR` : 'Open Runner',
        },
        {
          label: 'Dynamic Trail',
          value: rules.dynamicTrailingEnabled
            ? `${rules.dynamicTrailType === 'HIGH_WATER_POINTS' ? `${rules.dynamicTrailPoints} pts` : `${rules.dynamicStepR ?? 0.5}R step`} @ +${rules.dynamicTriggerR ?? 1.5}R`
            : 'OFF',
        },
        {
          label: 'Giveback Shield',
          value: rules.givebackAutoExitEnabled
            ? `${rules.givebackMaxPercent ?? 35}% off +${rules.givebackMinPeakR ?? 1.5}R+`
            : 'OFF',
        },
        {
          label: 'Stagnation Stop',
          value: rules.stagnationAutoExitEnabled
            ? `${rules.stagnationMinutes ?? 45}m within ±${rules.stagnationMaxMoveR ?? 0.3}R`
            : 'OFF',
        },
        {
          label: 'Slippage / Post-Exit',
          value: `${rules.slippageRPerFill ?? 0.02}R/fill · Post-Exit ${rules.allowPostExitCandles ? 'ON' : 'OFF'}`,
        },
      ]
    : [];

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="h6" sx={{ fontWeight: 900 }}>
              Scenario Drill-Down: {scenarioName}
            </Typography>
            {symbol && symbol !== 'ALL' && (
              <Chip size="small" color="info" label={`Symbol: ${symbol}`} sx={{ fontWeight: 900 }} />
            )}
            {candidate?.rrTierLabel && (
              <Chip size="small" color="warning" label={candidate.rrTierLabel} sx={{ fontWeight: 900 }} />
            )}
            {candidate && (
              <Chip
                size="small"
                color="secondary"
                variant="outlined"
                label={`Edge ${candidate.edgeScore}/100 · ${candidate.robustness.replace('_', ' ')}`}
                sx={{ fontWeight: 800 }}
              />
            )}
          </Box>
          {candidate && typeof candidate.inSampleDeltaR === 'number' && typeof candidate.outOfSampleDeltaR === 'number' && (
            <Typography variant="caption" color="text.secondary">
              70/30 Chronological Walk-Forward Split — Earlier 70% Delta: {candidate.inSampleDeltaR >= 0 ? '+' : ''}
              {candidate.inSampleDeltaR.toFixed(2)}R · Recent 30% Delta: {candidate.outOfSampleDeltaR >= 0 ? '+' : ''}
              {candidate.outOfSampleDeltaR.toFixed(2)}R
            </Typography>
          )}
        </Box>
        <IconButton onClick={onClose} size="small">
          <CloseRounded />
        </IconButton>
      </DialogTitle>

      <Divider />

      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
        {/* Exact Parameter Matrix */}
        <Box>
          <Typography variant="caption" sx={{ fontWeight: 900, textTransform: 'uppercase', display: 'block', mb: 0.75 }}>
            Exact Rule Parameters Tested
          </Typography>
          <Grid container spacing={1}>
            {paramChips.map((p) => (
              <Grid key={p.label} size={{ xs: 6, sm: 3 }}>
                <Box sx={{ p: 1, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.66rem', fontWeight: 700 }}>
                    {p.label}
                  </Typography>
                  <Typography variant="caption" sx={{ fontWeight: 800, fontSize: '0.74rem' }}>
                    {p.value}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>
        </Box>

        {loading && (
          <Box sx={{ py: 6, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress color="secondary" />
            <Typography variant="body2" color="text.secondary">
              Computing exact OHLC candle-by-candle drill-down, Symbol/Direction/Day breakdown, and tranche proofs...
            </Typography>
          </Box>
        )}

        {error && <Alert severity="error">{error}</Alert>}

        {simResult && (
          <>
            <ScenarioPeriodBreakdownView telemetry={simResult.periodTelemetry} byDate={simResult.byDate} />
            <SimulatorResultsView result={simResult} />
          </>
        )}
      </DialogContent>

      <Divider />
      <DialogActions sx={{ px: 2.5, py: 1.5, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} color="inherit" sx={{ textTransform: 'none', fontWeight: 700 }}>
          Close Drill-Down
        </Button>
        {rules && (
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              variant="outlined"
              color="secondary"
              startIcon={<TuneRounded />}
              onClick={() => {
                onClose();
                onOpenInBuilder(rules, scenarioName);
              }}
              sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
            >
              Tweak in Custom Rule Builder
            </Button>
            <Button
              variant="contained"
              color="success"
              disabled={Boolean(applyingName)}
              startIcon={<CheckCircleRounded />}
              onClick={() => onApplyLive(rules, scenarioName)}
              sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
            >
              {applyingName === scenarioName ? 'Applying...' : 'Apply Settings Live'}
            </Button>
          </Box>
        )}
      </DialogActions>
    </Dialog>
  );
}
