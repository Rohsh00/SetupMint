import mongoose, { Document, Schema } from 'mongoose';

export interface IMarketCandleDayDoc extends Document {
  symbol: string; // Normalized uppercase symbol, e.g. 'ETHUSD', 'XAUUSD', 'CRUDEOILMINI'
  date: string; // UTC YYYY-MM-DD
  resolution: string; // '1' | '5' | '15' | '60'
  provider: string; // 'FYERS' | 'MT5' | 'BINANCE' | 'GLOBAL_CFD' | 'UNDERLYING' | 'SYNTHETIC' | 'LEGACY_MIGRATION'
  encoding: 'GZIP_TUPLE_V1';
  barCount: number;
  firstBarTs: number; // Unix seconds
  lastBarTs: number; // Unix seconds
  payload: Buffer; // gzipped JSON array of [tSec, o, h, l, c, v]
  createdAt: Date;
  updatedAt: Date;
}

const MarketCandleDaySchema = new Schema<IMarketCandleDayDoc>(
  {
    symbol: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    date: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    resolution: {
      type: String,
      required: true,
      default: '1',
    },
    provider: {
      type: String,
      required: true,
      default: 'FYERS',
    },
    encoding: {
      type: String,
      enum: ['GZIP_TUPLE_V1'],
      default: 'GZIP_TUPLE_V1',
    },
    barCount: {
      type: Number,
      required: true,
      default: 0,
    },
    firstBarTs: {
      type: Number,
      required: true,
      default: 0,
    },
    lastBarTs: {
      type: Number,
      required: true,
      default: 0,
    },
    payload: {
      type: Buffer,
      required: true,
    },
  },
  { timestamps: true }
);

// Single shared document per (symbol, date, resolution) — eliminates 95%+ per-trade candle duplication
MarketCandleDaySchema.index({ symbol: 1, date: 1, resolution: 1 }, { unique: true });

export const MarketCandleDay = mongoose.model<IMarketCandleDayDoc>(
  'MarketCandleDay',
  MarketCandleDaySchema
);
