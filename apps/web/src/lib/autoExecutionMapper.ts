import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type IAccountAutoExecutionProfile,
  type IAutoExecutionSimulationInput,
  type ILiveWatcherSettings,
} from '@tradevault/shared';

export type ExitStrategyMode =
  | 'SINGLE_TARGET'
  | 'LADDER_TARGET'
  | 'LADDER_RUNNER'
  | 'PURE_RUNNER';

export interface IExitStrategyModeMeta {
  id: ExitStrategyMode;
  title: string;
  shortTitle: string;
  tagline: string;
  example: string;
  accent: string;
}

export const EXIT_STRATEGY_MODES: IExitStrategyModeMeta[] = [
  {
    id: 'SINGLE_TARGET',
    title: 'Single Fixed Target',
    shortTitle: 'Fixed 1:X Target',
    tagline: 'Close 100% of position at one clean R:R target (e.g. 1:3, 1:5, 1:10). Optional Auto-BE or trailing stop.',
    example: '100% @ 1:5 RR',
    accent: '#10B981',
  },
  {
    id: 'LADDER_TARGET',
    title: 'Multi-Target Ladder + Cap',
    shortTitle: 'Ladder + Final Target',
    tagline: 'Scale out partials at T1 (and optional T2), then close the remaining balance at a fixed Final Target.',
    example: '50% @ 1R → 25% @ 2R → 25% @ 1:5',
    accent: '#3B82F6',
  },
  {
    id: 'LADDER_RUNNER',
    title: 'Partial Ladder + Free Runner',
    shortTitle: 'Ladder + Free Runner',
    tagline: 'Lock guaranteed profit at T1 (and optional T2), then let the remaining runner ride uncapped with trailing & giveback shields.',
    example: '50% @ 1R → 50% Free Runner',
    accent: '#8B5CF6',
  },
  {
    id: 'PURE_RUNNER',
    title: '100% Pure Free Runner',
    shortTitle: '100% Free Runner',
    tagline: 'Zero partial exits — 100% of your size rides the trend, managed strictly by Auto-BE, Dynamic Trail, and Giveback Radar.',
    example: '0% Partials · 100% Runner',
    accent: '#F59E0B',
  },
];

export interface IBlueprintStepChip {
  label: string;
  color: 'default' | 'primary' | 'secondary' | 'success' | 'warning' | 'info';
}

/**
 * Auto-detects the canonical Exit Strategy Mode from any live profile or merged settings object.
 */
export function detectExitStrategyMode(
  profile?: Partial<ILiveWatcherSettings> | Partial<IAccountAutoExecutionProfile> | null
): ExitStrategyMode {
  const t1Ratio = Number(profile?.t1ExitRatio ?? DEFAULT_LIVE_WATCHER_SETTINGS.t1ExitRatio);
  const isFreeRunner = profile?.isFreeRunner ?? DEFAULT_LIVE_WATCHER_SETTINGS.isFreeRunner;

  if (t1Ratio >= 0.99) {
    return 'SINGLE_TARGET';
  }
  if (t1Ratio <= 0.001) {
    return isFreeRunner ? 'PURE_RUNNER' : 'SINGLE_TARGET';
  }
  return isFreeRunner ? 'LADDER_RUNNER' : 'LADDER_TARGET';
}

/**
 * Produces clean, consistent target/runner fields when switching between the 4 visual Exit Strategy Modes.
 */
export function buildFieldsForExitMode(
  mode: ExitStrategyMode,
  current?: Partial<ILiveWatcherSettings> | Partial<IAccountAutoExecutionProfile>
): Partial<ILiveWatcherSettings> {
  const currT1R = Number(current?.t1MultipleR ?? 1.0);
  const currT3R = Number(current?.t3MultipleR ?? 5.0);

  if (mode === 'SINGLE_TARGET') {
    const targetR = currT1R >= 1.5 ? currT1R : currT3R >= 2 ? currT3R : 3.0;
    return {
      defaultTargetMode: 'T1_ONLY',
      t1MultipleR: targetR,
      t1ExitRatio: 1.0,
      t2Enabled: false,
      t2ExitRatio: 0,
      isFreeRunner: false,
      t3MultipleR: targetR,
    };
  }

  if (mode === 'PURE_RUNNER') {
    return {
      defaultTargetMode: 'T1_FREE_RUNNER',
      t1ExitRatio: 0,
      t2Enabled: false,
      t2ExitRatio: 0,
      isFreeRunner: true,
      dynamicTrailingEnabled: current?.dynamicTrailingEnabled ?? true,
    };
  }

  if (mode === 'LADDER_TARGET') {
    const prevT1Ratio = Number(current?.t1ExitRatio ?? 0.5);
    const safeT1Ratio = prevT1Ratio > 0.05 && prevT1Ratio < 0.95 ? prevT1Ratio : 0.5;
    const t2On = current?.t2Enabled ?? true;
    const prevT2Ratio = Number(current?.t2ExitRatio ?? 0.25);
    const safeT2Ratio = t2On ? Math.min(Math.max(0.05, prevT2Ratio || 0.25), Math.max(0.05, 0.95 - safeT1Ratio)) : 0;
    return {
      defaultTargetMode: 'CLASSIC_THREE',
      t1MultipleR: currT1R > 0 ? currT1R : 1.0,
      t1ExitRatio: safeT1Ratio,
      t2Enabled: t2On,
      t2MultipleR: Number(current?.t2MultipleR ?? 2.0),
      t2ExitRatio: safeT2Ratio,
      isFreeRunner: false,
      t3MultipleR: currT3R >= 2 ? currT3R : 5.0,
    };
  }

  // LADDER_RUNNER
  const prevT1Ratio = Number(current?.t1ExitRatio ?? 0.5);
  const safeT1Ratio = prevT1Ratio > 0.05 && prevT1Ratio < 0.95 ? prevT1Ratio : 0.5;
  const t2On = current?.t2Enabled ?? false;
  const prevT2Ratio = Number(current?.t2ExitRatio ?? 0.25);
  const safeT2Ratio = t2On ? Math.min(Math.max(0.05, prevT2Ratio || 0.25), Math.max(0.05, 0.95 - safeT1Ratio)) : 0;
  return {
    defaultTargetMode: t2On ? 'TWO_TARGETS_RUNNER' : 'T1_FREE_RUNNER',
    t1MultipleR: currT1R > 0 ? currT1R : 1.0,
    t1ExitRatio: safeT1Ratio,
    t2Enabled: t2On,
    t2MultipleR: Number(current?.t2MultipleR ?? 2.0),
    t2ExitRatio: safeT2Ratio,
    isFreeRunner: true,
  };
}

/**
 * Lossless canonical mapper: Rule Simulator input -> Live Auto-Execution payload
 * Used identically for both Global Live (`user.liveWatcherSettings`) and Per-Account Override (`account.autoExecutionProfile`).
 */
export function mapSimRulesToLivePayload(
  rules: IAutoExecutionSimulationInput,
  scenarioName: string,
  preserveAutoExecute?: boolean
): Partial<ILiveWatcherSettings> & Partial<IAccountAutoExecutionProfile> {
  const hasFinalTarget = Boolean(rules.finalTargetEnabled && (rules.finalTargetR ?? 0) > 0);
  const rawT1Ratio = Number(rules.t1ExitRatio ?? 0);
  const isFullFixedTarget = hasFinalTarget && rawT1Ratio <= 0.001;
  const isPureRunner = !hasFinalTarget && rawT1Ratio <= 0.001;

  const t2On = !isFullFixedTarget && !isPureRunner && Boolean(rules.t2Enabled) && Number(rules.t2ExitRatio ?? 0) > 0;
  const defaultTargetMode: ILiveWatcherSettings['defaultTargetMode'] = isFullFixedTarget
    ? 'T1_ONLY'
    : !hasFinalTarget
      ? t2On
        ? 'TWO_TARGETS_RUNNER'
        : 'T1_FREE_RUNNER'
      : 'CLASSIC_THREE';

  return {
    ...(preserveAutoExecute !== undefined ? { defaultAutoExecute: preserveAutoExecute } : {}),
    defaultTargetMode,
    autoBreakevenEnabled: Boolean(rules.autoBreakevenEnabled),
    autoBreakevenTriggerR: Number(rules.autoBreakevenTriggerR ?? 1.0),
    beCushionTicks: Number(rules.beCushionTicks ?? 2),
    t1MultipleR: isFullFixedTarget ? Number(rules.finalTargetR) : Number(rules.t1MultipleR ?? 1.0),
    t1ExitRatio: isFullFixedTarget ? 1.0 : isPureRunner ? 0 : rawT1Ratio,
    t1TrailingAction: (rules.t1MoveSlToBe ? 'TRUE_BE_WITH_FEES' : 'NONE') as
      | 'TRUE_BE_WITH_FEES'
      | 'NONE',
    t2Enabled: t2On,
    t2MultipleR: Number(rules.t2MultipleR ?? 2.0),
    t2ExitRatio: t2On ? Number(rules.t2ExitRatio ?? 0.25) : 0,
    isFreeRunner: !hasFinalTarget,
    t3MultipleR: hasFinalTarget ? Number(rules.finalTargetR) : 3.5,
    dynamicTrailingEnabled: Boolean(rules.dynamicTrailingEnabled),
    dynamicTriggerR: Number(rules.dynamicTriggerR ?? 1.5),
    dynamicTrailType: (rules.dynamicTrailType || 'STEP_R') as 'STEP_R' | 'HIGH_WATER_POINTS',
    dynamicStepR: Number(rules.dynamicStepR ?? 0.5),
    dynamicTrailPoints: Number(rules.dynamicTrailPoints ?? 15),
    givebackAutoExitEnabled: Boolean(rules.givebackAutoExitEnabled),
    givebackMinPeakR: Number(rules.givebackMinPeakR ?? 1.5),
    givebackMaxPercent: Number(rules.givebackMaxPercent ?? 35),
    stagnationAutoExitEnabled: Boolean(rules.stagnationAutoExitEnabled),
    stagnationMinutes: Number(rules.stagnationMinutes ?? 45),
    stagnationMaxMoveR: Number(rules.stagnationMaxMoveR ?? 0.3),
    appliedScenarioName: scenarioName,
    appliedAt: new Date().toISOString(),
  };
}

/**
 * Lossless canonical reverse mapper: Live Auto-Execution profile -> Rule Simulator form inputs
 */
export function mapLiveProfileToSimRules(
  profile?: Partial<ILiveWatcherSettings> | Partial<IAccountAutoExecutionProfile> | null
): IAutoExecutionSimulationInput {
  const s = { ...DEFAULT_LIVE_WATCHER_SETTINGS, ...(profile || {}) };
  const mode = detectExitStrategyMode(s);

  const isSingleTarget = mode === 'SINGLE_TARGET';
  const isPureRunner = mode === 'PURE_RUNNER';
  const hasFinalTarget = mode === 'SINGLE_TARGET' || mode === 'LADDER_TARGET';

  return {
    autoBreakevenEnabled: Boolean(s.autoBreakevenEnabled),
    autoBreakevenTriggerR: Number(s.autoBreakevenTriggerR ?? 1.0),
    beCushionTicks: Number(s.beCushionTicks ?? 2),
    t1MultipleR: isSingleTarget ? 1.0 : Number(s.t1MultipleR ?? 1.0),
    t1ExitRatio: isSingleTarget || isPureRunner ? 0 : Number(s.t1ExitRatio ?? 0.5),
    t1MoveSlToBe: s.t1TrailingAction !== 'NONE',
    t2Enabled: isSingleTarget || isPureRunner ? false : Boolean(s.t2Enabled),
    t2MultipleR: Number(s.t2MultipleR ?? 2.0),
    t2ExitRatio: isSingleTarget || isPureRunner ? 0 : Number(s.t2ExitRatio ?? 0.25),
    finalTargetEnabled: hasFinalTarget,
    finalTargetR: isSingleTarget
      ? Number(s.t1MultipleR ?? s.t3MultipleR ?? 3.0)
      : Number(s.t3MultipleR ?? 5.0),
    dynamicTrailingEnabled: Boolean(s.dynamicTrailingEnabled),
    dynamicTriggerR: Number(s.dynamicTriggerR ?? 1.5),
    dynamicTrailType: s.dynamicTrailType === 'HIGH_WATER_POINTS' ? 'HIGH_WATER_POINTS' : 'STEP_R',
    dynamicStepR: Number(s.dynamicStepR ?? 0.5),
    dynamicTrailPoints: Number(s.dynamicTrailPoints ?? 15),
    givebackAutoExitEnabled: Boolean(s.givebackAutoExitEnabled),
    givebackMinPeakR: Number(s.givebackMinPeakR ?? 1.5),
    givebackMaxPercent: Number(s.givebackMaxPercent ?? 35),
    stagnationAutoExitEnabled: Boolean(s.stagnationAutoExitEnabled),
    stagnationMinutes: Number(s.stagnationMinutes ?? 45),
    stagnationMaxMoveR: Number(s.stagnationMaxMoveR ?? 0.3),
  };
}

/**
 * Generates visual pipeline chips for the Live Rule Blueprint bar.
 */
export function buildBlueprintChips(
  p?: Partial<ILiveWatcherSettings> | Partial<IAccountAutoExecutionProfile> | null
): IBlueprintStepChip[] {
  if (!p) return [{ label: 'No active rules', color: 'default' }];
  const chips: IBlueprintStepChip[] = [];

  if (p.nakedSlAutoRescueEnabled) {
    const slMode = p.nakedSlMode || 'HYBRID_ADAPTIVE';
    const modeShort =
      slMode === 'HYBRID_ADAPTIVE'
        ? 'Hybrid Adaptive'
        : slMode === 'ATR_VOLATILITY'
        ? `ATR ${p.nakedSlAtrMultiplier ?? 1.5}x`
        : slMode === 'HISTORICAL_MAE'
        ? `Win-MAE P${p.nakedSlMaePercentile ?? 80}`
        : slMode === 'FIXED_POINTS'
        ? `${p.nakedSlDefaultPoints ?? 25} pts`
        : `${p.nakedSlRiskPercent ?? 1}% Risk`;
    const graceLabel = (p.nakedSlGraceSeconds ?? 0) === 0 ? 'Instant' : `${p.nakedSlGraceSeconds}s`;
    chips.push({ label: `🛡️ Auto-SL: ${modeShort} (${graceLabel})`, color: 'warning' });
  }

  if (p.autoBreakevenEnabled) {
    chips.push({ label: `🛡️ Auto-BE @ ${p.autoBreakevenTriggerR ?? 1}R`, color: 'info' });
  }

  const mode = detectExitStrategyMode(p);
  const t1Ratio = Number(p.t1ExitRatio ?? 0);
  const t2Ratio = p.t2Enabled ? Number(p.t2ExitRatio ?? 0) : 0;
  const runnerPct = Math.max(0, Math.round((1 - t1Ratio - t2Ratio) * 100));

  if (mode === 'SINGLE_TARGET') {
    chips.push({ label: `🎯 Full Exit 100% @ 1:${p.t1MultipleR ?? p.t3MultipleR ?? 3}`, color: 'success' });
  } else if (mode === 'PURE_RUNNER') {
    chips.push({ label: '🏄 100% Pure Free Runner', color: 'warning' });
  } else {
    if (t1Ratio > 0 && p.t1MultipleR) {
      chips.push({
        label: `🎯 T1 ${Math.round(t1Ratio * 100)}% @ ${p.t1MultipleR}R${p.t1TrailingAction && p.t1TrailingAction !== 'NONE' ? ' → BE' : ''}`,
        color: 'primary',
      });
    }
    if (p.t2Enabled && t2Ratio > 0 && p.t2MultipleR) {
      chips.push({
        label: `🎯 T2 ${Math.round(t2Ratio * 100)}% @ ${p.t2MultipleR}R`,
        color: 'secondary',
      });
    }
    if (runnerPct > 0) {
      if (mode === 'LADDER_TARGET' && p.t3MultipleR) {
        chips.push({ label: `🏁 Final ${runnerPct}% @ 1:${p.t3MultipleR}`, color: 'success' });
      } else {
        chips.push({ label: `🚀 Runner ${runnerPct}% (Uncapped)`, color: 'warning' });
      }
    }
  }

  if (p.dynamicTrailingEnabled) {
    chips.push({
      label: `⚡ Trail ${p.dynamicTrailType === 'HIGH_WATER_POINTS' ? `${p.dynamicTrailPoints ?? 15}pts` : `${p.dynamicStepR ?? 0.5}R`} @ ${p.dynamicTriggerR ?? 1.5}R`,
      color: 'info',
    });
  }
  if (p.givebackAutoExitEnabled) {
    chips.push({
      label: `📉 Giveback ≤${p.givebackMaxPercent ?? 35}% (${p.givebackMinPeakR ?? 1.5}R+)`,
      color: 'warning',
    });
  }
  if (p.stagnationAutoExitEnabled) {
    chips.push({
      label: `⏱️ Stag ${p.stagnationMinutes ?? 45}m (±${p.stagnationMaxMoveR ?? 0.3}R)`,
      color: 'default',
    });
  }

  return chips.length > 0 ? chips : [{ label: 'All automated exit rules OFF', color: 'default' }];
}

/**
 * Concise single-line summary string for banners & toasts.
 */
export function summarizeLiveProfile(
  p?: Partial<ILiveWatcherSettings> | Partial<IAccountAutoExecutionProfile> | null
): string {
  return buildBlueprintChips(p)
    .map((c) => c.label.replace(/^[^\w]+/, '').trim())
    .join(' · ');
}
