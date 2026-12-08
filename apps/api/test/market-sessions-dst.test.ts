import { describe, it, expect } from 'vitest';
import { MarketSessionsService } from '../src/services/market-sessions.service.js';

describe('MarketSessionsService — Future-Proof IANA DST Schedule', () => {
  it('resolves Winter Standard Time (GMT / EST) accurately in December', () => {
    // Tue Dec 8, 2026 — UK GMT (UTC+0), US EST (UTC-5)
    const londonWin = MarketSessionsService.getSessionById('LONDON_OPEN', new Date('2026-12-08T08:00:00Z'), 'Asia/Kolkata');
    expect(londonWin.isDst).toBe(false);
    expect(londonWin.tzAbbr).toBe('GMT');
    expect(londonWin.openUtcStr).toBe('08:00 UTC');
    expect(londonWin.openDisplayStr).toBe('13:30 IST');
    expect(londonWin.isOpenTransitionWindow).toBe(true);
    expect(londonWin.displayName).toContain('08:00 UTC / 13:30 IST • GMT Winter');

    const nyWin = MarketSessionsService.getSessionById('NY_OPEN', new Date('2026-12-08T13:30:00Z'), 'Asia/Kolkata');
    expect(nyWin.isDst).toBe(false);
    expect(nyWin.tzAbbr).toBe('EST');
    expect(nyWin.openUtcStr).toBe('13:30 UTC');
    expect(nyWin.openDisplayStr).toBe('19:00 IST');
    expect(nyWin.isOpenTransitionWindow).toBe(true);
    expect(nyWin.displayName).toContain('13:30 UTC / 19:00 IST • EST Winter');

    const fixWin = MarketSessionsService.getSessionById('LONDON_FIX', new Date('2026-12-08T15:00:00Z'), 'Asia/Kolkata');
    expect(fixWin.openUtcStr).toBe('15:00 UTC');
    expect(fixWin.openDisplayStr).toBe('20:30 IST');
    expect(fixWin.isOpenTransitionWindow).toBe(true);
  });

  it('auto-shifts to Summer Daylight Saving Time (BST / EDT) in July', () => {
    // Wed Jul 15, 2026 — UK BST (UTC+1), US EDT (UTC-4)
    const londonSum = MarketSessionsService.getSessionById('LONDON_OPEN', new Date('2026-07-15T07:00:00Z'), 'Asia/Kolkata');
    expect(londonSum.isDst).toBe(true);
    expect(londonSum.tzAbbr).toBe('BST');
    expect(londonSum.openUtcStr).toBe('07:00 UTC');
    expect(londonSum.openDisplayStr).toBe('12:30 IST');
    expect(londonSum.isOpenTransitionWindow).toBe(true);
    expect(londonSum.displayName).toContain('07:00 UTC / 12:30 IST • BST Summer');

    // Old winter time (08:00 UTC) must NOT trigger London Open in summer
    const londonWrongWinterHour = MarketSessionsService.getSessionById(
      'LONDON_OPEN',
      new Date('2026-07-15T08:00:00Z'),
      'Asia/Kolkata'
    );
    expect(londonWrongWinterHour.isOpenTransitionWindow).toBe(false);
    expect(londonWrongWinterHour.isActiveNow).toBe(true);

    const nySum = MarketSessionsService.getSessionById('NY_OPEN', new Date('2026-07-15T12:30:00Z'), 'Asia/Kolkata');
    expect(nySum.isDst).toBe(true);
    expect(nySum.tzAbbr).toBe('EDT');
    expect(nySum.openUtcStr).toBe('12:30 UTC');
    expect(nySum.openDisplayStr).toBe('18:00 IST');
    expect(nySum.isOpenTransitionWindow).toBe(true);
    expect(nySum.displayName).toContain('12:30 UTC / 18:00 IST • EDT Summer');

    const fixSum = MarketSessionsService.getSessionById('LONDON_FIX', new Date('2026-07-15T14:00:00Z'), 'Asia/Kolkata');
    expect(fixSum.openUtcStr).toBe('14:00 UTC');
    expect(fixSum.openDisplayStr).toBe('19:30 IST');
    expect(fixSum.isOpenTransitionWindow).toBe(true);

    // Non-DST sessions stay identical in summer
    const nseSum = MarketSessionsService.getSessionById('NSE_OPEN', new Date('2026-07-15T03:45:00Z'), 'Asia/Kolkata');
    expect(nseSum.observesDst).toBe(false);
    expect(nseSum.openUtcStr).toBe('03:45 UTC');
    expect(nseSum.openDisplayStr).toBe('09:15 IST');
    expect(nseSum.isOpenTransitionWindow).toBe(true);
  });

  it('handles the March US-UK DST mismatch gap (US already EDT, UK still GMT)', () => {
    // Wed Mar 18, 2026: US sprung forward on Mar 8; UK does not spring forward until Mar 29
    const ref = new Date('2026-03-18T10:00:00Z');
    const regime = MarketSessionsService.getDstRegimeSummary(ref);
    expect(regime.ukAbbr).toBe('GMT');
    expect(regime.ukIsDst).toBe(false);
    expect(regime.usAbbr).toBe('EDT');
    expect(regime.usIsDst).toBe(true);

    const london = MarketSessionsService.getSessionById('LONDON_OPEN', new Date('2026-03-18T08:00:00Z'), 'Asia/Kolkata');
    expect(london.openUtcStr).toBe('08:00 UTC');
    expect(london.openDisplayStr).toBe('13:30 IST');
    expect(london.isOpenTransitionWindow).toBe(true);

    const ny = MarketSessionsService.getSessionById('NY_OPEN', new Date('2026-03-18T12:30:00Z'), 'Asia/Kolkata');
    expect(ny.openUtcStr).toBe('12:30 UTC');
    expect(ny.openDisplayStr).toBe('18:00 IST');
    expect(ny.isOpenTransitionWindow).toBe(true);
  });

  it('handles the late-October UK-US DST mismatch gap (UK back to GMT, US still EDT)', () => {
    // Wed Oct 28, 2026: UK fell back on Oct 25; US does not fall back until Nov 1
    const ref = new Date('2026-10-28T10:00:00Z');
    const regime = MarketSessionsService.getDstRegimeSummary(ref);
    expect(regime.ukAbbr).toBe('GMT');
    expect(regime.usAbbr).toBe('EDT');

    const london = MarketSessionsService.getSessionById('LONDON_OPEN', new Date('2026-10-28T08:00:00Z'), 'Asia/Kolkata');
    expect(london.openUtcStr).toBe('08:00 UTC');
    expect(london.isOpenTransitionWindow).toBe(true);

    const ny = MarketSessionsService.getSessionById('NY_OPEN', new Date('2026-10-28T12:30:00Z'), 'Asia/Kolkata');
    expect(ny.openUtcStr).toBe('12:30 UTC');
    expect(ny.isOpenTransitionWindow).toBe(true);
  });

  it('skips weekends cleanly and handles midnight UTC wraparound for Tokyo Open', () => {
    // Saturday Jul 18, 2026 at 07:00 UTC — must NOT fire London Open
    const satLondon = MarketSessionsService.getSessionById('LONDON_OPEN', new Date('2026-07-18T07:00:00Z'));
    expect(satLondon.isWeekday).toBe(false);
    expect(satLondon.isOpenTransitionWindow).toBe(false);
    expect(satLondon.isActiveNow).toBe(false);

    // Sunday Dec 13, 2026 at 23:59 UTC is ALREADY Monday Dec 14 08:59 JST in Tokyo!
    const tokyoPreOpen = MarketSessionsService.getSessionById('ASIAN_OPEN', new Date('2026-12-13T23:59:00Z'));
    expect(tokyoPreOpen.isWeekday).toBe(true);
    expect(tokyoPreOpen.exchangeDateStr).toBe('2026-12-14');
    expect(tokyoPreOpen.isOpenTransitionWindow).toBe(true);
  });
});
