import React from 'react';
import {
  Box,
  Card,
  CardContent,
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
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import AccessTimeRounded from '@mui/icons-material/AccessTimeRounded';
import type { ILiveWatcherSettings } from '@tradevault/shared';

interface SafetyAndGuardsTabProps {
  draft: ILiveWatcherSettings;
  onPatch: (patch: Partial<ILiveWatcherSettings>) => void;
  disabled?: boolean;
  isAccountScope?: boolean;
  currencySymbol?: string;
}

export function SafetyAndGuardsTab({ draft, onPatch, disabled, isAccountScope, currencySymbol }: SafetyAndGuardsTabProps) {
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
          </CardContent>
        </Card>
      </Grid>

      {/* 2. Naked SL Rescue + News / Weekend / Session Shields */}
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ borderRadius: 2.5, height: '100%' }}>
          <CardContent sx={{ p: 2.25, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <WarningAmberRounded color="warning" sx={{ fontSize: 20 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 900 }}>
                Naked SL Rescue, News &amp; Session Shields
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Naked Position Auto-SL Rescue
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Injects emergency broker SL if a live position stays unprotected past grace window
                </Typography>
              </Box>
              <Switch
                size="small"
                checked={Boolean(draft.nakedSlAutoRescueEnabled)}
                onChange={(e) => onPatch({ nakedSlAutoRescueEnabled: e.target.checked })}
              />
            </Box>
            <Grid container spacing={1}>
              <Grid size={{ xs: 4 }}>
                <TextField
                  label="Grace (s)"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlGraceSeconds ?? 45}
                  onChange={(e) => onPatch({ nakedSlGraceSeconds: Number(e.target.value) })}
                />
              </Grid>
              <Grid size={{ xs: 4 }}>
                <TextField
                  label="Max Risk %"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlRiskPercent ?? 1.0}
                  onChange={(e) => onPatch({ nakedSlRiskPercent: Number(e.target.value) })}
                  slotProps={{ htmlInput: { step: '0.25' } }}
                />
              </Grid>
              <Grid size={{ xs: 4 }}>
                <TextField
                  label="Fallback Pts"
                  size="small"
                  fullWidth
                  type="number"
                  disabled={!draft.nakedSlAutoRescueEnabled}
                  value={draft.nakedSlDefaultPoints ?? 25}
                  onChange={(e) => onPatch({ nakedSlDefaultPoints: Number(e.target.value) })}
                />
              </Grid>
            </Grid>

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
          </CardContent>
        </Card>
      </Grid>
    </Grid>
  );
}
