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

    // 3. Fetch upcoming Gold catalysts for next 24 hours (safely wrapped)
    let goldEvents: IEconomicCalendarEvent[] = [];
    try {
      goldEvents = await EconomicCalendarService.getUpcomingGoldNews(now, 24);
    } catch (err: any) {
      console.error('[GoldNewsAlertWorker] Error fetching upcoming gold news:', err?.message || err);
    }

    if (!goldEvents || goldEvents.length === 0) {
      return { checkedUsers: activeUsers.length, alertsDispatched };
    }

    for (const user of activeUsers) {
      const watcherSettings = user.liveWatcherSettings;
      // Skip if user explicitly disabled gold news reminders
      if (watcherSettings?.telegramAlertEvents?.goldNewsReminder === false) {
        continue;
      }

      // Determine configured reminder lead times (in minutes)
      const leadTimes: number[] =
        Array.isArray(watcherSettings?.goldNewsLeadTimesMinutes) &&
        watcherSettings.goldNewsLeadTimesMinutes.length > 0
          ? watcherSettings.goldNewsLeadTimesMinutes
          : [watcherSettings?.goldNewsReminderMinutes || 15];

      for (const event of goldEvents) {
        const evDate = new Date(event.timestamp);
        const minutesUntil = Math.round((evDate.getTime() - nowMs) / 60000);

        // Check each user-configured reminder offset
        for (const targetLead of leadTimes) {
          // Trigger when event is within [targetLead - 2, targetLead] minutes away
          if (minutesUntil <= targetLead && minutesUntil >= Math.max(targetLead - 2, 0)) {
            const alertKey = `gold_lead:${user._id}:${event.id}:${targetLead}`;
            if (!this.sentAlertKeys.has(alertKey)) {
              this.sentAlertKeys.set(alertKey, nowMs);
              const sent = await TelegramAlertService.sendGoldNewsReminder(user, event, targetLead);
              if (sent) alertsDispatched++;
            }
          }
        }

        // Dedicated Blackout Warning (at 5 minutes before release)
        if (minutesUntil <= 5 && minutesUntil >= 0) {
          const blackoutKey = `gold_blackout:${user._id}:${event.id}`;
          if (!this.sentAlertKeys.has(blackoutKey)) {
            this.sentAlertKeys.set(blackoutKey, nowMs);
            const sent = await TelegramAlertService.sendGoldNewsReminder(
              user,
              event,
              Math.max(minutesUntil, 1)
            );
            if (sent) alertsDispatched++;
          }
        }

        // Dedicated 2-Minute Emergency Shield Warning (High Impact Releases)
        if (minutesUntil <= 2 && minutesUntil >= 0 && event.impact === 'HIGH') {
          const urgentKey = `gold_urgent_2m:${user._id}:${event.id}`;
          if (!this.sentAlertKeys.has(urgentKey)) {
            this.sentAlertKeys.set(urgentKey, nowMs);
            const sent = await TelegramAlertService.sendGoldNewsUrgentShield(user, event);
            if (sent) alertsDispatched++;
          }
        }

        // Post-Release Actual News Flash (when actual data is published)
        if (
          minutesUntil <= 0 &&
          minutesUntil >= -60 &&
          event.actual &&
          event.actual !== '—' &&
          watcherSettings?.telegramAlertEvents?.goldNewsResultAlert !== false
        ) {
          const resultKey = `gold_result:${user._id}:${event.id}`;
          if (!this.sentAlertKeys.has(resultKey)) {
            this.sentAlertKeys.set(resultKey, nowMs);
            const sent = await TelegramAlertService.sendGoldNewsResultAlert(user, event);
            if (sent) alertsDispatched++;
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

