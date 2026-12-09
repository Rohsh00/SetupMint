import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import mongoose from 'mongoose';
import { buildApp } from '../src/server.js';
import { connectDatabase } from '../src/db/connection.js';
import { User, TradingAccount, Trade, Attachment, DailyJournal } from '../src/db/models/index.js';
import { AiVoiceSynthesisService } from '../src/services/ai-voice-synthesis.service.js';
import { AiCoachService } from '../src/services/ai-coach.service.js';
import { AiWeeklyReviewService } from '../src/services/ai-weekly-review.service.js';
import { AiCopilotService } from '../src/services/ai-copilot.service.js';
import { AiGatewayService } from '../src/services/ai-gateway.service.js';

describe('AI Voice Synthesis, Writing Assistant, Rule Promoter & Mindset Warnings', () => {
  let app: any;
  let token = '';
  let userId = '';
  let inrAccountId = '';
  let usdAccountId = '';
  let inrTradeId = '';
  let usdTradeId = '';

  const testEmail = `voice-synthesis-${Date.now()}@test.local`;
  const testDate = '2026-12-09';

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    // Register isolated ephemeral test user
    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Voice Synthesis Tester',
        email: testEmail,
        password: 'TestPassword@123',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    token = regBody.data?.token || regBody.token;
    userId = regBody.data?.user?.id || regBody.user?.id;

    // Create two accounts with different currencies (INR + USD) to verify Zero Cross-Currency Aggregation
    const inrAcc = await TradingAccount.create({
      userId,
      name: 'FYERS Synthesis Test',
      broker: 'FYERS',
      accountType: 'EQUITY',
      baseCurrency: 'INR',
      initialBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      status: 'ACTIVE',
    });
    inrAccountId = inrAcc._id.toString();

    const usdAcc = await TradingAccount.create({
      userId,
      name: 'The5ers Synthesis Test',
      broker: 'THE5ERS',
      accountType: 'PROP_FIRM',
      baseCurrency: 'USD',
      initialBalance: mongoose.Types.Decimal128.fromString('50000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('50000.00'),
      status: 'ACTIVE',
    });
    usdAccountId = usdAcc._id.toString();

    // Create two trades on testDate (one INR, one USD)
    const inrTrade = await Trade.create({
      userId,
      accountId: inrAccountId,
      symbol: 'CRUDEOILMINI',
      assetClass: 'COMMODITY',
      exchange: 'MCX',
      marketSegment: 'MCX',
      direction: 'SHORT',
      status: 'CLOSED',
      currency: 'INR',
      tradeDate: new Date(`${testDate}T09:00:00.000Z`),
      entryTime: new Date(`${testDate}T09:00:00.000Z`),
      exitTime: new Date(`${testDate}T11:30:00.000Z`),
      simpleExecution: { entryPrice: 6200, exitPrice: 6220, quantity: 10 },
      calculated: {
        grossPnL: -1200,
        totalCosts: 42,
        netPnL: -1242,
        realizedRMultiple: -0.25,
        outcome: 'LOSS',
        closedQuantity: 10,
        openQuantity: 0,
        averageEntryPrice: 6200,
        averageExitPrice: 6220,
      },
    });
    inrTradeId = inrTrade._id.toString();

    const usdTrade = await Trade.create({
      userId,
      accountId: usdAccountId,
      symbol: 'XAUUSD',
      assetClass: 'FOREX',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      direction: 'LONG',
      status: 'CLOSED',
      currency: 'USD',
      tradeDate: new Date(`${testDate}T14:00:00.000Z`),
      entryTime: new Date(`${testDate}T14:00:00.000Z`),
      exitTime: new Date(`${testDate}T15:00:00.000Z`),
      simpleExecution: { entryPrice: 2650, exitPrice: 2665, quantity: 1 },
      calculated: {
        grossPnL: 150,
        totalCosts: 5,
        netPnL: 145,
        realizedRMultiple: 1.5,
        outcome: 'WIN',
        closedQuantity: 1,
        openQuantity: 0,
        averageEntryPrice: 2650,
        averageExitPrice: 2665,
      },
    });
    usdTradeId = usdTrade._id.toString();

    // Seed 3-stage voice notes on the INR trade + 1 voice note on the USD trade
    await Attachment.create([
      {
        userId,
        accountId: inrAccountId,
        tradeId: inrTradeId,
        originalName: 'pre.webm',
        storedFilename: `test-pre-${Date.now()}.webm`,
        mimeType: 'audio/webm',
        sizeBytes: 1024,
        category: 'VOICE_NOTE',
        voiceMeta: {
          recordedPhase: 'PRE_TRADE',
          source: 'WEB_MIC',
          durationSeconds: 18,
          journalDate: testDate,
          transcript: 'Shorting CRUDEOILMINI at resistance with tight stop above swing high.',
          transcriptionStatus: 'COMPLETED',
          emotionalState: 'CALM',
          disciplineScore: 5,
          identifiedMistakes: [],
          lessonsLearned: 'Enter only at key resistance levels.',
        },
      },
      {
        userId,
        accountId: inrAccountId,
        tradeId: inrTradeId,
        originalName: 'mid.webm',
        storedFilename: `test-mid-${Date.now()}.webm`,
        mimeType: 'audio/webm',
        sizeBytes: 1024,
        category: 'VOICE_NOTE',
        voiceMeta: {
          recordedPhase: 'IN_TRADE',
          source: 'TELEGRAM',
          durationSeconds: 22,
          journalDate: testDate,
          transcript: 'Trade is in good profit now, feeling hesitant about booking partials.',
          transcriptionStatus: 'COMPLETED',
          emotionalState: 'FRUSTRATED',
          disciplineScore: 3,
          identifiedMistakes: ['FAILED_TO_TRAIL_SL'],
        },
      },
      {
        userId,
        accountId: inrAccountId,
        tradeId: inrTradeId,
        originalName: 'post.webm',
        storedFilename: `test-post-${Date.now()}.webm`,
        mimeType: 'audio/webm',
        sizeBytes: 1024,
        category: 'VOICE_NOTE',
        voiceMeta: {
          recordedPhase: 'POST_TRADE',
          source: 'TELEGRAM',
          durationSeconds: 23,
          journalDate: testDate,
          transcript: 'This trade was in profit, but I hoped for more and did not book profits, ending in a loss.',
          transcriptionStatus: 'COMPLETED',
          emotionalState: 'FRUSTRATED',
          disciplineScore: 2,
          identifiedMistakes: ['DID_NOT_BOOK_PROFIT', 'ROUND_TRIP_GIVEBACK'],
          lessonsLearned: 'Always lock in partial profits when the trade reaches +1.5R.',
        },
      },
      {
        userId,
        accountId: usdAccountId,
        tradeId: usdTradeId,
        originalName: 'gold-post.webm',
        storedFilename: `test-gold-${Date.now()}.webm`,
        mimeType: 'audio/webm',
        sizeBytes: 1024,
        category: 'VOICE_NOTE',
        voiceMeta: {
          recordedPhase: 'POST_TRADE',
          source: 'WEB_MIC',
          durationSeconds: 15,
          journalDate: testDate,
          transcript: 'Clean XAUUSD breakout long, trailed stop smoothly and locked +1.5R.',
          transcriptionStatus: 'COMPLETED',
          emotionalState: 'CONFIDENT',
          disciplineScore: 5,
          identifiedMistakes: [],
          lessonsLearned: 'Trailing stop behind structure preserves green days.',
        },
      },
    ]);

    // Force deterministic fallback (no external Gemini network calls during CI tests)
    vi.spyOn(AiGatewayService, 'execute').mockRejectedValue(new Error('TEST_OFFLINE_FALLBACK'));
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (userId) {
      await Attachment.deleteMany({ userId });
      await DailyJournal.deleteMany({ userId });
      await Trade.deleteMany({ userId });
      await TradingAccount.deleteMany({ userId });
      await User.deleteOne({ _id: userId });
    }
    if (app) {
      await app.close();
    }
  });

  it('Feature #8: detects Pre-Trade mindset warnings for tilted emotions / risky mistakes and stays quiet when calm', () => {
    const warnEmotion = AiVoiceSynthesisService.detectPreTradeMindsetWarning({
      recordedPhase: 'PRE_TRADE',
      emotionalState: 'FRUSTRATED',
      identifiedMistakes: [],
    });
    expect(warnEmotion).toBeTruthy();
    expect(warnEmotion).toContain('FRUSTRATED');

    const warnMistake = AiVoiceSynthesisService.detectPreTradeMindsetWarning({
      recordedPhase: 'PRE_TRADE',
      emotionalState: 'CALM',
      identifiedMistakes: ['FOMO_ENTRY'],
    });
    expect(warnMistake).toBeTruthy();
    expect(warnMistake).toContain('Fomo Entry');

    const calmSafe = AiVoiceSynthesisService.detectPreTradeMindsetWarning({
      recordedPhase: 'PRE_TRADE',
      emotionalState: 'CALM',
      identifiedMistakes: [],
    });
    expect(calmSafe).toBeUndefined();

    const postSafe = AiVoiceSynthesisService.detectPreTradeMindsetWarning({
      recordedPhase: 'POST_TRADE',
      emotionalState: 'FRUSTRATED',
      identifiedMistakes: ['FOMO_ENTRY'],
    });
    expect(postSafe).toBeUndefined();
  });

  it('Feature #3: POST /api/v1/voice-notes/summarize (VOICE_DIGEST) summarizes scripts with strict per-currency isolation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes/summarize',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        mode: 'VOICE_DIGEST',
        startDate: testDate,
        endDate: testDate,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.voiceCount).toBe(4);
    // Strict per-currency isolation: INR and USD must remain separate keys!
    expect(body.data.byCurrency.INR).toBe(-1242);
    expect(body.data.byCurrency.USD).toBe(145);
    expect(body.data.goldenLessons.length).toBeGreaterThanOrEqual(2);
    expect(body.data.actionableRules.length).toBeGreaterThanOrEqual(1);
    expect(body.data.topMistakes.some((m: any) => m.mistake === 'DID_NOT_BOOK_PROFIT')).toBe(true);
  });

  it('Feature #1: POST /api/v1/voice-notes/summarize (DAILY_JOURNAL) synthesizes and applies to DailyJournal', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes/summarize',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        mode: 'DAILY_JOURNAL',
        date: testDate,
        accountId: inrAccountId,
        applyToJournal: true,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.voiceCount).toBe(3);
    expect(body.data.tradesCount).toBe(1);
    expect(body.data.byCurrency.INR).toBe(-1242);
    expect(body.data.emotionalArc).toContain('CALM');
    expect(body.data.emotionalArc).toContain('FRUSTRATED');
    expect(body.data.appliedToJournal).toBe(true);

    const savedJournal = await DailyJournal.findOne({ userId, date: testDate, scopeKey: inrAccountId }).lean();
    expect(savedJournal).toBeTruthy();
    expect(savedJournal?.lessonsLearned).toContain('Always lock in partial profits');
  });

  it('Feature #2: POST /api/v1/voice-notes/summarize (TRADE_STORY) audits 3-stage drift and applies rationale', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes/summarize',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        mode: 'TRADE_STORY',
        tradeId: inrTradeId,
        applyToTrade: true,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.voiceCount).toBe(3);
    expect(body.data.stagesCovered).toEqual(['PRE_TRADE', 'IN_TRADE', 'POST_TRADE']);
    expect(body.data.planVsExecutionDrift).toBe('MAJOR_DRIFT');
    expect(body.data.emotionalJourney.before).toBe('CALM');
    expect(body.data.emotionalJourney.during).toBe('FRUSTRATED');
    expect(body.data.emotionalJourney.after).toBe('FRUSTRATED');
    expect(body.data.appliedToTrade).toBe(true);

    const updatedTrade: any = await Trade.findById(inrTradeId).lean();
    expect(updatedTrade?.thesis?.entryRationale).toContain('CRUDEOILMINI');
    expect(updatedTrade?.psychology?.lessonsLearned).toContain('Always lock in partial profits');
  });

  it('Feature #6: POST /api/v1/journal/ai-write supports POLISH_ENGLISH, EXPAND_BULLETS, and EXTRACT_RULE', async () => {
    const polishRes = await app.inject({
      method: 'POST',
      url: '/api/v1/journal/ai-write',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        action: 'POLISH_ENGLISH',
        text: 'today trade was good but i not book profit',
      },
    });
    expect(polishRes.statusCode).toBe(200);
    expect(polishRes.json().data.resultText).toMatch(/^Today/);

    const expandRes = await app.inject({
      method: 'POST',
      url: '/api/v1/journal/ai-write',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        action: 'EXPAND_BULLETS',
        text: '- good crude short\n- forgot to trail sl',
      },
    });
    expect(expandRes.statusCode).toBe(200);
    expect(expandRes.json().data.resultText).toContain('good crude short.');

    const ruleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/journal/ai-write',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        action: 'EXTRACT_RULE',
        text: 'I must move my stop loss to breakeven once a trade hits 1.5R.',
      },
    });
    expect(ruleRes.statusCode).toBe(200);
    expect(ruleRes.json().data.extractedRule?.label).toBeTruthy();
  });

  it('Feature #7: POST /api/v1/voice-notes/promote-rule appends to Pre-Trade Checklist with case-insensitive deduplication', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes/promote-rule',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        label: 'Lock partial profits at +1.5R on intraday commodities',
        category: 'EXECUTION',
      },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().data.added).toBe(true);
    expect(first.json().data.duplicate).toBe(false);

    const dup = await app.inject({
      method: 'POST',
      url: '/api/v1/voice-notes/promote-rule',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        label: '  lock partial profits at +1.5R on intraday commodities  ',
        category: 'EXECUTION',
      },
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json().data.added).toBe(false);
    expect(dup.json().data.duplicate).toBe(true);

    const refreshedUser: any = await User.findById(userId).select('preTradeChecklistSettings').lean();
    const matching = (refreshedUser?.preTradeChecklistSettings?.globalRules || []).filter(
      (r: any) => r.label.toLowerCase() === 'lock partial profits at +1.5r on intraday commodities'
    );
    expect(matching.length).toBe(1);
  });

  it('Features #3, #4, #5: AI Coach, Weekly Review, and Copilot ingest spoken voice transcripts', async () => {
    const userDoc: any = await User.findById(userId).lean();
    // Ensure offline quant fallback is used deterministically
    const coachDebrief = await AiCoachService.generateDebrief({
      date: testDate,
      trades: await Trade.find({ userId, accountId: inrAccountId }).lean(),
      scopeKey: inrAccountId,
      user: { ...userDoc, aiSettings: { enabled: false } },
    });
    expect(coachDebrief.strengths.some((s) => s.includes('voice reflection'))).toBe(true);

    const weekly = await AiWeeklyReviewService.getOrGenerateWeeklySummary({
      userId,
      week: '2026-W50',
      accountId: inrAccountId,
    });
    expect(weekly.executiveSummary).toContain('voice reflection');

    const copilotRes = await AiCopilotService.askCopilot(userId, {
      question: 'What did I say in my recent voice notes?',
      accountId: inrAccountId,
    });
    expect(copilotRes.message.content).toContain('Voice Vault Intelligence');
    expect(copilotRes.message.content).toContain('CRUDEOILMINI');
  });
});
