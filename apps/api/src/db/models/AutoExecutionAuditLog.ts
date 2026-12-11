import mongoose, { Document, Schema } from 'mongoose';
import type { AutoExecutionAuditCategory, AutoExecutionAuditStatus } from '@tradevault/shared';

export interface IAutoExecutionAuditLogDoc extends Document {
  userId: mongoose.Types.ObjectId;
  accountId?: mongoose.Types.ObjectId;
  accountName?: string;
  tradeId?: mongoose.Types.ObjectId;
  symbol?: string;
  category: AutoExecutionAuditCategory;
  action: string;
  status: AutoExecutionAuditStatus;
  reason: string;
  ltp?: number;
  quantity?: number;
  oldStopLoss?: number;
  newStopLoss?: number;
  orderId?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const AutoExecutionAuditLogSchema = new Schema<IAutoExecutionAuditLogDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'TradingAccount', index: true },
    accountName: { type: String },
    tradeId: { type: Schema.Types.ObjectId, ref: 'Trade', index: true },
    symbol: { type: String, index: true },
    category: { type: String, required: true, index: true },
    action: { type: String, required: true },
    status: { type: String, required: true, index: true },
    reason: { type: String, required: true },
    ltp: { type: Number },
    quantity: { type: Number },
    oldStopLoss: { type: Number },
    newStopLoss: { type: Number },
    orderId: { type: String },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

AutoExecutionAuditLogSchema.index({ userId: 1, createdAt: -1 });
AutoExecutionAuditLogSchema.index({ userId: 1, accountId: 1, createdAt: -1 });

export const AutoExecutionAuditLog = mongoose.model<IAutoExecutionAuditLogDoc>(
  'AutoExecutionAuditLog',
  AutoExecutionAuditLogSchema
);
