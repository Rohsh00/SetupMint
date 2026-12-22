import mongoose, { Document, Schema } from 'mongoose';

export interface IAttachmentChartMetaDoc {
  resolution: string;
  paddingBefore: number;
  paddingAfter: number;
  appliedBefore: number;
  appliedAfter: number;
  truncated: boolean;
  generatedAt: Date;
  settingsSource?: string;
  isStale?: boolean;
}

export interface IAttachmentVoiceMetaDoc {
  durationSeconds?: number;
  source?: 'TELEGRAM' | 'WEB_MIC' | 'UPLOAD' | 'TEXT_NOTE' | 'TEXT_TO_VOICE';
  recordedPhase?: 'PRE_TRADE' | 'IN_TRADE' | 'POST_TRADE' | 'DAILY' | 'EOD_BRIEF';
  transcript?: string;
  transcriptionStatus?: 'COMPLETED' | 'FAILED' | 'PENDING';
  transcriptionError?: string;
  emotionalState?: string;
  disciplineScore?: number;
  lessonsLearned?: string;
  nextDayPlan?: string;
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  identifiedMistakes?: string[];
  isPinned?: boolean;
  title?: string;
  tags?: string[];
  journalDate?: string;
  modelUsed?: string;
}

export interface IAttachmentDoc extends Document {
  userId: mongoose.Types.ObjectId;
  accountId?: mongoose.Types.ObjectId;
  tradeId?: mongoose.Types.ObjectId;
  originalName: string;
  storedFilename: string;
  mimeType: string;
  sizeBytes: number;
  category: 'SETUP' | 'ENTRY' | 'EXIT' | 'REVIEW' | 'OTHER' | 'BEFORE_ENTRY' | 'ANNOTATED' | 'ATTACHMENT' | 'AUTO_CHART' | 'VOICE_NOTE';
  description?: string;
  timeframe?: string;
  chartTimestamp?: string;
  chartMeta?: IAttachmentChartMetaDoc;
  voiceMeta?: IAttachmentVoiceMetaDoc;
  createdAt: Date;
  updatedAt: Date;
}

const AttachmentSchema = new Schema<IAttachmentDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    accountId: {
      type: Schema.Types.ObjectId,
      ref: 'TradingAccount',
      index: true,
    },
    tradeId: {
      type: Schema.Types.ObjectId,
      ref: 'Trade',
      index: true,
    },
    originalName: { type: String, required: true },
    storedFilename: { type: String, required: true, unique: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    category: {
      type: String,
      enum: ['SETUP', 'ENTRY', 'EXIT', 'REVIEW', 'OTHER', 'BEFORE_ENTRY', 'ANNOTATED', 'ATTACHMENT', 'AUTO_CHART', 'VOICE_NOTE'],
      default: 'ENTRY',
    },
    description: { type: String },
    timeframe: { type: String },
    chartTimestamp: { type: String },
    chartMeta: {
      resolution: { type: String },
      paddingBefore: { type: Number },
      paddingAfter: { type: Number },
      appliedBefore: { type: Number },
      appliedAfter: { type: Number },
      truncated: { type: Boolean },
      generatedAt: { type: Date },
      settingsSource: { type: String },
      isStale: { type: Boolean, default: false },
    },
    voiceMeta: {
      durationSeconds: { type: Number, default: 0 },
      source: { type: String, enum: ['TELEGRAM', 'WEB_MIC', 'UPLOAD', 'TEXT_NOTE', 'TEXT_TO_VOICE'], default: 'TELEGRAM' },
      recordedPhase: { type: String, enum: ['PRE_TRADE', 'IN_TRADE', 'POST_TRADE', 'DAILY', 'EOD_BRIEF'], default: 'POST_TRADE' },
      transcript: { type: String },
      transcriptionStatus: { type: String, enum: ['COMPLETED', 'FAILED', 'PENDING'], default: 'PENDING' },
      transcriptionError: { type: String },
      emotionalState: { type: String },
      disciplineScore: { type: Number },
      lessonsLearned: { type: String },
      nextDayPlan: { type: String },
      marketConditions: { type: String },
      marketBias: { type: String, enum: ['BULLISH', 'BEARISH', 'NEUTRAL'] },
      identifiedMistakes: [{ type: String }],
      isPinned: { type: Boolean, default: false },
      title: { type: String },
      tags: [{ type: String }],
      journalDate: { type: String },
      modelUsed: { type: String },
    },
  },
  { timestamps: true }
);

AttachmentSchema.index({ userId: 1, tradeId: 1 });
AttachmentSchema.index({ tradeId: 1, category: 1 });
AttachmentSchema.index({ tradeId: 1, category: 1, timeframe: 1 });
AttachmentSchema.index({ userId: 1, category: 1, createdAt: -1 });
AttachmentSchema.index({ userId: 1, accountId: 1, category: 1, createdAt: -1 });
AttachmentSchema.index({ userId: 1, 'voiceMeta.journalDate': 1 });

export const Attachment = mongoose.model<IAttachmentDoc>('Attachment', AttachmentSchema);

