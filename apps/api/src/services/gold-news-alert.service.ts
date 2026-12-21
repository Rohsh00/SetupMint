import { User } from '../db/models/index.js';
import { EconomicCalendarService, IEconomicCalendarEvent } from './economic-calendar.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';
import { MarketSessionsService } from './market-sessions.service.js';

/**
 * GoldNewsAlertWorker
 *
 * Background automation daemon that continuously monitors upcoming US and global macroeconomic
 * news releases that move Gold (XAUUSD), and dispatches customized Telegram alerts at user-defined
 * lead times (e.g. 15m, 30m, 60m before release).
 */
export class GoldNewsAlertWorker {
  private static isRunning = false;
  private static cycleInFlight = false;
  private static timer: NodeJS.Timeout | null = null;
  private static sentAlertKeys = new Map<string, number>();
  private static readonly KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

  /**
   * Starts the background monitoring loop. Runs every intervalMs.
   */
  static start(intervalMs = 30000): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log('[GoldNewsAlertWorker] Background Gold (XAUUSD) news reminder daemon started.');

    // Run first cycle shortly after boot
    setTimeout(() => {
      this.runCycle().catch((err) => {
        console.error('[GoldNewsAlertWorker] Error in initial cycle:', err.message);
      });
    }, 3000);

    this.timer = setInterval(async () => {
      try {
        await this.runCycle();
      } catch (err: any) {
        console.error('[GoldNewsAlertWorker] Error in news reminder cycle:', err.message);
      }
    }, intervalMs);
  }

  /**
   * Stops the background monitoring loop.
   */
  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
    console.log('[GoldNewsAlertWorker] News reminder daemon stopped.');
  }

  /**
   * Evaluates all upcoming Gold news events and market session transitions,
   * dispatching alerts for matching users.
   */
  static async runCycle(now: Date = new Date()): Promise<{ checkedUsers: number; alertsDispatched: number }> {
    if (this.cycleInFlight) {
      return { checkedUsers: 0, alertsDispatched: 0 };
    }
    this.cycleInFlight = true;
    try {
      return await this.runCycleInternal(now);
    } finally {
      this.cycleInFlight = false;
    }
  }

  private static async runCycleInternal(now: Date): Promise<{ checkedUsers: number; alertsDispatched: number }> {
    this.pruneOldKeys(now.getTime());

    // 1. Find all active users with Telegram alerts enabled
    const activeUsers = await User.find({
      'liveWatcherSettings.telegramAlertsEnabled': true,
      'liveWatcherSettings.telegramBotToken': { $exists: true, $ne: null },
      'liveWatcherSettings.telegramChatId': { $exists: true, $ne: null },
    }).lean();

    if (!activeUsers || activeUsers.length === 0) {
      return { checkedUsers: 0, alertsDispatched: 0 };
    }

    let alertsDispatched = 0;
    const nowMs = now.getTime();

    // 2. ALWAYS evaluate major market session transitions independently of economic news calendar!
    try {
      const sessionAlerts = await this.checkGoldSessionTransitions(activeUsers, now);
      alertsDispatched += sessionAlerts;
    } catch (err: any) {
      console.error('[GoldNewsAlertWorker] Error evaluating market session transitions:', err?.message || err);
    }

    // 3. Fetch upcoming Gold + Energy (Crude Oil & Natural Gas) catalysts for next 24 hours
    let allCatalystEvents: IEconomicCalendarEvent[] = [];
    try {
      const [goldEvents, energyEvents] = await Promise.all([
        EconomicCalendarService.getUpcomingGoldNews(now, 24),
        EconomicCalendarService.getUpcomingEnergyNews(now, 24),
      ]);
      const byId = new Map<string, IEconomicCalendarEvent>();
      for (const ev of [...goldEvents, ...energyEvents]) {
        byId.set(ev.id, ev);
      }
      allCatalystEvents = Array.from(byId.values());
    } catch (err: any) {
      console.error('[GoldNewsAlertWorker] Error fetching upcoming catalyst news:', err?.message || err);
    }

    if (!allCatalystEvents || allCatalystEvents.length === 0) {
      return { checkedUsers: activeUsers.length, alertsDispatched };
    }

    // Group simultaneous releases by (category, minute slot) so Crude Oil / Natural Gas / Gold
    // never mix into each other's headers and each release cluster sends ONE consolidated alert per lead-time.
    const eventsByBucket = new Map<string, { category: 'GOLD' | 'CRUDE_OIL' | 'NATURAL_GAS'; slotMs: number; events: IEconomicCalendarEvent[] }>();
    for (const event of allCatalystEvents) {
      const evMs = new Date(event.timestamp).getTime();
      if (!Number.isFinite(evMs)) continue;
      const slotMs = Math.floor(evMs / 60000) * 60000;
      const category: 'GOLD' | 'CRUDE_OIL' | 'NATURAL_GAS' =
        event.category || (event.isNaturalGasMover ? 'NATURAL_GAS' : event.isCrudeOilMover ? 'CRUDE_OIL' : 'GOLD');
      const bucketKey = `${category}:${slotMs}`;
      const existing = eventsByBucket.get(bucketKey);
      if (existing) {
        existing.events.push(event);
      } else {
        eventsByBucket.set(bucketKey, { category, slotMs, events: [event] });
      }
    }

    for (const user of activeUsers) {
      const watcherSettings = user.liveWatcherSettings;
      const goldEnabled = watcherSettings?.telegramAlertEvents?.goldNewsReminder !== false;
      const energyEnabled = watcherSettings?.telegramAlertEvents?.energyNewsReminder !== false;
      if (!goldEnabled && !energyEnabled) {
        continue;
      }

      // Determine configured reminder lead times (deduplicated, descending)
      const rawLeadTimes: number[] =
        Array.isArray(watcherSettings?.goldNewsLeadTimesMinutes) &&
        watcherSettings.goldNewsLeadTimesMinutes.length > 0
          ? watcherSettings.goldNewsLeadTimesMinutes
          : [watcherSettings?.goldNewsReminderMinutes || 15];
      const leadTimes = Array.from(
        new Set(rawLeadTimes.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))
      ).sort((a, b) => b - a);
      const hasImminentLeadConfigured = leadTimes.some((n) => n <= 5);

      for (const { category, slotMs, events: slotEvents } of eventsByBucket.values()) {
        const isEnergy = category === 'CRUDE_OIL' || category === 'NATURAL_GAS';
        if (isEnergy && !energyEnabled) continue;
        if (!isEnergy && !goldEnabled) continue;

        const eligibleSlotEvents =
          watcherSettings?.goldNewsImpactFilter === 'HIGH_IMPACT_ONLY'
            ? slotEvents.filter((e) => e.impact === 'HIGH')
            : slotEvents;
        if (eligibleSlotEvents.length === 0) continue;

        const primaryEvent =
          eligibleSlotEvents.find((e) => e.impact === 'HIGH') || eligibleSlotEvents[0];
        const minutesUntil = Math.round((slotMs - nowMs) / 60000);

        // Check each user-configured reminder offset (1 consolidated alert per release slot per lead time)
        for (const targetLead of leadTimes) {
          // Trigger when release slot is within [targetLead - 2, targetLead] minutes away
          if (minutesUntil <= targetLead && minutesUntil >= Math.max(targetLead - 2, 0)) {
            const alertKey = `news_lead:${category}:${user._id}:${slotMs}:${targetLead}`;
            if (!this.sentAlertKeys.has(alertKey)) {
              this.sentAlertKeys.set(alertKey, nowMs);
              // Prevent the dedicated 5m blackout alert from double-firing if this lead time is already <= 5m
              if (targetLead <= 5) {
                this.sentAlertKeys.set(`news_blackout:${category}:${user._id}:${slotMs}`, nowMs);
              }
              const sent = await TelegramAlertService.sendGoldNewsReminder(
                user,
                primaryEvent,
                targetLead,
                eligibleSlotEvents
              );
              if (sent) alertsDispatched++;
            }
          }
        }

        // Dedicated Blackout Warning (at 5 minutes before release) — ONLY if user did not already configure a <=5m lead time
        if (!hasImminentLeadConfigured && minutesUntil <= 5 && minutesUntil >= 0) {
          const blackoutKey = `news_blackout:${category}:${user._id}:${slotMs}`;
          if (!this.sentAlertKeys.has(blackoutKey)) {
            this.sentAlertKeys.set(blackoutKey, nowMs);
            const sent = await TelegramAlertService.sendGoldNewsReminder(
              user,
              primaryEvent,
              Math.max(minutesUntil, 1),
              eligibleSlotEvents
            );
            if (sent) alertsDispatched++;
          }
        }

        // Dedicated 2-Minute Emergency Shield Warning (1 consolidated alert per High Impact release slot)
        const highImpactSlotEvents = eligibleSlotEvents.filter((e) => e.impact === 'HIGH');
        if (minutesUntil <= 2 && minutesUntil >= 0 && highImpactSlotEvents.length > 0) {
          const urgentKey = `news_urgent_2m:${category}:${user._id}:${slotMs}`;
          if (!this.sentAlertKeys.has(urgentKey)) {
            this.sentAlertKeys.set(urgentKey, nowMs);
            const sent = await TelegramAlertService.sendGoldNewsUrgentShield(
              user,
              highImpactSlotEvents[0],
              highImpactSlotEvents
            );
            if (sent) alertsDispatched++;
          }
        }

        // Post-Release Actual News Flash (per individual event as each actual number publishes)
        for (const event of eligibleSlotEvents) {
          if (
            minutesUntil <= 0 &&
            minutesUntil >= -60 &&
            event.actual &&
            event.actual !== '—' &&
            watcherSettings?.telegramAlertEvents?.goldNewsResultAlert !== false
          ) {
            const resultKey = `news_result:${user._id}:${event.id}`;
            if (!this.sentAlertKeys.has(resultKey)) {
              this.sentAlertKeys.set(resultKey, nowMs);
              const sent = await TelegramAlertService.sendGoldNewsResultAlert(user, event);
              if (sent) alertsDispatched++;
            }
          }
        }
      }
    }

    return { checkedUsers: activeUsers.length, alertsDispatched };
  }

  /**
   * Checks for major global market session transitions using IANA exchange-local
   * wall clocks (auto-adjusting for UK GMT/BST & US EST/EDT DST) and dispatches timely alerts.
   */
  static async checkGoldSessionTransitions(activeUsers: any[], now: Date): Promise<number> {
    const baseSessions = MarketSessionsService.getSessionsForDate(now, 'Asia/Kolkata', 2);
    const triggeringSessions = baseSessions.filter((s) => s.isOpenTransitionWindow);
    if (triggeringSessions.length === 0) return 0;

    let alertsSent = 0;

    for (const session of triggeringSessions) {
      for (const user of activeUsers) {
        const watcherSettings = user.liveWatcherSettings;
        if (watcherSettings?.telegramAlertEvents?.sessionTransition === false) {
          continue;
        }
        const key = `session:${user._id}:${session.id}:${session.exchangeDateStr}`;
        if (!this.sentAlertKeys.has(key)) {
          this.sentAlertKeys.set(key, now.getTime());
          try {
            const userTz = user.aiSettings?.userTimezone || 'Asia/Kolkata';
            const userSession =
              userTz === 'Asia/Kolkata'
                ? session
                : MarketSessionsService.getSessionById(session.id, now, userTz, 2);

            await TelegramAlertService.sendGoldSessionAlert(
              user,
              userSession.displayName,
              userSession.description,
              userSession.keyFocus
            );
            alertsSent++;
          } catch (err: any) {
            console.error(
              `[GoldNewsAlertWorker] Failed to dispatch session alert (${session.id}) to user ${user._id}:`,
              err?.message || err
            );
          }
        }
      }
    }

    return alertsSent;
  }

  /**
   * Resets internal sent state (useful for test suites).
   */
  static resetState(): void {
    this.sentAlertKeys.clear();
  }

  /**
   * Automatically clears cached deduplication keys older than KEY_TTL_MS.
   */
  private static pruneOldKeys(nowMs: number): void {
    if (this.sentAlertKeys.size > 2000) {
      for (const [key, sentAt] of this.sentAlertKeys.entries()) {
        if (nowMs - sentAt > this.KEY_TTL_MS) {
          this.sentAlertKeys.delete(key);
        }
      }
    }
  }
}

