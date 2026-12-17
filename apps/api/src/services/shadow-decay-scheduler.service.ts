import { User } from '../db/models/index.js';
import { AutoExecutionIntelligenceService } from './auto-execution-intelligence.service.js';

/**
 * ShadowAndDecaySchedulerWorker
 *
 * Runs every 6 hours in the background to:
 * 1) Send a one-time Telegram Graduation Alert whenever an active Shadow-Test completes
 *    its 7-day window (daysRemaining === 0) OR proves forward edge across 5+ live trades.
 * 2) Run a Weekly Edge-Decay Audit on armed Global / Account / Symbol rules and alert on
 *    Telegram if any armed rule has shifted to COOLING recently.
 */
export class ShadowAndDecaySchedulerWorker {
  private static isRunning = false;
  private static timer: NodeJS.Timeout | null = null;
  private static isProcessing = false;

  static start(intervalMs = 6 * 60 * 60 * 1000): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log('[ShadowAndDecaySchedulerWorker] Automated Shadow Graduation & Edge-Decay daemon started.');

    setTimeout(() => {
      this.runCycle().catch((err) => {
        console.error('[ShadowAndDecaySchedulerWorker] Initial cycle error:', err?.message || err);
      });
    }, 120_000);

    this.timer = setInterval(() => {
      this.runCycle().catch((err) => {
        console.error('[ShadowAndDecaySchedulerWorker] Cycle error:', err?.message || err);
      });
    }, intervalMs);
  }

  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
  }

  static async runCycle(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      const users = await User.find({
        'liveWatcherSettings.telegramBotToken': { $exists: true, $ne: '' },
        'liveWatcherSettings.telegramChatId': { $exists: true, $ne: '' },
      })
        .select('_id liveWatcherSettings')
        .lean();

      const nowMs = Date.now();
      const SEVEN_DAYS_MS = 7 * 86400_000;

      for (const u of users as any[]) {
        const userId = u._id.toString();
        const lws = u.liveWatcherSettings || {};
        const botToken = lws.telegramBotToken;
        const chatId = lws.telegramChatId;
        if (!botToken || !chatId) continue;

        // 1. Check Shadow-Test Graduation alerts
        try {
          const scorecards = await AutoExecutionIntelligenceService.listShadowTestScorecards(userId, {
            handsOffMode: true,
          });
          const readyToNotify = scorecards.filter(
            (sc) =>
              !sc.config.graduatedNotifiedAt &&
              sc.tradesEvaluated >= 3 &&
              (sc.daysRemaining === 0 || (sc.readyToPromote && sc.tradesEvaluated >= 5))
          );

          if (readyToNotify.length > 0) {
            const lines = [
              `🚀 <b>SetupMint Shadow-Test Graduation Alert</b>`,
              `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
            ];
            for (const sc of readyToNotify.slice(0, 5)) {
              const cur = sc.byCurrency[0];
              const moneyStr = cur
                ? `${cur.deltaPnL >= 0 ? '+' : '-'}${cur.currency === 'INR' ? '₹' : '$'}${Math.abs(cur.deltaPnL).toFixed(0)} vs manual`
                : `${sc.deltaR >= 0 ? '+' : ''}${sc.deltaR.toFixed(2)}R vs manual`;
              lines.push(
                `• <b>${sc.config.symbol || 'All Symbols'}</b> — <i>${sc.config.name}</i>\n` +
                  `  ${sc.beatingManual ? '✅ Beating Manual' : '⚠️ Lagging Manual'}: <b>${moneyStr}</b> (${sc.tradesEvaluated} live trades · Day ${sc.daysElapsed}/${sc.config.durationDays})`
              );
            }
            lines.push(`\nOpen <b>Rule Simulator → Shadow-Tests</b> to Promote or Review Drill-Down Proof.`);

            const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: chatId, text: lines.join('\n'), parse_mode: 'HTML' }),
            });
            if (resp.ok) {
              const notifiedIds = new Set(readyToNotify.map((s) => s.config.id));
              const updatedTests = (lws.shadowTests || []).map((t: any) =>
                notifiedIds.has(t.id) ? { ...t, graduatedNotifiedAt: new Date().toISOString() } : t
              );
              await User.findByIdAndUpdate(userId, {
                $set: { 'liveWatcherSettings.shadowTests': updatedTests },
              });
            }
          }
        } catch {
          // Non-fatal per user
        }

        // 2. Weekly Edge-Decay Check (only alerts Telegram when >= 1 armed rule is COOLING)
        try {
          if (lws.edgeDecayAlertsEnabled !== false) {
            const lastAlertMs = lws.lastEdgeDecayAlertAt ? Date.parse(lws.lastEdgeDecayAlertAt) : 0;
            if (!lastAlertMs || nowMs - lastAlertMs >= SEVEN_DAYS_MS) {
              const dryReport = await AutoExecutionIntelligenceService.runEdgeDecayCheck(userId, {
                lookbackDays: 30,
                sendTelegram: false,
              });
              if (dryReport.coolingCount > 0) {
                await AutoExecutionIntelligenceService.runEdgeDecayCheck(userId, {
                  lookbackDays: 30,
                  sendTelegram: true,
                });
              } else {
                await User.findByIdAndUpdate(userId, {
                  $set: { 'liveWatcherSettings.lastEdgeDecayAlertAt': new Date().toISOString() },
                });
              }
            }
          }
        } catch {
          // Non-fatal per user
        }
      }
    } finally {
      this.isProcessing = false;
    }
  }
}
