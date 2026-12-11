import mongoose from 'mongoose';
import type { AutoExecutionAuditCategory, IPendingExecutionApproval } from '@tradevault/shared';
import { PendingExecutionApproval, User } from '../db/models/index.js';
import { ExecutionPipelineService, type ExecutionPipelineRequest } from './execution-pipeline.service.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';

export interface SemiAutoDispatchInput {
  user: any;
  accountId: string | mongoose.Types.ObjectId;
  accountName?: string;
  tradeId?: string | mongoose.Types.ObjectId;
  symbol: string;
  direction?: 'LONG' | 'SHORT';
  category: AutoExecutionAuditCategory;
  pipelineAction: 'MODIFY_STOP_LOSS' | 'EXIT_POSITION' | 'PLACE_ORDER';
  summary: string;
  reason: string;
  dedupKey: string;
  payload: ExecutionPipelineRequest['payload'];
  institutionalRules?: ExecutionPipelineRequest['institutionalRules'];
  mode: 'FULL_AUTO' | 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT';
  countdownAbortSeconds?: number;
  ltp?: number;
  oldStopLoss?: number;
  newStopLoss?: number;
  bypassSemiAuto?: boolean; // True for hard emergency kill-switch / naked SL rescue
}

export class SemiAutoApprovalService {
  static formatApproval(doc: any): IPendingExecutionApproval {
    return {
      id: doc._id.toString(),
      userId: doc.userId.toString(),
      accountId: doc.accountId.toString(),
      tradeId: doc.tradeId?.toString(),
      symbol: doc.symbol,
      direction: doc.direction,
      category: doc.category,
      pipelineAction: doc.pipelineAction,
      mode: doc.mode,
      status: doc.status,
      summary: doc.summary,
      reason: doc.reason,
      payload: doc.payload || {},
      expiresAt: new Date(doc.expiresAt).toISOString(),
      resolvedAt: doc.resolvedAt ? new Date(doc.resolvedAt).toISOString() : undefined,
      resolutionNote: doc.resolutionNote,
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    };
  }

  /**
   * Either executes immediately (FULL_AUTO or emergency bypass) OR creates a PendingExecutionApproval
   * and dispatches an interactive Telegram approval / countdown-abort card.
   */
  static async executeOrQueue(input: SemiAutoDispatchInput): Promise<{
    executedImmediately: boolean;
    queued: boolean;
    approval?: IPendingExecutionApproval;
    orderId?: string;
    error?: string;
  }> {
    const userIdStr = input.user._id.toString();
    const accountIdStr = input.accountId.toString();

    // 1. Direct execution in FULL_AUTO mode or emergency bypass
    if (input.mode === 'FULL_AUTO' || input.bypassSemiAuto) {
      try {
        const res = await ExecutionPipelineService.execute({
          userId: userIdStr,
          accountId: accountIdStr,
          tradeId: input.tradeId?.toString(),
          action: input.pipelineAction,
          executeBroker: true,
          isAutomated: true,
          institutionalRules: input.institutionalRules,
          payload: input.payload,
        });

        await AutoExecutionAuditService.record({
          userId: userIdStr,
          accountId: accountIdStr,
          accountName: input.accountName,
          tradeId: input.tradeId?.toString(),
          symbol: input.symbol,
          category: input.category,
          action: input.pipelineAction,
          status: 'EXECUTED',
          reason: input.reason,
          ltp: input.ltp,
          quantity: input.payload.quantity,
          oldStopLoss: input.oldStopLoss,
          newStopLoss: input.newStopLoss ?? input.payload.stopPrice,
          orderId: res.orderId,
        });

        return { executedImmediately: true, queued: false, orderId: res.orderId };
      } catch (err: any) {
        const msg = err?.message || 'Automated execution failed';
        const isBlocked = /held|rejected|prohibited|guard|blackout|limit/i.test(msg);
        await AutoExecutionAuditService.record({
          userId: userIdStr,
          accountId: accountIdStr,
          accountName: input.accountName,
          tradeId: input.tradeId?.toString(),
          symbol: input.symbol,
          category: input.category,
          action: input.pipelineAction,
          status: isBlocked ? 'BLOCKED' : 'FAILED',
          reason: `${input.reason} — ${msg}`,
          ltp: input.ltp,
          quantity: input.payload.quantity,
          oldStopLoss: input.oldStopLoss,
          newStopLoss: input.newStopLoss ?? input.payload.stopPrice,
        });
        return { executedImmediately: false, queued: false, error: msg };
      }
    }

    // 2. Semi-Auto mode: prevent duplicate pending approval for the same dedupKey
    const existing = await PendingExecutionApproval.findOne({
      userId: userIdStr,
      dedupKey: input.dedupKey,
      status: 'PENDING',
    }).lean();
    if (existing) {
      return { executedImmediately: false, queued: true, approval: this.formatApproval(existing) };
    }

    const ttlSec =
      input.mode === 'COUNTDOWN_ABORT'
        ? Math.min(120, Math.max(10, input.countdownAbortSeconds ?? 25))
        : 120;
    const expiresAt = new Date(Date.now() + ttlSec * 1000);

    const created = await PendingExecutionApproval.create({
      userId: userIdStr,
      accountId: accountIdStr,
      tradeId: input.tradeId,
      symbol: input.symbol,
      direction: input.direction,
      category: input.category,
      pipelineAction: input.pipelineAction,
      mode: input.mode,
      status: 'PENDING',
      summary: input.summary,
      reason: input.reason,
      dedupKey: input.dedupKey,
      payload: input.payload,
      institutionalRules: input.institutionalRules,
      expiresAt,
    });

    await AutoExecutionAuditService.record({
      userId: userIdStr,
      accountId: accountIdStr,
      accountName: input.accountName,
      tradeId: input.tradeId?.toString(),
      symbol: input.symbol,
      category: input.category,
      action: input.pipelineAction,
      status: input.mode === 'COUNTDOWN_ABORT' ? 'COUNTDOWN_ARMED' : 'PENDING_APPROVAL',
      reason: `${input.summary} (${input.mode === 'COUNTDOWN_ABORT' ? `auto-executes in ${ttlSec}s unless cancelled` : 'awaiting approval'})`,
      ltp: input.ltp,
      quantity: input.payload.quantity,
      oldStopLoss: input.oldStopLoss,
      newStopLoss: input.newStopLoss ?? input.payload.stopPrice,
      metadata: { approvalId: created._id.toString(), mode: input.mode },
    });

    // Notify via Telegram if enabled
    const ws = input.user?.liveWatcherSettings;
    if (ws?.telegramAlertsEnabled && ws?.telegramBotToken && ws?.telegramChatId) {
      const id = created._id.toString();
      const buttons =
        input.mode === 'COUNTDOWN_ABORT'
          ? [
              [
                { text: '✋ Cancel Auto-Action', callback_data: `sae:cancel:${id}` },
                { text: '⚡ Execute Now', callback_data: `sae:exec:${id}` },
              ],
            ]
          : [
              [
                { text: '✅ Execute Now', callback_data: `sae:exec:${id}` },
                { text: '⏭️ Skip', callback_data: `sae:skip:${id}` },
              ],
            ];

      TelegramAlertService.sendAlert({
        botToken: ws.telegramBotToken,
        chatId: ws.telegramChatId,
        title:
          input.mode === 'COUNTDOWN_ABORT'
            ? `⏱️ Auto-Action Armed (${ttlSec}s): ${input.symbol}`
            : `🤝 Confirm Trade Action: ${input.symbol}`,
        body:
          `${input.summary}\n` +
          `Reason: ${input.reason}\n` +
          (input.mode === 'COUNTDOWN_ABORT'
            ? `Tap Cancel within ${ttlSec}s to abort, or it will execute automatically.`
            : `Tap Execute Now within 2 minutes to confirm, or Skip to ignore.`),
        severity: 'WARNING',
        buttons,
      }).catch(() => {});
    }

    return {
      executedImmediately: false,
      queued: true,
      approval: this.formatApproval(created),
    };
  }

  /**
   * Atomically resolves a pending approval (from Web UI or Telegram inline buttons).
   */
  static async resolveApproval(params: {
    userId: string;
    approvalId: string;
    decision: 'APPROVE' | 'SKIP' | 'CANCEL';
  }): Promise<{ approval: IPendingExecutionApproval; executed: boolean; message: string }> {
    if (!mongoose.Types.ObjectId.isValid(params.approvalId)) {
      throw new Error('Invalid approval ID.');
    }

    const nextStatus =
      params.decision === 'APPROVE'
        ? 'APPROVED'
        : params.decision === 'CANCEL'
          ? 'CANCELLED'
          : 'SKIPPED';

    const claimed = await PendingExecutionApproval.findOneAndUpdate(
      {
        _id: params.approvalId,
        userId: params.userId,
        status: 'PENDING',
      },
      {
        $set: {
          status: nextStatus,
          resolvedAt: new Date(),
          resolutionNote: `Resolved via ${params.decision}`,
        },
      },
      { new: true }
    );

    if (!claimed) {
      throw new Error('Approval request was already resolved or expired.');
    }

    if (params.decision !== 'APPROVE') {
      await AutoExecutionAuditService.record({
        userId: params.userId,
        accountId: claimed.accountId.toString(),
        tradeId: claimed.tradeId?.toString(),
        symbol: claimed.symbol,
        category: claimed.category as AutoExecutionAuditCategory,
        action: claimed.pipelineAction,
        status: params.decision === 'CANCEL' ? 'CANCELLED' : 'SKIPPED',
        reason: `${claimed.summary} — ${params.decision === 'CANCEL' ? 'Cancelled by trader' : 'Skipped by trader'}`,
      });
      return {
        approval: this.formatApproval(claimed),
        executed: false,
        message: params.decision === 'CANCEL' ? 'Auto-action cancelled.' : 'Auto-action skipped.',
      };
    }

    // Execute approved action through universal ExecutionPipelineService
    try {
      const res = await ExecutionPipelineService.execute({
        userId: params.userId,
        accountId: claimed.accountId.toString(),
        tradeId: claimed.tradeId?.toString(),
        action: claimed.pipelineAction,
        executeBroker: true,
        isAutomated: true,
        institutionalRules: claimed.institutionalRules,
        payload: claimed.payload || {},
      });

      await AutoExecutionAuditService.record({
        userId: params.userId,
        accountId: claimed.accountId.toString(),
        tradeId: claimed.tradeId?.toString(),
        symbol: claimed.symbol,
        category: claimed.category as AutoExecutionAuditCategory,
        action: claimed.pipelineAction,
        status: 'APPROVED',
        reason: `Trader approved: ${claimed.summary}`,
        orderId: res.orderId,
      });

      return {
        approval: this.formatApproval(claimed),
        executed: true,
        message: res.message || `Executed: ${claimed.summary}`,
      };
    } catch (err: any) {
      await PendingExecutionApproval.updateOne(
        { _id: claimed._id },
        { $set: { status: 'FAILED', resolutionNote: err?.message || 'Execution failed' } }
      );
      await AutoExecutionAuditService.record({
        userId: params.userId,
        accountId: claimed.accountId.toString(),
        tradeId: claimed.tradeId?.toString(),
        symbol: claimed.symbol,
        category: claimed.category as AutoExecutionAuditCategory,
        action: claimed.pipelineAction,
        status: 'FAILED',
        reason: `Approved execution failed: ${err?.message}`,
      });
      throw err;
    }
  }

  /**
   * Called each LiveExecutionWorker cycle:
   * - Executes expired COUNTDOWN_ABORT items automatically (if not cancelled in time)
   * - Marks expired CONFIRM_TELEGRAM items as EXPIRED
   */
  static async processExpiredApprovals(now: Date = new Date()): Promise<{ autoExecuted: number; expired: number }> {
    let autoExecuted = 0;
    let expired = 0;

    // 1. Mark expired CONFIRM_TELEGRAM approvals as EXPIRED
    const expRes = await PendingExecutionApproval.updateMany(
      {
        status: 'PENDING',
        mode: 'CONFIRM_TELEGRAM',
        expiresAt: { $lte: now },
      },
      {
        $set: { status: 'EXPIRED', resolvedAt: now, resolutionNote: 'Confirmation window elapsed' },
      }
    );
    expired += expRes.modifiedCount || 0;

    // 2. Claim and auto-execute expired COUNTDOWN_ABORT approvals
    const dueCountdowns = await PendingExecutionApproval.find({
      status: 'PENDING',
      mode: 'COUNTDOWN_ABORT',
      expiresAt: { $lte: now },
    })
      .limit(10)
      .lean();

    for (const item of dueCountdowns) {
      const claimed = await PendingExecutionApproval.findOneAndUpdate(
        { _id: item._id, status: 'PENDING' },
        {
          $set: {
            status: 'AUTO_EXECUTED',
            resolvedAt: now,
            resolutionNote: 'Countdown elapsed without cancellation — auto-executed',
          },
        },
        { new: true }
      );
      if (!claimed) continue;

      try {
        const res = await ExecutionPipelineService.execute({
          userId: claimed.userId.toString(),
          accountId: claimed.accountId.toString(),
          tradeId: claimed.tradeId?.toString(),
          action: claimed.pipelineAction,
          executeBroker: true,
          isAutomated: true,
          institutionalRules: claimed.institutionalRules,
          payload: claimed.payload || {},
        });
        autoExecuted++;

        await AutoExecutionAuditService.record({
          userId: claimed.userId.toString(),
          accountId: claimed.accountId.toString(),
          tradeId: claimed.tradeId?.toString(),
          symbol: claimed.symbol,
          category: claimed.category as AutoExecutionAuditCategory,
          action: claimed.pipelineAction,
          status: 'EXECUTED',
          reason: `Countdown completed — auto-executed: ${claimed.summary}`,
          orderId: res.orderId,
        });

        const user = await User.findById(claimed.userId).select('liveWatcherSettings').lean();
        const ws = user?.liveWatcherSettings;
        if (ws?.telegramAlertsEnabled && ws?.telegramBotToken && ws?.telegramChatId) {
          TelegramAlertService.sendAlert({
            botToken: ws.telegramBotToken,
            chatId: ws.telegramChatId,
            title: `⚡ Countdown Auto-Executed: ${claimed.symbol}`,
            body: `${claimed.summary}\n${res.message || 'Order executed on broker.'}`,
            severity: 'INFO',
          }).catch(() => {});
        }
      } catch (err: any) {
        await PendingExecutionApproval.updateOne(
          { _id: claimed._id },
          { $set: { status: 'FAILED', resolutionNote: err?.message || 'Countdown auto-execution failed' } }
        );
        await AutoExecutionAuditService.record({
          userId: claimed.userId.toString(),
          accountId: claimed.accountId.toString(),
          tradeId: claimed.tradeId?.toString(),
          symbol: claimed.symbol,
          category: claimed.category as AutoExecutionAuditCategory,
          action: claimed.pipelineAction,
          status: 'FAILED',
          reason: `Countdown auto-execution failed: ${err?.message}`,
        });
      }
    }

    return { autoExecuted, expired };
  }

  static async listPending(userId: string): Promise<IPendingExecutionApproval[]> {
    const docs = await PendingExecutionApproval.find({
      userId,
      status: 'PENDING',
      expiresAt: { $gt: new Date() },
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();
    return docs.map((d) => this.formatApproval(d));
  }
}
