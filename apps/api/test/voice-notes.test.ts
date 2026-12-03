import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import { Readable } from 'stream';
import { buildApp } from '../src/server.js';
import { connectDatabase } from '../src/db/connection.js';
import { User, TradingAccount, Trade, Attachment, DailyJournal } from '../src/db/models/index.js';
import { setStorageForTests } from '../src/storage/index.js';
import { assertValidKey, type IStorageProvider } from '../src/storage/types.js';

class InMemoryTestStorage implements IStorageProvider {
  readonly files = new Map<string, { buffer: Buffer; mimeType: string }>();

  async save(filename: string, buffer: Buffer, mimeType: string): Promise<void> {
    assertValidKey(filename);
    this.files.set(filename, { buffer: Buffer.from(buffer), mimeType });
  }

  async read(filename: string): Promise<NodeJS.ReadableStream> {
    assertValidKey(filename);
    const entry = this.files.get(filename);
    if (!entry) {
      const err: any = new Error(`File not found: ${filename}`);
      err.code = 'FILE_NOT_FOUND';
      throw err;
    }
    return Readable.from(entry.buffer);
  }

  async delete(filename: string): Promise<void> {
    assertValidKey(filename);
    this.files.delete(filename);
  }

  async exists(filename: string): Promise<boolean> {
    assertValidKey(filename);
    return this.files.has(filename);
  }
}

describe('Voice Vault & Trade Voice Reflections API', () => {
  let app: any;
  let storage: InMemoryTestStorage;
  let token = '';
  let userId = '';
  let accountAId = '';
  let accountBId = '';
  let tradeAId = '';
  let tradeBId = '';

  const testEmail = `voice-vault-${Date.now()}@test.local`;

  beforeAll(async () => {
    await connectDatabase();
    storage = new InMemoryTestStorage();
    setStorageForTests(storage);

    app = await buildApp();
    await app.ready();

    // Register ephemeral isolated test user
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Voice Vault Tester',
        email: testEmail,
        password: 'TestPassword@123',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    token = regBody.data?.token || regBody.token;
    userId = regBody.data?.user?.id || regBody.user?.id;

    // Create two accounts to verify strict account-scope isolation
    const accA = await TradingAccount.create({
      userId,
      name: 'Elefin Voice Test',
      broker: 'ELEFIN',
      accountType: 'FOREX',
      baseCurrency: 'USD',
      initialBalance: mongoose.Types.Decimal128.fromString('10000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('10000.00'),
      status: 'ACTIVE',
    });
    accountAId = accA._id.toString();

    const accB = await TradingAccount.create({
      userId,
      name: 'FYERS Voice Test',
      broker: 'FYERS',
      accountType: 'FUTURES_OPTIONS',
      baseCurrency: 'INR',
      initialBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      status: 'ACTIVE',
    });
    accountBId = accB._id.toString();

    const today = new Date();
    const tA = await Trade.create({
      userId,
      accountId: accA._id,
      symbol: 'XAUUSD',
      assetClass: 'FOREX',
      exchange: 'FOREX',
      marketSegment: 'FOREX',
      currency: 'USD',
      direction: 'SHORT',
      status: 'CLOSED',
      tradeDate: today,
      entryTime: today,
      exitTime: today,
      executionMode: 'SIMPLE',
      simpleExecution: { entryPrice: 3688, exitPrice: 3671, quantity: 0.04, contractMultiplier: 100 },
      calculated: { grossPnL: 68, totalCosts: 0, netPnL: 68, realizedRMultiple: 4.5, outcome: 'WIN', closedQuantity: 0.04, openQuantity: 0 },
      screenshotIds: [],
      tags: ['MT5'],
    });
    tradeAId = tA._id.toString();

    const tB = await Trade.create({
      userId,
      accountId: accB._id,
      symbol: 'NIFTY',
      assetClass: 'OPTIONS',
      exchange: 'NSE',
      marketSegment: 'NSE_FNO',
      currency: 'INR',
      direction: 'LONG',
      status: 'CLOSED',
      tradeDate: today,
      entryTime: today,
      exitTime: today,
      executionMode: 'SIMPLE',
      simpleExecution: { entryPrice: 120, exitPrice: 100, quantity: 75, contractMultiplier: 1 },
      calculated: { grossPnL: -1500, totalCosts: 50, netPnL: -1550, realizedRMultiple: -1.0, outcome: 'LOSS', closedQuantity: 75, openQuantity: 0 },
      screenshotIds: [],
      tags: ['FYERS'],
    });
    tradeBId = tB._id.toString();
  });

  afterAll(async () => {
    // STRICT TEST ISOLATION: clean up ONLY this ephemeral test user's documents
    if (userId) {
      const uOid = new mongoose.Types.ObjectId(userId);
      await Attachment.deleteMany({ userId: uOid });
      await Trade.deleteMany({ userId: uOid });
      await DailyJournal.deleteMany({ userId: uOid });
      await TradingAccount.deleteMany({ userId: uOid });
      await User.deleteOne({ _id: uOid });
    }
    setStorageForTests(null);
    if (app) await app.close();
  });

  it('creates a voice note linked to Trade A, updates voiceNoteCount, and supports hasVoiceNotes filter', async () => {
    const fakeAudioBase64 = Buffer.from('FAKE_WEBM_AUDIO_PAYLOAD_12345').toString('base64');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        audioBase64: fakeAudioBase64,
        mimeType: 'audio/webm;codecs=opus',
        durationSeconds: 14,
        tradeId: tradeAId,
        recordedPhase: 'POST_TRADE',
        title: 'Gold short patience review',
        caption: 'Held my runner past 3R without moving SL prematurely.',
        source: 'WEB_MIC',
      },
    });

    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().data;
    expect(created.tradeId).toBe(tradeAId);
    expect(created.accountId).toBe(accountAId);
    expect(created.durationSeconds).toBe(14);
    expect(created.title).toBe('Gold short patience review');
    expect(created.source).toBe('WEB_MIC');
    expect(created.trade?.symbol).toBe('XAUUSD');

    // Verify Trade A voiceNoteCount incremented to 1
    const tradeADoc = await Trade.findById(tradeAId).lean();
    expect(tradeADoc?.voiceNoteCount).toBe(1);

    // Verify GET /api/v1/trades?hasVoiceNotes=true returns ONLY Trade A
    const filteredTradesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/trades?hasVoiceNotes=true',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(filteredTradesRes.statusCode).toBe(200);
    const filteredTrades = filteredTradesRes.json().data;
    expect(filteredTrades.length).toBe(1);
    expect(filteredTrades[0].id).toBe(tradeAId);
    expect(filteredTrades[0].voiceNoteCount).toBe(1);

    // Verify account scope isolation on GET /api/v1/voice-notes
    const scopedARes = await app.inject({
      method: 'GET',
      url: `/api/v1/voice-notes?accountId=${accountAId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(scopedARes.statusCode).toBe(200);
    expect(scopedARes.json().data.voiceNotes.length).toBe(1);

    const scopedBRes = await app.inject({
      method: 'GET',
      url: `/api/v1/voice-notes?accountId=${accountBId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(scopedBRes.statusCode).toBe(200);
    expect(scopedBRes.json().data.voiceNotes.length).toBe(0);

    // Verify audio stream endpoint serves stored audio
    const streamRes = await app.inject({
      method: 'GET',
      url: created.streamUrl,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.rawPayload.toString()).toBe('FAKE_WEBM_AUDIO_PAYLOAD_12345');

    // Verify PATCH re-linking from Trade A -> Trade B updates voiceNoteCount on BOTH trades + pins Golden Lesson
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/voice-notes/${created.id}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        tradeId: tradeBId,
        isPinned: true,
        transcript: 'Reassigned to NIFTY loss review: cut losers faster.',
        lessonsLearned: 'Respect initial hard stop loss.',
        emotionalState: 'FRUSTRATED',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json().data;
    expect(patched.tradeId).toBe(tradeBId);
    expect(patched.accountId).toBe(accountBId);
    expect(patched.isPinned).toBe(true);
    expect(patched.transcriptionStatus).toBe('COMPLETED');
    expect(patched.emotionalState).toBe('FRUSTRATED');

    const [afterA, afterB] = await Promise.all([
      Trade.findById(tradeAId).lean(),
      Trade.findById(tradeBId).lean(),
    ]);
    expect(afterA?.voiceNoteCount).toBe(0);
    expect(afterB?.voiceNoteCount).toBe(1);

    // Verify Journal Calendar includes voiceNotesCount and day detail includes voiceNotes
    const todayStr = new Date().toISOString().slice(0, 10);
    const ymStr = todayStr.slice(0, 7);
    const calRes = await app.inject({
      method: 'GET',
      url: `/api/v1/journal/calendar?yearMonth=${ymStr}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(calRes.statusCode).toBe(200);
    const todayCal = calRes.json().data.days.find((d: any) => d.date === todayStr);
    expect(todayCal?.voiceNotesCount).toBeGreaterThanOrEqual(1);

    const dayRes = await app.inject({
      method: 'GET',
      url: `/api/v1/journal/${todayStr}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dayRes.statusCode).toBe(200);
    expect(dayRes.json().data.voiceNotes.length).toBeGreaterThanOrEqual(1);

    // Verify DELETE cleans up R2 object, Attachment doc, and resets Trade B voiceNoteCount to 0
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/voice-notes/${created.id}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.statusCode).toBe(200);

    const finalB = await Trade.findById(tradeBId).lean();
    expect(finalB?.voiceNoteCount).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('creates an EOD_BRIEF closing voice note with currency-isolated day summary, eodOnly filter, and hasEodVoiceBrief calendar flag', async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const ymStr = todayStr.slice(0, 7);
    const fakeAudioBase64 = Buffer.from('FAKE_EOD_BRIEF_AUDIO_999').toString('base64');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        audioBase64: fakeAudioBase64,
        mimeType: 'audio/webm;codecs=opus',
        durationSeconds: 45,
        recordedPhase: 'EOD_BRIEF',
        journalDate: todayStr,
        caption: 'Closed all trades for today. Gold worked well, NIFTY stopped out cleanly.',
        source: 'WEB_MIC',
      },
    });

    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().data;
    expect(created.recordedPhase).toBe('EOD_BRIEF');
    expect(created.tradeId).toBeUndefined();
    expect(created.journalDate).toBe(todayStr);
    // Currency-isolated EOD summary across Trade A (USD +68) and Trade B (INR -1550)
    expect(created.eodSummary).toBeDefined();
    expect(created.eodSummary.tradesCount).toBe(2);
    expect(created.eodSummary.winCount).toBe(1);
    expect(created.eodSummary.lossCount).toBe(1);
    expect(created.eodSummary.byCurrency.USD).toBe(68);
    expect(created.eodSummary.byCurrency.INR).toBe(-1550);

    // Filter with eodOnly=true
    const eodListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/voice-notes?eodOnly=true',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(eodListRes.statusCode).toBe(200);
    expect(eodListRes.json().data.summary.eodBriefCount).toBe(1);
    expect(eodListRes.json().data.voiceNotes.length).toBe(1);

    // Update tomorrow's plan
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/voice-notes/${created.id}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: { nextDayPlan: 'Attach hard SL at order entry on every Gold setup.' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.nextDayPlan).toBe('Attach hard SL at order entry on every Gold setup.');

    // Verify calendar tile sets hasEodVoiceBrief = true
    const calRes = await app.inject({
      method: 'GET',
      url: `/api/v1/journal/calendar?yearMonth=${ymStr}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(calRes.statusCode).toBe(200);
    const todayCal = calRes.json().data.days.find((d: any) => d.date === todayStr);
    expect(todayCal?.hasEodVoiceBrief).toBe(true);

    // Cleanup
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/voice-notes/${created.id}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.statusCode).toBe(200);
  });
});
