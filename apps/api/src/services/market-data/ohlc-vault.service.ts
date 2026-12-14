import zlib from 'zlib';
import mongoose from 'mongoose';
import type { ITradeCandle } from '@tradevault/shared';
import { MarketCandleDay } from '../../db/models/MarketCandleDay.js';
import { TradeCandleSnapshot } from '../../db/models/TradeCandleSnapshot.js';
import { Trade } from '../../db/models/Trade.js';

type CompactCandleTuple = [number, number, number, number, number, number];

export interface IOhlcCoverageStats {
  totalTrades: number;
  exact1mCount: number;
  exact5mCount: number;
  otherExactCount: number;
  coveredCount: number;
  missingCount: number;
  coveragePercent: number;
  vaultDaysCount: number;
  missingTradeIds: string[];
}

export class OhlcVaultService {
  /**
   * Normalizes broker/exchange symbol to a canonical vault key
   * (e.g. "MCX:CRUDEOILMINI" -> "CRUDEOILMINI", "XAUUSD.raw" -> "XAUUSD").
   */
  static normalizeSymbol(raw?: string | null): string {
    if (!raw) return 'UNKNOWN';
    let s = String(raw).trim().toUpperCase();
    if (s.includes(':')) s = s.split(':').pop() || s;
    s = s.replace(/\.[A-Z0-9]+$/i, '').replace(/-(EQ|FUT|OPT)$/i, '');
    return s.trim() || 'UNKNOWN';
  }

  static normalizeResolution(res?: string | null): string {
    const r = String(res || '1').trim().toUpperCase();
    if (r === '1M' || r === '1') return '1';
    if (r === '3M' || r === '3') return '3';
    if (r === '5M' || r === '5') return '5';
    if (r === '15M' || r === '15') return '15';
    if (r === '30M' || r === '30') return '30';
    if (r === '60M' || r === '1H' || r === '60') return '60';
    return r || '1';
  }

  static resRank(res?: string): number {
    const r = this.normalizeResolution(res);
    if (r === '1') return 1;
    if (r === '3') return 2;
    if (r === '5') return 3;
    if (r === '15') return 4;
    if (r === '30') return 5;
    if (r === '60') return 6;
    return 10;
  }

  /**
   * Encodes sorted, deduplicated candles into a compact gzipped tuple buffer.
   * Reduces 1,440-bar 1m day from ~95 KB raw BSON to ~12-18 KB.
   */
  static encodeCandles(candles: ITradeCandle[]): {
    payload: Buffer;
    barCount: number;
    firstBarTs: number;
    lastBarTs: number;
  } {
    const byTs = new Map<number, CompactCandleTuple>();
    for (const c of candles) {
      const rawT = Number(c?.t ?? 0);
      if (!Number.isFinite(rawT) || rawT <= 0) continue;
      const tSec = rawT >= 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
      const o = Number(c.o);
      const h = Number(c.h);
      const l = Number(c.l);
      const cl = Number(c.c);
      const v = Number(c.v ?? 0);
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(cl)) continue;
      byTs.set(tSec, [tSec, o, h, l, cl, Number.isFinite(v) ? v : 0]);
    }
    const sorted = Array.from(byTs.values()).sort((a, b) => a[0] - b[0]);
    const payload = zlib.gzipSync(Buffer.from(JSON.stringify(sorted), 'utf8'));
    return {
      payload,
      barCount: sorted.length,
      firstBarTs: sorted.length ? sorted[0][0] : 0,
      lastBarTs: sorted.length ? sorted[sorted.length - 1][0] : 0,
    };
  }

  /**
   * Decodes a gzipped compact tuple buffer back into standard ITradeCandle[] objects.
   */
  static decodeCandles(payload: Buffer | Uint8Array | any): ITradeCandle[] {
    if (!payload) return [];
    const buf = Buffer.isBuffer(payload)
      ? payload
      : payload.buffer
        ? Buffer.from(payload.buffer)
        : Buffer.from(payload);
    if (buf.length === 0) return [];
    const raw = zlib.gunzipSync(buf).toString('utf8');
    const tuples = JSON.parse(raw) as CompactCandleTuple[];
    if (!Array.isArray(tuples)) return [];
    return tuples.map((t) => ({
      t: t[0],
      o: t[1],
      h: t[2],
      l: t[3],
      c: t[4],
      v: t[5],
    }));
  }

  /**
   * Upserts candles into the shared MarketCandleDay vault, grouped by UTC YYYY-MM-DD.
   * Merges seamlessly with any existing bars for that (symbol, date, resolution).
   */
  static async upsertCandles(
    rawSymbol: string,
    rawResolution: string,
    candles: ITradeCandle[],
    provider = 'FYERS'
  ): Promise<{ daysUpdated: number; totalBarsStored: number }> {
    if (!Array.isArray(candles) || candles.length === 0) {
      return { daysUpdated: 0, totalBarsStored: 0 };
    }

    const symbol = this.normalizeSymbol(rawSymbol);
    const resolution = this.normalizeResolution(rawResolution);

    // Group incoming bars by UTC YYYY-MM-DD
    const byDate = new Map<string, ITradeCandle[]>();
    for (const c of candles) {
      const rawT = Number(c?.t ?? 0);
      if (!Number.isFinite(rawT) || rawT <= 0) continue;
      const ms = rawT >= 1e12 ? rawT : rawT * 1000;
      const dateStr = new Date(ms).toISOString().slice(0, 10);
      let arr = byDate.get(dateStr);
      if (!arr) {
        arr = [];
        byDate.set(dateStr, arr);
      }
      arr.push(c);
    }

    const dates = Array.from(byDate.keys());
    if (dates.length === 0) return { daysUpdated: 0, totalBarsStored: 0 };

    const existingDocs = await MarketCandleDay.find({
      symbol,
      resolution,
      date: { $in: dates },
    })
      .select('date payload barCount')
      .lean();

    const existingByDate = new Map<string, any>(existingDocs.map((d: any) => [d.date, d]));

    let daysUpdated = 0;
    let totalBarsStored = 0;
    const bulkOps: any[] = [];

    for (const [date, incoming] of byDate.entries()) {
      const existing = existingByDate.get(date);
      let combined = incoming;
      if (existing?.payload) {
        try {
          const prev = this.decodeCandles(existing.payload);
          if (prev.length > 0) {
            combined = [...prev, ...incoming];
          }
        } catch {
          // If corrupted, overwrite cleanly with incoming
        }
      }

      const encoded = this.encodeCandles(combined);
      if (encoded.barCount === 0) continue;

      // Skip write if existing already has identical bar count and no new bars
      if (existing && existing.barCount === encoded.barCount && incoming.length <= existing.barCount) {
        continue;
      }

      bulkOps.push({
        updateOne: {
          filter: { symbol, date, resolution },
          update: {
            $set: {
              symbol,
              date,
              resolution,
              provider,
              encoding: 'GZIP_TUPLE_V1',
              barCount: encoded.barCount,
              firstBarTs: encoded.firstBarTs,
              lastBarTs: encoded.lastBarTs,
              payload: encoded.payload,
            },
          },
          upsert: true,
        },
      });
      daysUpdated += 1;
      totalBarsStored += encoded.barCount;
    }

    if (bulkOps.length > 0) {
      await MarketCandleDay.bulkWrite(bulkOps, { ordered: false });
    }

    return { daysUpdated, totalBarsStored };
  }

  /**
   * Lists UTC YYYY-MM-DD dates spanning [startMs, endMs].
   */
  private static enumerateUtcDates(startMs: number, endMs: number): string[] {
    const dates: string[] = [];
    const safeEnd = Math.min(endMs, startMs + 7 * 86400_000); // cap 7-day window per trade
    const cursor = new Date(startMs);
    cursor.setUTCHours(0, 0, 0, 0);
    while (cursor.getTime() <= safeEnd) {
      dates.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
  }

  /**
   * Dual-Read Vault-First Loader for Rule Simulator & Auto-Optimizer:
   * 1) Reads shared MarketCandleDay docs in ONE fast batch query (e.g. 7 docs for 57 trades).
   * 2) Slices each trade's exact [entryTime - 60s, exitTime + 60s] (or +48h) window in memory.
   * 3) Falls back to legacy TradeCandleSnapshot only for trades not yet in the vault, and
   *    opportunistically migrates those snapshots into MarketCandleDay in the background.
   */
  static async loadCandlesForTrades(
    uId: mongoose.Types.ObjectId,
    trades: any[],
    allowPostExitCandles: boolean,
    onProgress?: (loadedTrades: number, totalTrades: number, activeBars: number, source: 'VAULT' | 'LEGACY') => void
  ): Promise<{
    bestSnapshotByTrade: Map<string, { resolution: string; candles: ITradeCandle[] }>;
    totalActiveBars: number;
    vaultHitCount: number;
    legacyHitCount: number;
  }> {
    const bestSnapshotByTrade = new Map<string, { resolution: string; candles: ITradeCandle[] }>();
    if (!trades.length) {
      return { bestSnapshotByTrade, totalActiveBars: 0, vaultHitCount: 0, legacyHitCount: 0 };
    }

    // Step 1: Collect unique (symbol, date) pairs needed across all trades
    const neededSymbols = new Set<string>();
    const neededDates = new Set<string>();
    const tradeMeta = trades.map((t: any) => {
      const tid = t._id.toString();
      const sym = this.normalizeSymbol(t.symbol);
      const entryMs = t.entryTime ? new Date(t.entryTime).getTime() : undefined;
      const exitMs = t.exitTime ? new Date(t.exitTime).getTime() : undefined;
      const tradeDateMs = t.tradeDate ? new Date(t.tradeDate).getTime() : undefined;
      const startMs = Number.isFinite(entryMs) ? entryMs! : Number.isFinite(tradeDateMs) ? tradeDateMs! : undefined;
      const endMs = Number.isFinite(exitMs)
        ? exitMs! + (allowPostExitCandles ? 48 * 3600_000 : 60_000)
        : startMs !== undefined
          ? startMs + 86400_000
          : undefined;

      const dates =
        startMs !== undefined && endMs !== undefined
          ? this.enumerateUtcDates(startMs - 60_000, endMs)
          : [];
      if (dates.length > 0) {
        neededSymbols.add(sym);
        dates.forEach((d) => neededDates.add(d));
      }
      return { tid, sym, entryMs, exitMs, dates, rawTrade: t };
    });

    // Step 2: Single fast batch read from shared MarketCandleDay vault
    const vaultDocs =
      neededSymbols.size > 0 && neededDates.size > 0
        ? await MarketCandleDay.find({
            symbol: { $in: Array.from(neededSymbols) },
            date: { $in: Array.from(neededDates) },
          })
            .select('symbol date resolution payload barCount')
            .lean()
        : [];

    // Group & decode each (symbol, date) at its finest available resolution ONCE
    const bestVaultDay = new Map<string, { resolution: string; candles: ITradeCandle[] }>();
    for (const doc of vaultDocs as any[]) {
      const key = `${doc.symbol}|${doc.date}`;
      const existing = bestVaultDay.get(key);
      if (!existing || this.resRank(doc.resolution) < this.resRank(existing.resolution)) {
        try {
          const decoded = this.decodeCandles(doc.payload);
          if (decoded.length > 0) {
            bestVaultDay.set(key, { resolution: String(doc.resolution || '1'), candles: decoded });
          }
        } catch {
          // ignore malformed doc
        }
      }
    }

    let totalActiveBars = 0;
    let vaultHitCount = 0;
    const missingForLegacy: any[] = [];

    for (const tm of tradeMeta) {
      let combined: ITradeCandle[] = [];
      let chosenRes = '1';
      let worstRank = 0;

      for (const d of tm.dates) {
        const day = bestVaultDay.get(`${tm.sym}|${d}`);
        if (day && day.candles.length > 0) {
          combined.push(...day.candles);
          const rk = this.resRank(day.resolution);
          if (rk > worstRank) {
            worstRank = rk;
            chosenRes = day.resolution;
          }
        }
      }

      if (combined.length > 0) {
        const minMs = tm.entryMs ? tm.entryMs - 60_000 : undefined;
        const maxMs = tm.exitMs
          ? tm.exitMs + (allowPostExitCandles ? 48 * 3600_000 : 60_000)
          : undefined;

        const sliced = combined.filter((c) => {
          const tMs = c.t < 1e12 ? c.t * 1000 : c.t;
          if (minMs !== undefined && tMs < minMs) return false;
          if (maxMs !== undefined && tMs > maxMs) return false;
          return true;
        });

        if (sliced.length > 0) {
          bestSnapshotByTrade.set(tm.tid, { resolution: chosenRes, candles: sliced });
          totalActiveBars += sliced.length;
          vaultHitCount += 1;
          continue;
        }
      }

      missingForLegacy.push(tm);
    }

    onProgress?.(vaultHitCount, trades.length, totalActiveBars, 'VAULT');

    // Step 3: Legacy fallback ONLY for trades not yet in MarketCandleDay (with opportunistic background backfill!)
    let legacyHitCount = 0;
    if (missingForLegacy.length > 0) {
      const legacyIds = missingForLegacy.map((m) => m.rawTrade._id);
      const legacyMeta = await TradeCandleSnapshot.find({
        userId: uId,
        tradeId: { $in: legacyIds },
      })
        .select('_id tradeId resolution')
        .lean();

      const bestLegacyMeta = new Map<string, { _id: any; resolution: string }>();
      for (const doc of legacyMeta as any[]) {
        const tid = doc.tradeId.toString();
        const existing = bestLegacyMeta.get(tid);
        if (!existing || this.resRank(doc.resolution) < this.resRank(existing.resolution)) {
          bestLegacyMeta.set(tid, { _id: doc._id, resolution: String(doc.resolution || '1') });
        }
      }

      const metaByTid = new Map(missingForLegacy.map((m) => [m.tid, m]));
      const chosenIds = Array.from(bestLegacyMeta.values()).map((m) => m._id);
      const CHUNK_SIZE = 10;

      for (let i = 0; i < chosenIds.length; i += CHUNK_SIZE) {
        const chunk = chosenIds.slice(i, i + CHUNK_SIZE);
        const docs = await TradeCandleSnapshot.find({ _id: { $in: chunk } })
          .select('tradeId symbol resolution provider candles')
          .lean();

        for (const snap of docs as any[]) {
          const tid = snap.tradeId.toString();
          const tm = metaByTid.get(tid);
          const rawCandles: ITradeCandle[] = Array.isArray(snap.candles) ? snap.candles : [];
          if (!tm || rawCandles.length === 0) continue;

          // Opportunistically populate shared MarketCandleDay vault (non-blocking)
          void this.upsertCandles(
            snap.symbol || tm.sym,
            snap.resolution || '1',
            rawCandles,
            snap.provider || 'LEGACY_MIGRATION'
          ).catch(() => {});

          const minMs = tm.entryMs ? tm.entryMs - 60_000 : undefined;
          const maxMs = tm.exitMs
            ? tm.exitMs + (allowPostExitCandles ? 48 * 3600_000 : 60_000)
            : undefined;

          let trimmed =
            minMs !== undefined || maxMs !== undefined
              ? rawCandles.filter((c) => {
                  const rawT = Number(c?.t ?? 0);
                  if (!Number.isFinite(rawT) || rawT <= 0) return false;
                  const tMs = rawT < 1e12 ? rawT * 1000 : rawT;
                  if (minMs !== undefined && tMs < minMs) return false;
                  if (maxMs !== undefined && tMs > maxMs) return false;
                  return true;
                })
              : rawCandles.slice(0, 1500);

          if (trimmed.length === 0 && rawCandles.length > 0) {
            trimmed = rawCandles.slice(0, 1500);
          }

          if (trimmed.length > 0) {
            bestSnapshotByTrade.set(tid, {
              resolution: String(snap.resolution || '1'),
              candles: trimmed,
            });
            totalActiveBars += trimmed.length;
            legacyHitCount += 1;
          }
        }

        onProgress?.(vaultHitCount + legacyHitCount, trades.length, totalActiveBars, 'LEGACY');
      }
    }

    return { bestSnapshotByTrade, totalActiveBars, vaultHitCount, legacyHitCount };
  }

  /**
   * Computes exact OHLC coverage health for a user's scoped closed trades.
   */
  static async getCoverageStats(
    userId: string,
    opts: { accountId?: string; symbol?: string; startDate?: string; endDate?: string } = {}
  ): Promise<IOhlcCoverageStats> {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };

    if (opts.accountId && opts.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(opts.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(opts.accountId);
    }
    if (opts.symbol && opts.symbol.trim().toUpperCase() !== 'ALL') {
      filter.symbol = new RegExp(`^${opts.symbol.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
    if (opts.startDate || opts.endDate) {
      filter.tradeDate = {};
      if (opts.startDate) filter.tradeDate.$gte = new Date(`${opts.startDate}T00:00:00.000Z`);
      if (opts.endDate) filter.tradeDate.$lte = new Date(`${opts.endDate}T23:59:59.999Z`);
    }

    const trades = await Trade.find(filter)
      .sort({ tradeDate: -1 })
      .limit(500)
      .select('_id symbol tradeDate entryTime exitTime')
      .lean();

    if (trades.length === 0) {
      return {
        totalTrades: 0,
        exact1mCount: 0,
        exact5mCount: 0,
        otherExactCount: 0,
        coveredCount: 0,
        missingCount: 0,
        coveragePercent: 100,
        vaultDaysCount: 0,
        missingTradeIds: [],
      };
    }

    const neededSymbols = new Set<string>();
    const neededDates = new Set<string>();
    const tradeIds = trades.map((t: any) => t._id);

    const parsed = trades.map((t: any) => {
      const sym = this.normalizeSymbol(t.symbol);
      const startMs = t.entryTime
        ? new Date(t.entryTime).getTime()
        : t.tradeDate
          ? new Date(t.tradeDate).getTime()
          : 0;
      const dateStr = startMs > 0 ? new Date(startMs).toISOString().slice(0, 10) : '';
      if (dateStr) {
        neededSymbols.add(sym);
        neededDates.add(dateStr);
      }
      return { tid: t._id.toString(), sym, dateStr };
    });

    const [vaultMeta, legacyMeta] = await Promise.all([
      MarketCandleDay.find({
        symbol: { $in: Array.from(neededSymbols) },
        date: { $in: Array.from(neededDates) },
      })
        .select('symbol date resolution')
        .lean(),
      TradeCandleSnapshot.find({
        userId: uId,
        tradeId: { $in: tradeIds },
      })
        .select('tradeId resolution')
        .lean(),
    ]);

    const bestVaultByKey = new Map<string, string>();
    for (const v of vaultMeta as any[]) {
      const k = `${v.symbol}|${v.date}`;
      const existing = bestVaultByKey.get(k);
      if (!existing || this.resRank(v.resolution) < this.resRank(existing)) {
        bestVaultByKey.set(k, this.normalizeResolution(v.resolution));
      }
    }

    const bestLegacyByTid = new Map<string, string>();
    for (const l of legacyMeta as any[]) {
      const tid = l.tradeId.toString();
      const existing = bestLegacyByTid.get(tid);
      if (!existing || this.resRank(l.resolution) < this.resRank(existing)) {
        bestLegacyByTid.set(tid, this.normalizeResolution(l.resolution));
      }
    }

    let exact1mCount = 0;
    let exact5mCount = 0;
    let otherExactCount = 0;
    const missingTradeIds: string[] = [];

    for (const p of parsed) {
      const vRes = p.dateStr ? bestVaultByKey.get(`${p.sym}|${p.dateStr}`) : undefined;
      const lRes = bestLegacyByTid.get(p.tid);
      const best =
        vRes && lRes
          ? this.resRank(vRes) <= this.resRank(lRes)
            ? vRes
            : lRes
          : vRes || lRes;

      if (!best) {
        missingTradeIds.push(p.tid);
      } else if (best === '1') {
        exact1mCount += 1;
      } else if (best === '5') {
        exact5mCount += 1;
      } else {
        otherExactCount += 1;
      }
    }

    const coveredCount = exact1mCount + exact5mCount + otherExactCount;
    const missingCount = missingTradeIds.length;
    const coveragePercent = trades.length > 0 ? Math.round((coveredCount / trades.length) * 100) : 100;

    return {
      totalTrades: trades.length,
      exact1mCount,
      exact5mCount,
      otherExactCount,
      coveredCount,
      missingCount,
      coveragePercent,
      vaultDaysCount: vaultMeta.length,
      missingTradeIds,
    };
  }

  /**
   * Safe read-only migration: copies existing legacy TradeCandleSnapshot docs into shared MarketCandleDay vault.
   * Never deletes any user trades or accounts.
   */
  static async migrateLegacySnapshotsToVault(
    userId?: string,
    maxSnapshots = 120
  ): Promise<{ scanned: number; daysUpdated: number; totalBarsStored: number }> {
    const query: any = {};
    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      query.userId = new mongoose.Types.ObjectId(userId);
    }

    const meta = await TradeCandleSnapshot.find(query)
      .sort({ fetchedAt: -1 })
      .limit(maxSnapshots)
      .select('_id')
      .lean();

    let scanned = 0;
    let daysUpdated = 0;
    let totalBarsStored = 0;
    const CHUNK = 10;

    for (let i = 0; i < meta.length; i += CHUNK) {
      const ids = meta.slice(i, i + CHUNK).map((m: any) => m._id);
      const docs = await TradeCandleSnapshot.find({ _id: { $in: ids } })
        .select('symbol resolution provider candles')
        .lean();

      for (const doc of docs as any[]) {
        scanned += 1;
        if (!Array.isArray(doc.candles) || doc.candles.length === 0) continue;
        const res = await this.upsertCandles(
          doc.symbol,
          doc.resolution || '1',
          doc.candles,
          doc.provider || 'LEGACY_MIGRATION'
        );
        daysUpdated += res.daysUpdated;
        totalBarsStored += res.totalBarsStored;
      }
    }

    return { scanned, daysUpdated, totalBarsStored };
  }
}
