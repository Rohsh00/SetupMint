import React from 'react';
import {
  Box,
  Card,
  CardContent,
  Chip,
  Divider,
  Grid,
  MenuItem,
  Switch,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import TrackChangesRounded from '@mui/icons-material/TrackChangesRounded';
import SpeedRounded from '@mui/icons-material/SpeedRounded';
import TrendingUpRounded from '@mui/icons-material/TrendingUpRounded';
import AccessTimeRounded from '@mui/icons-material/AccessTimeRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import type { ILiveWatcherSettings } from '@tradevault/shared';
import {
  EXIT_STRATEGY_MODES,
  buildFieldsForExitMode,
  detectExitStrategyMode,
  type ExitStrategyMode,
} from '../../../lib/autoExecutionMapper.js';

interface TargetsAndRunnersTabProps {
  draft: ILiveWatcherSettings;
  onPatch: (patch: Partial<ILiveWatcherSettings>) => void;
  disabled?: boolean;
}

const QUICK_FINAL_TARGETS = [2, 3, 5, 8, 10];

export function TargetsAndRunnersTab({ draft, onPatch, disabled }: TargetsAndRunnersTabProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const mode = detectExitStrategyMode(draft);
  const t1Pct = mode === 'SINGLE_TARGET' ? 100 : mode === 'PURE_RUNNER' ? 0 : Math.round((draft.t1ExitRatio ?? 0.5) * 100);
  const t2Pct =
    mode === 'SINGLE_TARGET' || mode === 'PURE_RUNNER' || !draft.t2Enabled
      ? 0
      : Math.round((draft.t2ExitRatio ?? 0.25) * 100);
  const runnerPct = Math.max(0, 100 - t1Pct - t2Pct);

  const handleSelectMode = (nextMode: ExitStrategyMode) => {
    if (disabled) return;
    onPatch(buildFieldsForExitMode(nextMode, draft));
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
      {/* STEP 0: 4 CLEAR EXIT STRATEGY MODES */}
      <Card variant="outlined" sx={{ borderRadius: 2.5 }}>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: 1 }}>
                <TrackChangesRounded sx={{ color: 'primary.main', fontSize: 20 }} />
                1. Choose Your Exit &amp; Runner Architecture
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Pick how your position exits — SetupMint automatically configures the exact targets and runner mechanics with zero conflicting switches.
              </Typography>
            </Box>
          </Box>

          <Grid container spacing={1.5}>
            {EXIT_STRATEGY_MODES.map((m) => {
              const selected = mode === m.id;
              return (
                <Grid key={m.id} size={{ xs: 12, sm: 6, lg: 3 }}>
                  <Box
                    onClick={() => handleSelectMode(m.id)}
                    sx={{
                      p: 1.75,
                      height: '100%',
                      borderRadius: 2,
                      cursor: 'pointer',
                      border: '1.5px solid',
                      borderColor: selected ? m.accent : 'divider',
                      bgcolor: selected
                        ? alpha(m.accent, isDark ? 0.14 : 0.08)
                        : isDark
                          ? 'rgba(255,255,255,0.015)'
                          : 'background.paper',
                      transition: 'all 0.15s ease',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 1,
                      '&:hover': {
                        borderColor: m.accent,
                      },
                    }}
                  >
                    <Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.75, mb: 0.5 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 900, color: selected ? m.accent : 'text.primary' }}>
                          {m.title}
                        </Typography>
                        {selected && <CheckCircleRounded sx={{ fontSize: 18, color: m.accent }} />}
                      </Box>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.4 }}>
                        {m.tagline}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      label={m.example}
                      sx={{
                        alignSelf: 'flex-start',
                        fontWeight: 800,
                        fontSize: '0.68rem',
                        bgcolor: alpha(m.accent, 0.14),
                        color: m.accent,
                      }}
                    />
                  </Box>
                </Grid>
              );
            })}
          </Grid>

          {/* Visual 100% Position Allocation Bar */}
          <Box sx={{ pt: 0.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
              <Typography variant="caption" sx={{ fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4, color: 'text.secondary' }}>
                Position Size Allocation (100% Total)
              </Typography>
              <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                {mode === 'SINGLE_TARGET'
                  ? `100% @ 1:${draft.t1MultipleR} RR`
                  : mode === 'PURE_RUNNER'
                    ? '100% Free Runner (Trail / Giveback)'
                    : `T1 ${t1Pct}%${t2Pct > 0 ? ` · T2 ${t2Pct}%` : ''} · ${mode === 'LADDER_TARGET' ? `Final ${runnerPct}% @ 1:${draft.t3MultipleR}` : `Runner ${runnerPct}%`}`}
              </Typography>
            </Box>
            <Box
              sx={{
                display: 'flex',
                height: 12,
                borderRadius: 99,
                overflow: 'hidden',
                bgcolor: 'action.hover',
                border: '1px solid',
                borderColor: 'divider',
              }}
            >
              {t1Pct > 0 && (
                <Box
                  sx={{
                    width: `${t1Pct}%`,
                    bgcolor: mode === 'SINGLE_TARGET' ? '#10B981' : '#3B82F6',
                    transition: 'width 0.2s ease',
                  }}
                />
              )}
              {t2Pct > 0 && (
                <Box
                  sx={{
                    width: `${t2Pct}%`,
                    bgcolor: '#8B5CF6',
                    transition: 'width 0.2s ease',
                  }}
                />
              )}
              {runnerPct > 0 && (
                <Box
                  sx={{
                    width: `${runnerPct}%`,
                    bgcolor: mode === 'LADDER_TARGET' ? '#10B981' : '#F59E0B',
                    transition: 'width 0.2s ease',
                  }}
                />
              )}
            </Box>
          </Box>
        </CardContent>
      </Card>

      {/* STEP 2: BREAKEVEN + TARGETS */}
      <Grid container spacing={2}>
        {/* Breakeven Protection */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <ShieldRounded sx={{ color: 'info.main', fontSize: 19 }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                    2. Auto-Breakeven Shield
                  </Typography>
                </Box>
                <Switch
                  size="small"
                  checked={Boolean(draft.autoBreakevenEnabled)}
                  onChange={(e) => onPatch({ autoBreakevenEnabled: e.target.checked })}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Automatically moves your broker Stop Loss to True Breakeven (Entry + fees + cushion) as soon as price reaches the trigger R — even before any target hits.
              </Typography>

              <TextField
                label="Auto-BE Trigger (R Multiple)"
                size="small"
                fullWidth
                type="number"
                disabled={!draft.autoBreakevenEnabled}
                value={draft.autoBreakevenTriggerR ?? 1.0}
                onChange={(e) => onPatch({ autoBreakevenTriggerR: Number(e.target.value) })}
                slotProps={{ htmlInput: { step: '0.1', min: '0.3', max: '5' } }}
                helperText={`Moves SL to BE once open profit reaches +${draft.autoBreakevenTriggerR ?? 1.0}R`}
              />

              <TextField
                label="Safety Cushion (Ticks above BE)"
                size="small"
                fullWidth
                type="number"
                value={draft.beCushionTicks ?? 2}
                onChange={(e) => onPatch({ beCushionTicks: Number(e.target.value) })}
                slotProps={{ htmlInput: { step: '1', min: '0', max: '10' } }}
                helperText="Adds 1–4 ticks past entry to absorb spread & commission"
              />
            </CardContent>
          </Card>
        </Grid>

        {/* Targets Configuration (Adapts cleanly to the selected mode!) */}
        <Grid size={{ xs: 12, md: 8 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <TrackChangesRounded sx={{ color: 'success.main', fontSize: 19 }} />
                3. Profit Target Configuration
              </Typography>

              {mode === 'SINGLE_TARGET' && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      bgcolor: alpha('#10B981', isDark ? 0.1 : 0.06),
                      border: `1px solid ${alpha('#10B981', 0.35)}`,
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 800, mb: 1 }}>
                      100% Full Exit Target (Single R:R)
                    </Typography>
                    <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
                      <Grid size={{ xs: 12, sm: 5 }}>
                        <TextField
                          label="Final Target (R-Multiple)"
                          size="small"
                          fullWidth
                          type="number"
                          value={draft.t1MultipleR ?? 3.0}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            onPatch({ t1MultipleR: v, t3MultipleR: v, t1ExitRatio: 1.0, t2Enabled: false, t2ExitRatio: 0, isFreeRunner: false });
                          }}
                          slotProps={{ htmlInput: { step: '0.5', min: '0.5', max: '20' } }}
                          helperText={`Closes 100% of position at 1:${draft.t1MultipleR ?? 3.0} RR`}
                        />
                      </Grid>
                      <Grid size={{ xs: 12, sm: 7 }}>
                        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                          {QUICK_FINAL_TARGETS.map((rr) => (
                            <Chip
                              key={rr}
                              label={`1:${rr} RR`}
                              size="small"
                              clickable
                              color={Number(draft.t1MultipleR) === rr ? 'success' : 'default'}
                              variant={Number(draft.t1MultipleR) === rr ? 'filled' : 'outlined'}
                              onClick={() =>
                                onPatch({
                                  t1MultipleR: rr,
                                  t3MultipleR: rr,
                                  t1ExitRatio: 1.0,
                                  t2Enabled: false,
                                  t2ExitRatio: 0,
                                  isFreeRunner: false,
                                })
                              }
                              sx={{ fontWeight: 800 }}
                            />
                          ))}
                        </Box>
                      </Grid>
                    </Grid>
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                    Tip: Combine a Single Fixed Target (like 1:5 or 1:10) with Auto-Breakeven or Dynamic Trailing below to protect open profits while letting winners reach full target.
                  </Typography>
                </Box>
              )}

              {mode === 'PURE_RUNNER' && (
                <Box
                  sx={{
                    p: 2.25,
                    borderRadius: 2,
                    bgcolor: alpha('#F59E0B', isDark ? 0.1 : 0.06),
                    border: `1px solid ${alpha('#F59E0B', 0.35)}`,
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 800, color: '#F59E0B', mb: 0.5 }}>
                    🏄 100% Pure Free Runner Active
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5 }}>
                    No partial exits (T1/T2 disabled) and no fixed profit cap. Your entire position stays open to capture maximum trend expansion, governed strictly by <strong>Auto-Breakeven</strong>, <strong>Dynamic Step-Trailing Ratchet</strong>, and <strong>Anti-Greed Giveback Radar</strong> below.
                  </Typography>
                </Box>
              )}

              {(mode === 'LADDER_TARGET' || mode === 'LADDER_RUNNER') && (
                <Grid container spacing={2}>
                  {/* T1 */}
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <Box sx={{ p: 1.75, borderRadius: 2, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.5, height: '100%' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        <Chip size="small" label="T1" color="primary" sx={{ fontWeight: 900, height: 20 }} />
                        <Typography variant="caption" sx={{ fontWeight: 800 }}>
                          First Partial Take-Profit
                        </Typography>
                      </Box>
                      <Grid container spacing={1}>
                        <Grid size={{ xs: 6 }}>
                          <TextField
                            label="Target 1 (R)"
                            size="small"
                            fullWidth
                            type="number"
                            value={draft.t1MultipleR ?? 1.0}
                            onChange={(e) => onPatch({ t1MultipleR: Number(e.target.value) })}
                            slotProps={{ htmlInput: { step: '0.1', min: '0.3' } }}
                          />
                        </Grid>
                        <Grid size={{ xs: 6 }}>
                          <TextField
                            label="Exit Size (%)"
                            size="small"
                            fullWidth
                            type="number"
                            value={t1Pct}
                            onChange={(e) => {
                              const pct = Math.max(5, Math.min(95, Number(e.target.value)));
                              const maxT2 = Math.max(0, 95 - pct);
                              onPatch({
                                t1ExitRatio: Number((pct / 100).toFixed(2)),
                                ...(draft.t2Enabled && t2Pct > maxT2
                                  ? { t2ExitRatio: Number((maxT2 / 100).toFixed(2)) }
                                  : {}),
                              });
                            }}
                            slotProps={{ htmlInput: { step: '5', min: '5', max: '95' } }}
                          />
                        </Grid>
                      </Grid>
                      <TextField
                        select
                        label="Stop Loss Action at T1"
                        size="small"
                        fullWidth
                        value={draft.t1TrailingAction || 'TRUE_BE_WITH_FEES'}
                        onChange={(e) => onPatch({ t1TrailingAction: e.target.value as any })}
                      >
                        <MenuItem value="TRUE_BE_WITH_FEES">Move SL to True BE + Fees</MenuItem>
                        <MenuItem value="NOMINAL_BE">Move SL to Entry (Nominal BE)</MenuItem>
                        <MenuItem value="CUSTOM_POINTS">Trail SL by Custom Points</MenuItem>
                        <MenuItem value="NONE">Leave Initial SL Unchanged</MenuItem>
                      </TextField>
                    </Box>
                  </Grid>

                  {/* T2 */}
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <Box sx={{ p: 1.75, borderRadius: 2, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.5, height: '100%' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Chip size="small" label="T2" color="secondary" sx={{ fontWeight: 900, height: 20 }} />
                          <Typography variant="caption" sx={{ fontWeight: 800 }}>
                            Second Partial (Optional)
                          </Typography>
                        </Box>
                        <Switch
                          size="small"
                          checked={Boolean(draft.t2Enabled)}
                          onChange={(e) => {
                            const on = e.target.checked;
                            const maxT2 = Math.max(5, 95 - t1Pct);
                            onPatch({
                              t2Enabled: on,
                              t2ExitRatio: on ? Number((Math.min(25, maxT2) / 100).toFixed(2)) : 0,
                            });
                          }}
                        />
                      </Box>

                      {draft.t2Enabled ? (
                        <>
                          <Grid container spacing={1}>
                            <Grid size={{ xs: 6 }}>
                              <TextField
                                label="Target 2 (R)"
                                size="small"
                                fullWidth
                                type="number"
                                value={draft.t2MultipleR ?? 2.0}
                                onChange={(e) => onPatch({ t2MultipleR: Number(e.target.value) })}
                                slotProps={{ htmlInput: { step: '0.1', min: '0.5' } }}
                              />
                            </Grid>
                            <Grid size={{ xs: 6 }}>
                              <TextField
                                label="Exit Size (%)"
                                size="small"
                                fullWidth
                                type="number"
                                value={t2Pct}
                                onChange={(e) => {
                                  const maxT2 = Math.max(5, 95 - t1Pct);
                                  const pct = Math.max(5, Math.min(maxT2, Number(e.target.value)));
                                  onPatch({ t2ExitRatio: Number((pct / 100).toFixed(2)) });
                                }}
                                slotProps={{ htmlInput: { step: '5', min: '5', max: Math.max(5, 95 - t1Pct) } }}
                              />
                            </Grid>
                          </Grid>
                          <TextField
                            select
                            label="Stop Loss Action at T2"
                            size="small"
                            fullWidth
                            value={draft.t2TrailingAction || 'TRAIL_T1'}
                            onChange={(e) => onPatch({ t2TrailingAction: e.target.value as any })}
                          >
                            <MenuItem value="TRAIL_T1">Lock SL at T1 (+{draft.t1MultipleR ?? 1.0}R)</MenuItem>
                            <MenuItem value="CUSTOM_POINTS">Trail by Custom Points</MenuItem>
                            <MenuItem value="NONE">Keep Current SL</MenuItem>
                          </TextField>
                        </>
                      ) : (
                        <Typography variant="caption" color="text.secondary" sx={{ my: 'auto' }}>
                          T2 is off. Remaining <strong>{runnerPct}%</strong> after T1 goes directly to {mode === 'LADDER_TARGET' ? `Final Target (1:${draft.t3MultipleR ?? 5})` : 'the Free Runner'}.
                        </Typography>
                      )}
                    </Box>
                  </Grid>

                  {/* Final Target (Only shown for LADDER_TARGET) */}
                  {mode === 'LADDER_TARGET' && (
                    <Grid size={{ xs: 12 }}>
                      <Box
                        sx={{
                          p: 1.75,
                          borderRadius: 2,
                          bgcolor: alpha('#10B981', isDark ? 0.08 : 0.05),
                          border: `1px solid ${alpha('#10B981', 0.3)}`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 1.5,
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                          <Chip size="small" label={`FINAL ${runnerPct}%`} color="success" sx={{ fontWeight: 900 }} />
                          <TextField
                            label="Final Target (R-Multiple)"
                            size="small"
                            type="number"
                            value={draft.t3MultipleR ?? 5.0}
                            onChange={(e) => onPatch({ t3MultipleR: Number(e.target.value), isFreeRunner: false })}
                            slotProps={{ htmlInput: { step: '0.5', min: '1.5', max: '20' } }}
                            sx={{ width: 170 }}
                          />
                        </Box>
                        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                          {QUICK_FINAL_TARGETS.map((rr) => (
                            <Chip
                              key={rr}
                              label={`1:${rr}`}
                              size="small"
                              clickable
                              color={Number(draft.t3MultipleR) === rr ? 'success' : 'default'}
                              variant={Number(draft.t3MultipleR) === rr ? 'filled' : 'outlined'}
                              onClick={() => onPatch({ t3MultipleR: rr, isFreeRunner: false })}
                              sx={{ fontWeight: 800 }}
                            />
                          ))}
                        </Box>
                      </Box>
                    </Grid>
                  )}
                </Grid>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* STEP 3: RUNNER & PROFIT PROTECTION (Dynamic Trail + Giveback + Stagnation) */}
      <Grid container spacing={2}>
        {/* Dynamic Trailing Ratchet */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <SpeedRounded sx={{ color: 'primary.main', fontSize: 19 }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                    Dynamic Trailing Ratchet
                  </Typography>
                  <Tooltip title="One-way mechanical stop-loss ratchet. Once peak MFE crosses Activation Trigger R, stop ratchets forward automatically." arrow>
                    <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer' }} />
                  </Tooltip>
                </Box>
                <Switch
                  size="small"
                  checked={Boolean(draft.dynamicTrailingEnabled)}
                  onChange={(e) => onPatch({ dynamicTrailingEnabled: e.target.checked })}
                />
              </Box>

              <Grid container spacing={1}>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Trigger (R)"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.dynamicTrailingEnabled}
                    value={draft.dynamicTriggerR ?? 1.5}
                    onChange={(e) => onPatch({ dynamicTriggerR: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.1', min: '0.5' } }}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    select
                    label="Mode"
                    size="small"
                    fullWidth
                    disabled={!draft.dynamicTrailingEnabled}
                    value={draft.dynamicTrailType || 'STEP_R'}
                    onChange={(e) => onPatch({ dynamicTrailType: e.target.value as any })}
                  >
                    <MenuItem value="STEP_R">Step-R</MenuItem>
                    <MenuItem value="HIGH_WATER_POINTS">Fixed Pts</MenuItem>
                  </TextField>
                </Grid>
              </Grid>

              {draft.dynamicTrailType === 'HIGH_WATER_POINTS' ? (
                <TextField
                  label="Trail Distance (Points)"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.dynamicTrailingEnabled}
                  value={draft.dynamicTrailPoints ?? 15}
                  onChange={(e) => onPatch({ dynamicTrailPoints: Number(e.target.value) })}
                />
              ) : (
                <TextField
                  label="Step Size (R)"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.dynamicTrailingEnabled}
                  value={draft.dynamicStepR ?? 0.5}
                  onChange={(e) => onPatch({ dynamicStepR: Number(e.target.value) })}
                  slotProps={{ htmlInput: { step: '0.1', min: '0.1' } }}
                />
              )}

              {draft.dynamicTrailingEnabled && (
                <Box
                  sx={{
                    p: 1.15,
                    borderRadius: 1.5,
                    bgcolor: alpha('#3B82F6', isDark ? 0.1 : 0.06),
                    border: `1px dashed ${alpha('#3B82F6', 0.35)}`,
                  }}
                >
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.45 }}>
                    {draft.dynamicTrailType === 'HIGH_WATER_POINTS' ? (
                      <>
                        Activates at <strong>+{draft.dynamicTriggerR ?? 1.5}R</strong>, trails strictly <strong>{draft.dynamicTrailPoints ?? 15} pts</strong> behind peak price.
                      </>
                    ) : (
                      <>
                        At <strong>+{draft.dynamicTriggerR ?? 1.5}R</strong> → locks <strong>+{Math.max(0.2, (draft.dynamicTriggerR ?? 1.5) - (draft.dynamicStepR ?? 0.5)).toFixed(1)}R</strong>, then ratchets +{draft.dynamicStepR ?? 0.5}R per step.
                      </>
                    )}
                  </Typography>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* Anti-Greed Profit Giveback Radar */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <TrendingUpRounded sx={{ color: '#F59E0B', fontSize: 19 }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                    Profit Giveback Radar
                  </Typography>
                  <Tooltip title="Auto-closes open runner if unrealized profit pulls back more than X% from its peak MFE once peak profit exceeds your minimum R threshold." arrow>
                    <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer' }} />
                  </Tooltip>
                </Box>
                <Switch
                  size="small"
                  checked={Boolean(draft.givebackAutoExitEnabled)}
                  onChange={(e) => onPatch({ givebackAutoExitEnabled: e.target.checked })}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Stops big green runners from round-tripping back to breakeven.
              </Typography>
              <Grid container spacing={1}>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Min Peak (R)"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.givebackAutoExitEnabled}
                    value={draft.givebackMinPeakR ?? 1.5}
                    onChange={(e) => onPatch({ givebackMinPeakR: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.1', min: '0.5' } }}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Max Giveback (%)"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.givebackAutoExitEnabled}
                    value={draft.givebackMaxPercent ?? 35}
                    onChange={(e) => onPatch({ givebackMaxPercent: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '5', min: '10', max: '80' } }}
                  />
                </Grid>
              </Grid>
              {draft.givebackAutoExitEnabled && (
                <Typography variant="caption" color="text.secondary">
                  Example: If trade hits <strong>+{(draft.givebackMinPeakR ?? 1.5).toFixed(1)}R</strong> and pulls back <strong>{draft.givebackMaxPercent ?? 35}%</strong>, auto-exits to bank <strong>{100 - (draft.givebackMaxPercent ?? 35)}%</strong> of peak profit.
                </Typography>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* Stagnation Time-Stop */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
            <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <AccessTimeRounded sx={{ color: 'secondary.main', fontSize: 19 }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                    Stagnation Time-Stop
                  </Typography>
                  <Tooltip title="Auto-exits dead/choppy trades that fail to move beyond ±Max Move R within your time limit." arrow>
                    <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer' }} />
                  </Tooltip>
                </Box>
                <Switch
                  size="small"
                  checked={Boolean(draft.stagnationAutoExitEnabled)}
                  onChange={(e) => onPatch({ stagnationAutoExitEnabled: e.target.checked })}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Frees capital from sideways dead trades before theta/chop erodes your edge.
              </Typography>
              <Grid container spacing={1}>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Max Flat (Mins)"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.stagnationAutoExitEnabled}
                    value={draft.stagnationMinutes ?? 45}
                    onChange={(e) => onPatch({ stagnationMinutes: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '5', min: '5' } }}
                  />
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <TextField
                    label="Max Move (±R)"
                    size="small"
                    fullWidth
                    type="number"
                    disabled={!draft.stagnationAutoExitEnabled}
                    value={draft.stagnationMaxMoveR ?? 0.3}
                    onChange={(e) => onPatch({ stagnationMaxMoveR: Number(e.target.value) })}
                    slotProps={{ htmlInput: { step: '0.05', min: '0.05' } }}
                  />
                </Grid>
              </Grid>
              {draft.stagnationAutoExitEnabled && (
                <Divider sx={{ my: 0.25 }} />
              )}
              {draft.stagnationAutoExitEnabled && (
                <Typography variant="caption" color="text.secondary">
                  Auto-flattens if trade stays inside <strong>±{draft.stagnationMaxMoveR ?? 0.3}R</strong> for <strong>{draft.stagnationMinutes ?? 45}m</strong>.
                </Typography>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}
