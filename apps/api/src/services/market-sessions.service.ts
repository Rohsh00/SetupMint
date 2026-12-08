/**
 * SetupMint — Future-Proof, DST-Aware Global Market Session Schedule Service
 *
 * Anchors every global trading session to its official exchange IANA timezone
 * wall clock (Europe/London, America/New_York, Asia/Tokyo, Asia/Kolkata) using
 * Node's built-in IANA tzdata (`Intl.DateTimeFormat`).
 *
 * Automatically handles:
 *  - UK GMT (UTC+0, Winter) <-> BST (UTC+1, Summer)
 *  - US EST (UTC-5, Winter) <-> EDT (UTC-4, Summer)
 *  - March & November 2–3 week US/UK DST transition gaps
 *  - Non-DST Asian exchanges (JST UTC+9, IST UTC+5:30)
 *  - Midnight UTC wraparounds & exchange-local weekday boundaries
 */

export type MarketSessionId =
  | 'ASIAN_OPEN'
  | 'NSE_OPEN'
  | 'LONDON_OPEN'
  | 'NY_OPEN'
  | 'LONDON_FIX';

export interface MarketSessionDefinition {
  id: MarketSessionId;
  flag: string;
  baseName: string;
  radarName: string;
  timeZone: string;
  openHour: number;
  openMinute: number;
  closeHour: number;
  closeMinute: number;
  description: string;
  radarDesc: string;
  keyFocus: string;
  isPointWindow?: boolean;
}

export interface ResolvedMarketSession {
  id: MarketSessionId;
  baseName: string;
  radarName: string;
  timeZone: string;
  exchangeDateStr: string;
  isWeekday: boolean;
  observesDst: boolean;
  isDst: boolean;
  tzAbbr: string;
  seasonTag: string | null; // e.g. 'BST Summer' | 'GMT Winter' | 'EDT Summer' | 'EST Winter'
  openUtc: Date;
  closeUtc: Date;
  openUtcStr: string; // e.g. '07:00 UTC'
  closeUtcStr: string; // e.g. '15:30 UTC'
  openDisplayStr: string; // e.g. '12:30 IST'
  closeDisplayStr: string; // e.g. '21:00 IST'
  displayName: string; // e.g. '🇬🇧 London Open (07:00 UTC / 12:30 IST • BST Summer)'
  hoursLabel: string; // e.g. '07:00 - 15:30 UTC (12:30 - 21:00 IST • BST)'
  isActiveNow: boolean;
  isOpenTransitionWindow: boolean;
  description: string;
  radarDesc: string;
  keyFocus: string;
}

export interface DstRegimeSummary {
  ukAbbr: string;
  ukIsDst: boolean;
  ukLabel: string;
  usAbbr: string;
  usIsDst: boolean;
  usLabel: string;
  summaryLine: string;
}

export const MARKET_SESSION_DEFINITIONS: MarketSessionDefinition[] = [
  {
    id: 'ASIAN_OPEN',
    flag: '🇯🇵',
    baseName: 'Tokyo / Asian Session Open',
    radarName: '🇯🇵 Tokyo / Asian Session',
    timeZone: 'Asia/Tokyo',
    openHour: 9,
    openMinute: 0, // 09:00 JST = 00:00 UTC / 05:30 IST year-round
    closeHour: 18,
    closeMinute: 0, // 18:00 JST = 09:00 UTC / 14:30 IST
    description:
      'Asian trading session commences. Lower volatility, baseline range establishment, liquidity building ahead of European open.',
    radarDesc: 'Base range formation & liquidity accumulation',
    keyFocus: 'Initial daily range formation; respect Asian session high/low boundaries.',
  },
  {
    id: 'NSE_OPEN',
    flag: '🇮🇳',
    baseName: 'Indian Market Open',
    radarName: '🇮🇳 Indian Market (NSE)',
    timeZone: 'Asia/Kolkata',
    openHour: 9,
    openMinute: 15, // 09:15 IST = 03:45 UTC year-round
    closeHour: 15,
    closeMinute: 30, // 15:30 IST = 10:00 UTC
    description:
      'NSE equity and commodities cash market open. High opening tick volume across Indian indices and MCX.',
    radarDesc: 'Indian equities, indices & MCX opening range',
    keyFocus:
      'Opening gap fill dynamics, opening range breakout (ORB), and high volatility at 09:15 - 09:30 IST.',
  },
  {
    id: 'LONDON_OPEN',
    flag: '🇬🇧',
    baseName: 'London Open',
    radarName: '🇬🇧 London Session',
    timeZone: 'Europe/London',
    openHour: 8,
    openMinute: 0, // 08:00 London (08:00 UTC GMT / 07:00 UTC BST)
    closeHour: 16,
    closeMinute: 30, // 16:30 London (16:30 UTC GMT / 15:30 UTC BST)
    description:
      'Major European liquidity injection. Watch for breakout expansions, institutional retests, and initial direction setting.',
    radarDesc: 'Peak European liquidity, breakout expansions & initial trend',
    keyFocus: 'High volume surge; false breakout traps common at session open.',
  },
  {
    id: 'NY_OPEN',
    flag: '🇺🇸',
    baseName: 'New York Open',
    radarName: '🇺🇸 New York Session',
    timeZone: 'America/New_York',
    openHour: 8,
    openMinute: 30, // 08:30 NY COMEX/Macro Open (13:30 UTC EST / 12:30 UTC EDT)
    closeHour: 16,
    closeMinute: 0, // 16:00 NY Cash Close (21:00 UTC EST / 20:00 UTC EDT)
    description:
      'US equity and commodity cash open. Peak volatility window for XAUUSD with highest daily volume and trend acceleration.',
    radarDesc: 'Peak Gold volume, US equity cash open, highest volatility',
    keyFocus: 'Aggressive trending moves and rapid stop sweeps.',
  },
  {
    id: 'LONDON_FIX',
    flag: '🇬🇧',
    baseName: 'London PM Gold Fix',
    radarName: '🇬🇧 London PM Gold Fix',
    timeZone: 'Europe/London',
    openHour: 15,
    openMinute: 0, // 15:00 London LBMA PM Benchmark (15:00 UTC GMT / 14:00 UTC BST)
    closeHour: 15,
    closeMinute: 30,
    description:
      'Global benchmark pricing window by bullion banks. Large institutional order balancing occurs now.',
    radarDesc: 'Bullion bank institutional benchmark pricing window',
    keyFocus: 'Sharp mean-reversion spikes and sudden liquidity withdrawals.',
    isPointWindow: true,
  },
];

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string; // 'Mon' | 'Tue' | ... | 'Sun'
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const rawHour = Number(map.hour || 0);
  return {
    year: Number(map.year || 1970),
    month: Number(map.month || 1),
    day: Number(map.day || 1),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute || 0),
    second: Number(map.second || 0),
    weekday: map.weekday || 'Mon',
  };
}

/**
 * Returns the timezone offset in minutes relative to UTC for `date` in `timeZone`.
 * Positive = ahead of UTC (e.g., IST = +330, BST = +60, JST = +540);
 * Negative = behind UTC (e.g., EST = -300, EDT = -240).
 */
export function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const realUtcMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds()
  );
  return Math.round((asUtcMs - realUtcMs) / 60000);
}

/**
 * Converts a local wall-clock time (year, month, day, hour, minute) in an IANA `timeZone`
 * to its exact UTC `Date` using a 2-pass offset refinement (accurate across DST boundaries).
 */
export function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offset1 = getTimeZoneOffsetMinutes(new Date(naiveUtcMs), timeZone);
  const pass1Ms = naiveUtcMs - offset1 * 60000;
  const offset2 = getTimeZoneOffsetMinutes(new Date(pass1Ms), timeZone);
  const exactMs = offset2 !== offset1 ? naiveUtcMs - offset2 * 60000 : pass1Ms;
  return new Date(exactMs);
}

function resolveDstInfo(date: Date, timeZone: string): { observesDst: boolean; isDst: boolean; abbr: string } {
  const year = date.getUTCFullYear();
  const janOffset = getTimeZoneOffsetMinutes(new Date(Date.UTC(year, 0, 15, 12, 0)), timeZone);
  const julOffset = getTimeZoneOffsetMinutes(new Date(Date.UTC(year, 6, 15, 12, 0)), timeZone);
  const currentOffset = getTimeZoneOffsetMinutes(date, timeZone);

  const observesDst = janOffset !== julOffset;
  const standardOffset = Math.min(janOffset, julOffset);
  const isDst = observesDst && currentOffset > standardOffset;

  // Deterministic canonical abbreviations for primary financial hubs
  let abbr = '';
  if (timeZone === 'Europe/London') {
    abbr = isDst ? 'BST' : 'GMT';
  } else if (timeZone === 'America/New_York') {
    abbr = isDst ? 'EDT' : 'EST';
  } else if (timeZone === 'Asia/Kolkata') {
    abbr = 'IST';
  } else if (timeZone === 'Asia/Tokyo') {
    abbr = 'JST';
  } else {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        timeZoneName: 'short',
      }).formatToParts(date);
      abbr = parts.find((p) => p.type === 'timeZoneName')?.value || timeZone;
    } catch {
      abbr = 'UTC';
    }
  }

  return { observesDst, isDst, abbr };
}

function isValidTimeZone(tz?: string): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function formatHHMM(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

function getShortTzLabel(date: Date, timeZone: string): string {
  return resolveDstInfo(date, timeZone).abbr;
}

export class MarketSessionsService {
  /**
   * Returns a human-readable summary of the currently active UK & US DST regimes.
   */
  static getDstRegimeSummary(now: Date = new Date()): DstRegimeSummary {
    const uk = resolveDstInfo(now, 'Europe/London');
    const us = resolveDstInfo(now, 'America/New_York');

    const ukLabel = uk.isDst ? 'UK BST (Summer, UTC+1)' : 'UK GMT (Winter, UTC+0)';
    const usLabel = us.isDst ? 'US EDT (Summer, UTC-4)' : 'US EST (Winter, UTC-5)';

    return {
      ukAbbr: uk.abbr,
      ukIsDst: uk.isDst,
      ukLabel,
      usAbbr: us.abbr,
      usIsDst: us.isDst,
      usLabel,
      summaryLine: `${ukLabel} • ${usLabel}`,
    };
  }

  /**
   * Resolves all global market sessions for a given instant `now` and optional user display timezone.
   * Defaults to 'Asia/Kolkata' (IST) if userTimeZone is unset or invalid.
   */
  static getSessionsForDate(
    now: Date = new Date(),
    userTimeZone?: string,
    transitionToleranceMinutes = 2
  ): ResolvedMarketSession[] {
    const displayTz = isValidTimeZone(userTimeZone) ? userTimeZone : 'Asia/Kolkata';

    return MARKET_SESSION_DEFINITIONS.map((def) =>
      this.resolveSession(def, now, displayTz, transitionToleranceMinutes)
    );
  }

  static getSessionById(
    id: MarketSessionId,
    now: Date = new Date(),
    userTimeZone?: string,
    transitionToleranceMinutes = 2
  ): ResolvedMarketSession {
    const def = MARKET_SESSION_DEFINITIONS.find((s) => s.id === id) || MARKET_SESSION_DEFINITIONS[2];
    const displayTz = isValidTimeZone(userTimeZone) ? userTimeZone : 'Asia/Kolkata';
    return this.resolveSession(def, now, displayTz, transitionToleranceMinutes);
  }

  private static resolveSession(
    def: MarketSessionDefinition,
    now: Date,
    displayTz: string,
    transitionToleranceMinutes: number
  ): ResolvedMarketSession {
    const localNow = getZonedParts(now, def.timeZone);
    const isWeekday = localNow.weekday !== 'Sat' && localNow.weekday !== 'Sun';
    const exchangeDateStr = `${localNow.year}-${String(localNow.month).padStart(2, '0')}-${String(
      localNow.day
    ).padStart(2, '0')}`;

    const openUtc = zonedWallClockToUtc(
      localNow.year,
      localNow.month,
      localNow.day,
      def.openHour,
      def.openMinute,
      def.timeZone
    );
    let closeUtc = zonedWallClockToUtc(
      localNow.year,
      localNow.month,
      localNow.day,
      def.closeHour,
      def.closeMinute,
      def.timeZone
    );
    if (closeUtc.getTime() <= openUtc.getTime()) {
      closeUtc = new Date(closeUtc.getTime() + 24 * 60 * 60 * 1000);
    }

    const dstInfo = resolveDstInfo(openUtc, def.timeZone);
    const seasonTag = dstInfo.observesDst
      ? `${dstInfo.abbr} ${dstInfo.isDst ? 'Summer' : 'Winter'}`
      : null;

    const openUtcHHMM = formatHHMM(openUtc, 'UTC');
    const closeUtcHHMM = formatHHMM(closeUtc, 'UTC');
    const displayAbbr = getShortTzLabel(openUtc, displayTz);
    const openDisplayHHMM = formatHHMM(openUtc, displayTz);
    const closeDisplayHHMM = formatHHMM(closeUtc, displayTz);

    const openUtcStr = `${openUtcHHMM} UTC`;
    const closeUtcStr = `${closeUtcHHMM} UTC`;
    const openDisplayStr = `${openDisplayHHMM} ${displayAbbr}`;
    const closeDisplayStr = `${closeDisplayHHMM} ${displayAbbr}`;

    const timeBracket =
      displayTz === 'UTC'
        ? `${openUtcStr}${seasonTag ? ` • ${seasonTag}` : ''}`
        : `${openUtcStr} / ${openDisplayStr}${seasonTag ? ` • ${seasonTag}` : ''}`;

    const displayName = `${def.flag} ${def.baseName} (${timeBracket})`;

    const hoursLabel = def.isPointWindow
      ? displayTz === 'UTC'
        ? `${openUtcStr}${seasonTag ? ` (${dstInfo.abbr})` : ''}`
        : `${openUtcStr} (${openDisplayStr}${seasonTag ? ` • ${dstInfo.abbr}` : ''})`
      : displayTz === 'UTC'
      ? `${openUtcHHMM} - ${closeUtcHHMM} UTC${seasonTag ? ` (${dstInfo.abbr})` : ''}`
      : `${openUtcHHMM} - ${closeUtcHHMM} UTC (${openDisplayHHMM} - ${closeDisplayHHMM} ${displayAbbr}${
          seasonTag ? ` • ${dstInfo.abbr}` : ''
        })`;

    const nowMs = now.getTime();
    const isActiveNow = isWeekday && nowMs >= openUtc.getTime() && nowMs < closeUtc.getTime();
    const isOpenTransitionWindow =
      isWeekday && Math.abs(nowMs - openUtc.getTime()) <= transitionToleranceMinutes * 60 * 1000;

    return {
      id: def.id,
      baseName: def.baseName,
      radarName: def.radarName,
      timeZone: def.timeZone,
      exchangeDateStr,
      isWeekday,
      observesDst: dstInfo.observesDst,
      isDst: dstInfo.isDst,
      tzAbbr: dstInfo.abbr,
      seasonTag,
      openUtc,
      closeUtc,
      openUtcStr,
      closeUtcStr,
      openDisplayStr,
      closeDisplayStr,
      displayName,
      hoursLabel,
      isActiveNow,
      isOpenTransitionWindow,
      description: def.description,
      radarDesc: def.radarDesc,
      keyFocus: def.keyFocus,
    };
  }
}
