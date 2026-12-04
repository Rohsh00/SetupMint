import mongoose, { Document, Schema } from 'mongoose';

export type PasswordResetChannel = 'TELEGRAM' | 'EMAIL' | 'BOTH';

export interface IPasswordResetTokenDoc extends Document {
  userId: mongoose.Types.ObjectId;
  email: string;
  otpHash: string;
  channel: PasswordResetChannel;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
}

const PasswordResetTokenSchema = new Schema<IPasswordResetTokenDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    otpHash: {
      type: String,
      required: true,
    },
    channel: {
      type: String,
      enum: ['TELEGRAM', 'EMAIL', 'BOTH'],
      required: true,
      default: 'TELEGRAM',
    },
    attempts: {
      type: Number,
      required: true,
      default: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 }, // Auto-purged by MongoDB TTL monitor at exact expiry
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

PasswordResetTokenSchema.index({ userId: 1, expiresAt: -1 });

export const PasswordResetToken =
  mongoose.models.PasswordResetToken ||
  mongoose.model<IPasswordResetTokenDoc>('PasswordResetToken', PasswordResetTokenSchema);
