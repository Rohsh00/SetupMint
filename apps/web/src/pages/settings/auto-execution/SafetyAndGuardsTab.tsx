import React, { useEffect, useState } from 'react';
import {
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
  alpha,
} from '@mui/material';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import AccessTimeRounded from '@mui/icons-material/AccessTimeRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import type { AutoSlMode, IAdaptiveSlPreview, ILiveWatcherSettings } from '@tradevault/shared';
import { api } from '../../../lib/api.js';

interface SafetyAndGuardsTabProps {
  draft: ILiveWatcherSettings;
  onPatch: (patch: Partial<ILiveWatcherSettings>) => void;
  disabled?: boolean;
  isAccountScope?: boolean;
  accountId?: string;
  symbolScope?: string;
  tradedSymbols?: string[];
  currencySymbol?: string;
}

const SL_MODE_LABELS: Record<AutoSlMode, string> = {
  HYBRID_ADAPTIVE: 'Hybrid Adaptive (Live ATR + Win-MAE, Risk-Capped)',
  ATR_VOLATILITY: 'Live Market Volatility (ATR × Multiplier)',
  HISTORICAL_MAE: 'Historical Trade Data (Winning-Trade MAE)',
  RISK_PERCENT: 'Fixed % of Account Balance',
  FIXED_POINTS: 'Fixed Instrument Points',
};

export function SafetyAndGuardsTab({
  draft,
  onPatch,
  disabled,
  isAccountScope,
  accountId,
  symbolScope,
  tradedSymbols = [],
  currencySymbol,
}: SafetyAndGuardsTabProps) {
  const slMode: AutoSlMode = draft.nakedSlMode || 'HYBRID_ADAPTIVE';
  const showAtr = slMode === 'HYBRID_ADAPTIVE' || slMode === 'ATR_VOLATILITY';
  const showMae = slMode === 'HYBRID_ADAPTIVE' || slMode === 'HISTORICAL_MAE';
  const showRiskPct = slMode !== 'FIXED_POINTS';

  const [previewSymbol, setPreviewSymbol] = useState<string>(symbolScope || tradedSymbols[0] || '');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<IAdaptiveSlPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (symbolScope) {
      setPreviewSymbol(symbolScope);
      setPreviewData(null);
    } else if (!previewSymbol && tradedSymbols.length > 0) {
      setPreviewSymbol(tradedSymbols[0]);
    }
  }, [symbolScope, tradedSymbols, previewSymbol]);

  const handleRunPreview = async () => {
    const sym = (symbolScope || previewSymbol || '').trim();
    if (!sym) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await api.autoExecution.getAdaptiveSlPreview({
        symbol: sym,
        accountId,
        mode: slMode,
        atrMultiplier: draft.nakedSlAtrMultiplier ?? 1.5,
        atrTimeframe: draft.nakedSlAtrTimeframe || '5m',
        maePercentile: draft.nakedSlMaePercentile ?? 80,
        riskPercent: draft.nakedSlRiskPercent ?? 1.0,
        defaultPoints: draft.nakedSlDefaultPoints ?? 25,
        minPoints: draft.nakedSlMinPoints,
        maxPoints: draft.nakedSlMaxPoints,
      });
      setPreviewData(res);
    } catch (err: any) {
      setPreviewError(err?.message || 'Failed to compute adaptive SL preview');
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <Grid container spacing={2} sx={{ opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
      {/* 1. Drawdown Kill-Switch & Green-Day Profit Lock */}
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
          <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <ShieldRounded color="error" sx={{ fontSize: 20 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Prop Firm &amp; Daily Equity Guardrails
              </Typography>
            </Box>

            {symbolScope && (
              <Typography variant="caption" color="text.secondary">
                Daily equity guardrails apply at Global / Account level. Switch to <strong>All Symbols (Base)</strong> to edit them.
              </Typography>
            )}

            <Box sx={{ opacity: symbolScope ? 0.45 : 1, pointerEvents: symbolScope ? 'none' : 'auto', display: 'flex', flexDirection: 'column', gap: 1.75 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Hard Daily Drawdown Kill-Switch
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Auto-flattens all open trades before breaching your daily loss limit
                  </Typography>
                </Box>
                <Switch
                  size="small"
                  color="error"
                  checked={Boolean(draft.equityKillSwitchEnabled)}
                  onChange={(e) => onPatch({ equityKillSwitchEnabled: e.target.checked })}
                />
              </Box>
              <TextField
                label="Auto-Flatten at % of Daily Loss Limit"
                size="small"
                type="number"
                disabled={!draft.equityKillSwitchEnabled}
                value={draft.dailyLossAutoFlattenPercent ?? 90}
                onChange={(e) => onPatch({ dailyLossAutoFlattenPercent: Number(e.target.value) })}
                slotProps={{ htmlInput: { min: 50, max: 100 } }}
              />

              <Divider />

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Green-Day Profit Target Lock
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Protects daily gains automatically once your target amount or R is reached
                  </Typography>
                </Box>
                <Switch
                  size="small"
                  color="success"
                  checked={Boolean(draft.dailyProfitTargetLockEnabled)}
                  onChange={(e) => onPatch({ dailyProfitTargetLockEnabled: e.target.checked })}
                />
              </Box>
              <Grid container spacing={1}>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label={`Target Amount${currencySymbol ? ` (${currencySymbol})` : ''}`}
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.dailyProfitTargetLockEnabled}
                    value={draft.dailyProfitTargetAmount ?? 0}
                    onChange={(e) => onPatch({ dailyProfitTargetAmount: Number(e.target.value) })}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Target R"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.dailyProfitTargetLockEnabled}
                    value={draft.dailyProfitTargetR ?? 3.0}
                    onChange={(e) => onPatch({ dailyProfitTargetR: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.5', min: '0' } }}
                  />
                </Grid>
              </Grid>
              <FormControl size="small" fullWidth disabled={!draft.dailyProfitTargetLockEnabled}>
                <InputLabel>On Daily Profit Target Hit</InputLabel>
                <Select
                  label="On Daily Profit Target Hit"
                  value={draft.dailyProfitTargetAction || 'LOCK_BE'}
                  onChange={(e) => onPatch({ dailyProfitTargetAction: e.target.value as any })}
                >
                  <MenuItem value="LOCK_BE">Lock All Green Trades to Breakeven</MenuItem>
                  <MenuItem value="FLATTEN_AND_LOCK">Flatten All Open Positions &amp; Lock Green Day</MenuItem>
                </Select>
              </FormControl>
            </Box>
          </CardContent>
        </Card>
      </Grid>

      {/* 2. Auto Stop-Loss on Open (Instrument-Wise & Data-Adaptive) + News / Session Shields */}
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
          <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 0.75 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <WarningAmberRounded color="warning" sx={{ fontSize: 20 }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                  Auto Stop-Loss on Open {symbolScope ? `(${symbolScope})` : ''}
                </Typography>
              </Box>
              {symbolScope && (
                <Chip size="small" color="secondary" variant="outlined" label="Instrument Override" sx={{ fontWeight: 800, fontSize: '0.68rem' }} />
              )}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Auto-Attach Broker Stop Loss
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Automatically places a real broker SL (FYERS / MT5) whenever a trade opens without one
                </Typography>
              </Box>
              <Switch
                size="small"
                color="warning"
                checked={Boolean(draft.nakedSlAutoRescueEnabled)}
                onChange={(e) => onPatch({ nakedSlAutoRescueEnabled: e.target.checked })}
              />
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: draft.nakedSlAutoRescueEnabled ? 1 : 0.55 }}>
              <Box>
                <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>
                  Run Independently of Master Auto-Execute
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Attach SL automatically even when target/runner Auto-Execute Live is OFF
                </Typography>
              </Box>
              <Switch
                size="small"
                color="success"
                disabled={!draft.nakedSlAutoRescueEnabled}
                checked={draft.nakedSlRunIndependently !== false}
                onChange={(e) => onPatch({ nakedSlRunIndependently: e.target.checked })}
              />
            </Box>

            <FormControl size="small" fullWidth disabled={!draft.nakedSlAutoRescueEnabled}>
              <InputLabel>Stop-Loss Calculation Mode</InputLabel>
              <Select
                label="Stop-Loss Calculation Mode"
                value={slMode}
                onChange={(e) => onPatch({ nakedSlMode: e.target.value as AutoSlMode })}
              >
                {(Object.keys(SL_MODE_LABELS) as AutoSlMode[]).map((m) => (
                  <MenuItem key={m} value={m}>
                    {SL_MODE_LABELS[m]}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Grid container spacing={1}>
              <Grid size={{ xs: 4 }}>
                <TextField
                  label="Delay (s)"
                  helperText="0 = instant"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlGraceSeconds ?? 0}
                  onChange={(e) => onPatch({ nakedSlGraceSeconds: Math.max(0, Number(e.target.value)) })}
                  slotProps={{ htmlInput: { min: 0, max: 600 } }}
                />
              </Grid>
              {showRiskPct && (
                <Grid size={{ xs: 4 }}>
                  <TextField
                    label={slMode === 'RISK_PERCENT' ? 'Risk %' : 'Max Risk % Cap'}
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.nakedSlAutoRescueEnabled}
                    value={draft.nakedSlRiskPercent ?? 1.0}
                    onChange={(e) => onPatch({ nakedSlRiskPercent: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '10' } }}
                  />
                </Grid>
              )}
              <Grid size={{ xs: showRiskPct ? 4 : 8 }}>
                <TextField
                  label={slMode === 'FIXED_POINTS' ? 'Fixed SL (Pts)' : 'Fallback (Pts)'}
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlDefaultPoints ?? 25}
                  onChange={(e) => onPatch({ nakedSlDefaultPoints: Number(e.target.value) })}
                  slotProps={{ htmlInput: { step: '0.5', min: '0.1' } }}
                />
              </Grid>
            </Grid>

            {(showAtr || showMae) && (
              <Grid container spacing={1}>
                {showAtr && (
                  <>
                    <Grid size={{ xs: 4 }}>
                      <TextField
                        label="ATR Mult"
                        size="small"
                        fullWidth
                        type="number"
                        disabled={!draft.nakedSlAutoRescueEnabled}
                        value={draft.nakedSlAtrMultiplier ?? 1.5}
                        onChange={(e) => onPatch({ nakedSlAtrMultiplier: Number(e.target.value) })}
                        slotProps={{ htmlInput: { step: '0.1', min: '0.3', max: '6' } }}
                      />
                    </Grid>
                    <Grid size={{ xs: 4 }}>
                      <FormControl size="small" fullWidth disabled={!draft.nakedSlAutoRescueEnabled}>
                        <InputLabel>ATR TF</InputLabel>
                        <Select
                          label="ATR TF"
                          value={draft.nakedSlAtrTimeframe || '5m'}
                          onChange={(e) => onPatch({ nakedSlAtrTimeframe: e.target.value as '5m' | '15m' })}
                        >
                          <MenuItem value="5m">5m</MenuItem>
                          <MenuItem value="15m">15m</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>
                  </>
                )}
                {showMae && (
                  <Grid size={{ xs: showAtr ? 4 : 6 }}>
                    <TextField
                      label="Win-MAE %ile"
                      size="small"
                      fullWidth
                      type="number"
                      disabled={!draft.nakedSlAutoRescueEnabled}
                      value={draft.nakedSlMaePercentile ?? 80}
                      onChange={(e) => onPatch({ nakedSlMaePercentile: Number(e.target.value) })}
                      slotProps={{ htmlInput: { step: '5', min: '50', max: '95' } }}
                    />
                  </Grid>
                )}
              </Grid>
            )}

            <Grid container spacing={1}>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label="Min Floor (Pts, opt)"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlMinPoints ?? ''}
                  onChange={(e) =>
                    onPatch({ nakedSlMinPoints: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                  slotProps={{ htmlInput: { step: '0.5', min: '0' } }}
                />
              </Grid>
              <Grid size={{ xs: 6 }}>
                <TextField
                  label="Max Cap (Pts, opt)"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlMaxPoints ?? ''}
                  onChange={(e) =>
                    onPatch({ nakedSlMaxPoints: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                  slotProps={{ htmlInput: { step: '0.5', min: '0' } }}
                />
              </Grid>
            </Grid>

            {/* Live Data-Adaptive Preview Strip */}
            <Box
              sx={{
                p: 1.25,
                borderRadius: 2,
                border: '1px dashed',
                borderColor: 'divider',
                bgcolor: (t) => alpha(t.palette.primary.main, 0.04),
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                {!symbolScope && (
                  <FormControl size="small" sx={{ minWidth: 140, flex: 1 }}>
                    <Select
                      displayEmpty
                      value={previewSymbol}
                      onChange={(e) => {
                        setPreviewSymbol(String(e.target.value));
                        setPreviewData(null);
                      }}
                      sx={{ height: 32, fontSize: '0.78rem', fontWeight: 700 }}
                    >
                      <MenuItem value="" disabled>
                        Pick instrument...
                      </MenuItem>
                      {tradedSymbols.map((sym) => (
                        <MenuItem key={sym} value={sym}>
                          {sym}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={previewLoading ? <CircularProgress size={13} /> : <AutoAwesomeRounded sx={{ fontSize: 15 }} />}
                  disabled={previewLoading || !(symbolScope || previewSymbol)}
                  onClick={handleRunPreview}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 1.5 }}
                >
                  Preview Adaptive SL {symbolScope ? `(${symbolScope})` : ''}
                </Button>
              </Box>

              {previewError && (
                <Typography variant="caption" color="error">
                  {previewError}
                </Typography>
              )}

              {previewData && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                    <Chip
                      size="small"
                      color="primary"
                      label={`${previewData.symbol}: ${previewData.recommendedDistancePoints} pts`}
                      sx={{ fontWeight: 900, fontSize: '0.72rem' }}
                    />
                    <Chip
                      size="small"
                      variant="outlined"
                      label={`Source: ${previewData.sourceUsed}`}
                      sx={{ fontWeight: 700, fontSize: '0.68rem' }}
                    />
                    {previewData.wasRiskCapped && (
                      <Chip size="small" color="warning" label="Risk-Capped" sx={{ fontWeight: 800, fontSize: '0.68rem' }} />
                    )}
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.35 }}>
                    {previewData.atrValue != null
                      ? `Live ATR(${previewData.atrTimeframe}): ${previewData.atrValue.toFixed(2)} pts (×${previewData.atrMultiplier} = ${previewData.atrDistancePoints} pts)`
                      : 'Live ATR: unavailable'}
                    {' · '}
                    {previewData.historicalMaePoints != null
                      ? `Win-MAE P${previewData.maePercentile}: ${previewData.historicalMaePoints.toFixed(2)} pts (${previewData.historicalSampleCount} wins)`
                      : 'Win-MAE: insufficient history'}
                    {previewData.maxRiskCapPoints != null ? ` · Risk Cap: ${previewData.maxRiskCapPoints} pts` : ''}
                  </Typography>
                </Box>
              )}
            </Box>

            {!symbolScope && (
              <>
                <Divider />

                <Grid container spacing={1}>
                  <Grid size={{ xs: 8 }}>
                    <FormControl size="small" fullWidth>
                      <InputLabel>Pre-News Blackout Policy</InputLabel>
                      <Select
                        label="Pre-News Blackout Policy"
                        value={draft.newsBlackoutPolicy || 'LOCK_BE_IF_GREEN'}
                        onChange={(e) => onPatch({ newsBlackoutPolicy: e.target.value as any })}
                      >
                        <MenuItem value="LOCK_BE_IF_GREEN">Lock BE if ≥ +0.8R (Default)</MenuItem>
                        <MenuItem value="PARTIAL_50_AND_BE">Book 50% Partial + Lock BE</MenuItem>
                        <MenuItem value="AUTO_FLATTEN_BEFORE_NEWS">Prop Strict: Auto-Flatten 100% Before News</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid size={{ xs: 4 }}>
                    <TextField
                      label="Mins Before"
                      size="small"
                      fullWidth
                      type="number"
                      value={draft.newsBlackoutMinutesBefore ?? 3}
                      onChange={(e) => onPatch({ newsBlackoutMinutesBefore: Number(e.target.value) })}
                    />
                  </Grid>
                </Grid>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Friday Weekend Gap Shield ({draft.weekendFlattenMinutesBeforeClose ?? 15}m before close)
                  </Typography>
                  <Switch
                    size="small"
                    checked={Boolean(draft.weekendGapShieldEnabled)}
                    onChange={(e) => onPatch({ weekendGapShieldEnabled: e.target.checked })}
                  />
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                    <AccessTimeRounded sx={{ fontSize: 16, color: 'text.secondary' }} />
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      MIS Intraday Auto Square-Off
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    {draft.misSquareOffEnabled && (
                      <TextField
                        size="small"
                        type="time"
                        value={draft.misSquareOffTime || '15:14'}
                        onChange={(e) => onPatch({ misSquareOffTime: e.target.value })}
                        sx={{ width: 120 }}
                      />
                    )}
                    <Switch
                      size="small"
                      checked={Boolean(draft.misSquareOffEnabled)}
                      onChange={(e) => onPatch({ misSquareOffEnabled: e.target.checked })}
                    />
                  </Box>
                </Box>

                {!isAccountScope && (
                  <>
                    <Divider />
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          Macro News Lockout Shield
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Suppresses auto order sweeps 2m before/after CPI, NFP &amp; FOMC
                        </Typography>
                      </Box>
                      <Switch
                        size="small"
                        checked={Boolean(draft.macroNewsLockoutEnabled)}
                        onChange={(e) => onPatch({ macroNewsLockoutEnabled: e.target.checked })}
                      />
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          Opening Bell Volatility Freeze ({draft.openingBellFreezeMinutes ?? 5}m)
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Holds auto market exits during session-open whipsaw window
                        </Typography>
                      </Box>
                      <Switch
                        size="small"
                        checked={Boolean(draft.openingBellFreezeEnabled)}
                        onChange={(e) => onPatch({ openingBellFreezeEnabled: e.target.checked })}
                      />
                    </Box>
                  </>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </Grid>
    </Grid>
  );
}
