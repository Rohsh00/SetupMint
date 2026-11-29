import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Button from '@mui/material/Button';
import LinearProgress from '@mui/material/LinearProgress';
import Tooltip from '@mui/material/Tooltip';
import { useTheme as useMuiTheme, alpha } from '@mui/material/styles';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import FlashOnRoundedIcon from '@mui/icons-material/FlashOnRounded';
import ShieldRoundedIcon from '@mui/icons-material/ShieldRounded';
import TrackChangesRoundedIcon from '@mui/icons-material/TrackChangesRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import { ILiveTargetLadder, ILiveTargetLadderStep, ILiveOpenTradeMetric } from '@tradevault/shared';
import { formatCurrency, getCurrencySymbol } from '../../../lib/utils.js';

interface LiveScalingLadderProps {
  ladder: ILiveTargetLadder;
  metric: ILiveOpenTradeMetric;
  onExecuteStep: (step: ILiveTargetLadderStep) => void;
  onOpenCustomRules?: () => void;
  compact?: boolean;
}

export function LiveScalingLadder({
  ladder,
  metric,
  onExecuteStep,
  onOpenCustomRules,
  compact = false,
}: LiveScalingLadderProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const currSym = getCurrencySymbol(metric.currency);

  const { steps, initialRiskPoints, initialRiskAmount } = ladder;
  const resolvedLotSize = ladder.lotSize ?? metric.lotSize ?? 1;

  if (!steps || steps.length === 0) return null;

  return (
    <Box
      sx={{
        mt: compact ? 0 : 1.5,
        mb: compact ? 0 : 1.5,
        p: compact ? 1 : 1.25,
        borderRadius: '10px',
        bgcolor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.02)',
        border: '1px solid',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)',
      }}
    >
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.25, flexWrap: 'wrap', gap: 0.75 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <TrackChangesRoundedIcon sx={{ fontSize: 16, color: '#3B82F6' }} />
          <Typography variant="caption" sx={{ fontWeight: 800, fontSize: '0.72rem', letterSpacing: 0.1 }}>
            MULTI-TARGET SCALING LADDER
          </Typography>
          {ladder.distributionMode && (
            <Chip
              size="small"
              label={
                ladder.distributionMode === 'DEFENSIVE_50_30_20'
                  ? '🛡️ 50/30/20'
                  : ladder.distributionMode === 'CONVEX_20_30_50'
                  ? '📈 20/30/50'
                  : ladder.distributionMode === 'EQUAL_SPLIT'
                  ? '⚖️ 33/33/34'
                  : ladder.distributionMode
              }
              sx={{ height: 18, fontSize: '0.58rem', fontWeight: 800, borderRadius: '4px' }}
            />
          )}
          {ladder.executionAlgorithm === 'PEGGED_CHASE' && (
            <Chip
              size="small"
              label="⚡ PEGGED"
              sx={{ height: 18, fontSize: '0.58rem', fontWeight: 800, bgcolor: alpha('#3B82F6', 0.12), color: '#3B82F6', borderRadius: '4px' }}
            />
          )}
          {metric.customLadderRules?.dynamicTrailing?.enabled && (
            <Tooltip
              title={`Dynamic Step-Trailing Ratchet Active: Stop loss automatically ratchets forward as peak trade excursion crosses milestones (${metric.customLadderRules.dynamicTrailing.trailType === 'STEP_R' ? `Step-R: +${metric.customLadderRules.dynamicTrailing.trailStepR ?? 0.5}R every step after +${metric.customLadderRules.dynamicTrailing.triggerR ?? 1.5}R trigger` : `High-Water: ${metric.customLadderRules.dynamicTrailing.trailPoints ?? 15} pts behind peak`}).`}
              arrow
            >
              <Chip
                size="small"
                label={metric.customLadderRules.dynamicTrailing.trailType === 'STEP_R' ? '🔄 STEP-R RATCHET' : '🔄 HIGH-WATER TRAIL'}
                sx={{ height: 18, fontSize: '0.58rem', fontWeight: 800, bgcolor: alpha('#3B82F6', 0.12), color: '#3B82F6', borderRadius: '4px', cursor: 'help' }}
              />
            </Tooltip>
          )}
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
            1R = {initialRiskPoints.toFixed(1)} pts ({formatCurrency(initialRiskAmount, metric.currency || 'USD')})
          </Typography>

          {onOpenCustomRules && (
            <Tooltip title="Configure custom R1-R3 targets, exit ratios & auto-execution rules" arrow>
              <Button
                size="small"
                variant="outlined"
                startIcon={<SettingsRoundedIcon sx={{ fontSize: '12px !important' }} />}
                onClick={onOpenCustomRules}
                sx={{
                  height: 20,
                  px: 0.75,
                  fontSize: '0.6rem',
                  fontWeight: 700,
                  textTransform: 'none',
                  borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)',
                  color: isDark ? '#94A3B8' : '#64748B',
                  borderRadius: '4px',
                  '&:hover': { borderColor: '#3B82F6', color: '#3B82F6', bgcolor: alpha('#3B82F6', 0.08) },
                }}
              >
                Custom R1-R3
              </Button>
            </Tooltip>
          )}
        </Box>
      </Box>

      {/* Ladder Step Cards */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {steps.map((step) => {
          const isMet = step.status === 'MET';
          const isInProgress = step.status === 'IN_PROGRESS';
          const isExecuted = step.status === 'EXECUTED';
          const isFree = Boolean(step.isFreeRunner);

          const stepColor = isExecuted ? '#059669' : isFree ? '#A855F7' : isMet ? '#10B981' : isInProgress ? '#3B82F6' : '#64748B';
          const stepBg = isExecuted
            ? alpha('#059669', isDark ? 0.12 : 0.05)
            : isFree
            ? alpha('#A855F7', isDark ? 0.12 : 0.05)
            : isMet
            ? alpha('#10B981', isDark ? 0.15 : 0.08)
            : isInProgress
            ? alpha('#3B82F6', isDark ? 0.12 : 0.06)
            : isDark
            ? 'rgba(255, 255, 255, 0.02)'
            : 'rgba(0, 0, 0, 0.015)';

          return (
            <Box
              key={step.targetIndex}
              sx={{
                p: 1,
                borderRadius: '8px',
                bgcolor: stepBg,
                border: '1px solid',
                borderColor: isExecuted
                  ? alpha('#059669', 0.4)
                  : isFree
                  ? alpha('#A855F7', 0.35)
                  : isMet
                  ? alpha('#10B981', 0.4)
                  : isInProgress
                  ? alpha('#3B82F6', 0.3)
                  : isDark
                  ? 'rgba(255, 255, 255, 0.05)'
                  : 'rgba(0, 0, 0, 0.05)',
                transition: 'all 0.2s',
              }}
            >
              {/* Step Top Row: Name, Target Price, Status Chip */}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, fontSize: '0.72rem', color: stepColor }}>
                    {step.name}
                  </Typography>
                  {isFree ? (
                    <Tooltip
                      title="Open Runner: Allows winning position to run beyond fixed profit targets, actively protected by the Dynamic Step-Trailing Ratchet and Anti-Greed Giveback Radar."
                      arrow
                    >
                      <Typography variant="caption" sx={{ fontWeight: 700, fontSize: '0.72rem', color: '#A855F7', cursor: 'help' }}>
                        • Open Trail (No Cap)
                      </Typography>
                    </Tooltip>
                  ) : (
                    <Typography variant="caption" sx={{ fontWeight: 700, fontSize: '0.72rem' }}>
                      @ {currSym}{step.targetPrice}
                    </Typography>
                  )}
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  {step.autoExecuteEnabled && (
                    <Chip
                      label="⚡ AUTO"
                      size="small"
                      sx={{
                        height: 18,
                        fontSize: '0.55rem',
                        fontWeight: 800,
                        bgcolor: alpha('#10B981', 0.15),
                        color: '#10B981',
                        border: `1px solid ${alpha('#10B981', 0.3)}`,
                        borderRadius: '4px',
                      }}
                    />
                  )}
                  <Chip
                    icon={isExecuted || isMet ? <CheckCircleRoundedIcon sx={{ fontSize: '11px !important' }} /> : isFree ? <TrackChangesRoundedIcon sx={{ fontSize: '11px !important' }} /> : undefined}
                    label={
                      isExecuted
                        ? 'EXECUTED'
                        : isFree
                        ? 'FREE RUNNER'
                        : isMet
                        ? 'TARGET MET'
                        : isInProgress
                        ? `${step.progressPercent}% RUN`
                        : 'PENDING'
                    }
                    size="small"
                    sx={{
                      height: 18,
                      fontSize: '0.6rem',
                      fontWeight: 800,
                      bgcolor: alpha(stepColor, 0.15),
                      color: stepColor,
                      border: `1px solid ${alpha(stepColor, 0.3)}`,
                      borderRadius: '4px',
                    }}
                  />
                </Box>
              </Box>

              {/* Progress Bar */}
              <Box sx={{ mb: 0.75 }}>
                <LinearProgress
                  variant="determinate"
                  value={isFree ? 100 : Math.min(100, Math.max(0, step.progressPercent))}
                  sx={{
                    height: 4,
                    borderRadius: 2,
                    bgcolor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)',
                    '& .MuiLinearProgress-bar': {
                      bgcolor: stepColor,
                      borderRadius: 2,
                      ...(isFree && {
                        backgroundImage: 'linear-gradient(90deg, #A855F7 0%, #3B82F6 100%)',
                      }),
                    },
                  }}
                />
              </Box>

              {/* Bottom Row: Description & Execute Action */}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem', display: 'block' }}>
                    {isFree
                      ? 'Riding open market trend • Trailing SL protected'
                      : step.distancePoints > 0
                      ? `${step.distancePoints} pts remaining`
                      : 'Target reached!'}
                  </Typography>
                  {(() => {
                    const isForexOrMt5 =
                      metric.currency === 'USD' ||
                      (metric as any)?.isMt5 ||
                      (metric as any)?.assetClass === 'FOREX' ||
                      (metric as any)?.assetClass === 'COMMODITY' ||
                      (metric as any)?.symbol === 'XAUUSD' ||
                      step.plannedExitQty < 1 ||
                      resolvedLotSize < 1;

                    const isLotBased = !isForexOrMt5 && resolvedLotSize > 1;
                    let bookText: string;
                    if (isForexOrMt5) {
                      const lotStr = Number(step.plannedExitQty.toFixed(2));
                      bookText = `${lotStr} ${lotStr === 1 ? 'lot' : 'lots'}`;
                    } else if (isLotBased) {
                      const lotCount = step.plannedExitLots ?? Math.max(1, Math.round(step.plannedExitQty / resolvedLotSize));
                      bookText = `${lotCount} ${lotCount === 1 ? 'lot' : 'lots'} (${step.plannedExitQty} units)`;
                    } else {
                      bookText = `${step.plannedExitQty} units`;
                    }
                    return (
                      <Typography
                        variant="caption"
                        sx={{
                          fontSize: '0.62rem',
                          fontWeight: 600,
                          color: isDark ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.7)',
                        }}
                      >
                        Action: Book {bookText} & {step.suggestedStopLabel || `Trail SL to ${currSym}${step.suggestedStopLoss}`}
                      </Typography>
                    );
                  })()}
                </Box>

                <Button
                  size="small"
                  variant={isMet ? 'contained' : 'outlined'}
                  disabled={isExecuted}
                  startIcon={<FlashOnRoundedIcon sx={{ fontSize: '12px !important' }} />}
                  onClick={() => onExecuteStep(step)}
                  sx={{
                    height: 24,
                    px: 1,
                    fontSize: '0.65rem',
                    fontWeight: 800,
                    textTransform: 'none',
                    bgcolor: isExecuted ? 'transparent' : isMet ? '#10B981' : isFree ? alpha('#A855F7', 0.12) : 'transparent',
                    color: isExecuted ? 'text.disabled' : isMet ? '#FFFFFF' : stepColor,
                    borderColor: isExecuted ? 'rgba(255, 255, 255, 0.12)' : stepColor,
                    borderRadius: '4px',
                    boxShadow: 'none',
                    flexShrink: 0,
                    '&:hover': {
                      bgcolor: isExecuted ? 'transparent' : isMet ? '#059669' : alpha(stepColor, 0.2),
                      borderColor: stepColor,
                    },
                  }}
                >
                  {isExecuted ? 'Executed' : isFree ? 'Close Runner' : `Execute ${step.targetIndex === 3 ? 'Runner' : `T${step.targetIndex}`}`}
                </Button>
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
