import mongoose, { Document, Schema } from 'mongoose';
import type { AutoExecutionAuditCategory } from '@tradevault/shared';

export interface IPendingExecutionApprovalDoc extends Document {
  userId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  tradeId?: mongoose.Types.ObjectId;
  symbol: string;
  direction?: 'LONG' | 'SHORT';
  category: AutoExecutionAuditCategory;
  pipelineAction: 'MODIFY_STOP_LOSS' | 'EXIT_POSITION' | 'PLACE_ORDER';
  mode: 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT';
  status: 'PENDING' | 'APPROVED' | 'AUTO_EXECUTED' | 'SKIPPED' | 'CANCELLED' | 'EXPIRED' | 'FAILED';
  summary: string;
  reason: string;
  dedupKey: string;
  payload: Record<string, any>;
  institutionalRules?: Record<string, any>;
  expiresAt: Date;
  resolvedAt?: Date;
  resolutionNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PendingExecutionApprovalSchema = new Schema<IPendingExecutionApprovalDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'TradingAccount', required: true },
    tradeId: { type: Schema.Types.ObjectId, ref: 'Trade', index: true },
    symbol: { type: String, required: true },
    direction: { type: String, enum: ['LONG', 'SHORT'] },
    category: { type: String, required: true },
    pipelineAction: {
      type: String,
      enum: ['MODIFY_STOP_LOSS', 'EXIT_POSITION', 'PLACE_ORDER'],
      required: true,
    },
    mode: {
      type: String,
      enum: ['CONFIRM_TELEGRAM', 'COUNTDOWN_ABORT'],
      required: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'AUTO_EXECUTED', 'SKIPPED', 'CANCELLED', 'EXPIRED', 'FAILED'],
      default: 'PENDING',
      index: true,
    },
    summary: { type: String, required: true },
    reason: { type: String, required: true },
    dedupKey: { type: String, required: true, index: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    institutionalRules: { type: Schema.Types.Mixed },
    expiresAt: { type: Date, required: true, index: true },
    resolvedAt: { type: Date },
    resolutionNote: { type: String },
  },
  { timestamps: true }
);

PendingExecutionApprovalSchema.index({ userId: 1, status: 1, expiresAt: 1 });
PendingExecutionApprovalSchema.index({ userId: 1, dedupKey: 1, status: 1 });

export const PendingExecutionApproval = mongoose.model<IPendingExecutionApprovalDoc>(
  'PendingExecutionApproval',
  PendingExecutionApprovalSchema
);
