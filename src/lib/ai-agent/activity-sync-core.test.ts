import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeEffectiveSyncCutoffMs,
  computePerChannelDraftLookbackMs,
  computePerChannelSyncCutoffMs,
  detectExternalOffSystemReferences,
  evaluateBoardCardActivitySync,
  isMeaningfulSyncCandidate,
  isSubstantiveSyncActivityLog,
  mergeSyncedThroughByChannel,
  normalizeActivitySyncDraftText,
  parseActivitySyncStoredState,
} from './activity-sync-core';
import { detectExplicitChannelFocus } from './cross-channel-core';
import {
  formatDealWorkingMemoryForPrompt,
  mergeDealWorkingMemory,
  parseDealWorkingMemory,
} from './memory-profile';

describe('Deal Core Memory (living dealGoal, anti-poisoning, overwrite slots)', () => {
  it('supports dynamic goal pivot and overwrites old specs cleanly without append contradictions', () => {
    const initial = mergeDealWorkingMemory(
      null,
      {
        dealGoal: 'สอบถาม packaging กระปุก 30ml',
        currentSpecs: 'กระปุก 30ml MOQ 10,000 ชิ้น',
        goalSource: 'Activity · 01 พ.ย. 2569',
        newDealFacts: ['ลูกค้าขอสีส้มฝาเงิน'],
      },
      '2026-11-01T10:00:00Z'
    );

    const pivoted = mergeDealWorkingMemory(
      initial,
      {
        dealGoal: 'เดิม: สอบถาม packaging → ปัจจุบัน: ผลิต OEM ครีมรักแร้ 88 (รอโอนมัดจำ 50%)',
        currentSpecs: 'ครีมรักแร้ 88 · 10,008 ชิ้น (139 ลัง) · 36.6 บ./ชิ้น · 50/50',
        goalSource: 'Activity + LINE · 21 ธ.ค. 2569',
      },
      '2026-12-21T11:00:00Z'
    );

    assert.equal(
      pivoted.dealGoal,
      'เดิม: สอบถาม packaging → ปัจจุบัน: ผลิต OEM ครีมรักแร้ 88 (รอโอนมัดจำ 50%)'
    );
    assert.equal(
      pivoted.currentSpecs,
      'ครีมรักแร้ 88 · 10,008 ชิ้น (139 ลัง) · 36.6 บ./ชิ้น · 50/50'
    );
    assert.equal(pivoted.goalSource, 'Activity + LINE · 21 ธ.ค. 2569');
    assert.deepEqual(pivoted.knownDealFacts, ['ลูกค้าขอสีส้มฝาเงิน']);

    const promptBlock = formatDealWorkingMemoryForPrompt(pivoted);
    assert.ok(promptBlock?.includes('Living Goal'));
    assert.ok(promptBlock?.includes('36.6 บ./ชิ้น'));
    assert.ok(promptBlock?.includes('หลักฐานดิบ'));
  });

  it('blocks multi-deal external chat from poisoning dealGoal when allowGoalOverwrite is false', () => {
    const existing = parseDealWorkingMemory({
      dealGoal: 'ผลิต OEM Body Lotion & Cream (รอสรุปชื่อสินค้าและ Artwork)',
      currentSpecs: 'Body Lotion & Cream · รอ Artwork',
      goalSource: 'Activity · 17 ธ.ค. 2569',
      openCustomerQuestions: [],
      knownDealFacts: [],
    });

    const guarded = mergeDealWorkingMemory(existing, {
      dealGoal: 'เก็บยอดค้าง 825,322.75 บาท (ดีลอื่น)',
      currentSpecs: 'Invoice 1,656,720 THB',
      goalSource: 'WhatsApp · 22 ธ.ค. 2569',
      allowGoalOverwrite: false,
      addOpenQuestions: ['ลูกค้ารอคอนเฟิร์มชื่อสินค้า'],
    });

    assert.equal(guarded.dealGoal, existing.dealGoal);
    assert.equal(guarded.currentSpecs, existing.currentSpecs);
    assert.deepEqual(guarded.openCustomerQuestions, ['ลูกค้ารอคอนเฟิร์มชื่อสินค้า']);
  });
});

describe('Prompt Channel Focus Router (Unified AI Mode)', () => {
  it('routes single-channel natural-language prompts and keeps multi-channel asks unified', () => {
    assert.equal(detectExplicitChannelFocus('อ่านใน gmail ให้หน่อยว่าลูกค้าตอบอะไร'), 'gmail');
    assert.equal(detectExplicitChannelFocus('สรุปที่คุยกันทาง LINE ล่าสุดให้ที'), 'line');
    assert.equal(detectExplicitChannelFocus('ค้นหาเฉพาะใน WhatsApp เรื่องมัดจำ'), 'whatsapp');
    assert.equal(detectExplicitChannelFocus('ดูเฉพาะ Activity เท่านั้น'), 'activity');

    assert.equal(detectExplicitChannelFocus('ทำไงดี'), null);
    assert.equal(detectExplicitChannelFocus('เทียบข้อมูลใน Activity กับ WhatsApp ให้หน่อย'), null);
    assert.equal(detectExplicitChannelFocus('สรุปทุกช่องทางแล้วเช็ค LINE กับ Gmail'), null);
  });
});

describe('Activity Sync Core (Pre-Cutoff 3-Layer Fix, Per-Channel Watermarks & Blind Spots)', () => {
  it('excludes [DUE DATE:...] and [TIER:0H] posts from acting as sync watermarks', () => {
    assert.equal(
      isSubstantiveSyncActivityLog('[DUE DATE: 02 Feb 2027] Reason: รอโหลด Treatment'),
      false
    );
    assert.equal(isSubstantiveSyncActivityLog('[TIER:0H] โอเคครับ'), false);
    assert.equal(
      isSubstantiveSyncActivityLog('[TIER:27H:PROGRESS] ส่งใบเสนอราคาใหม่แล้ว'),
      true
    );
    assert.equal(
      isSubstantiveSyncActivityLog('[TIER:27H:OUTREACH] ทักลูกค้าทาง WhatsApp'),
      true
    );
  });

  it('isolates per-channel watermarks, enforces 14-day ceiling, and enforces Hard Floor on 7-day lookback', () => {
    const nowMs = Date.parse('2026-12-24T09:00:00Z');
    const synced = mergeSyncedThroughByChannel({}, ['LINE'], '2026-12-21T11:00:00Z');

    // Syncing LINE advances LINE watermark without touching WHATSAPP or GMAIL
    assert.equal(
      computePerChannelSyncCutoffMs({
        channel: 'LINE',
        latestSubstantiveActivityAtIso: '2026-12-15T06:00:00Z',
        dismissedUntilIso: null,
        syncedThroughByChannel: synced,
        nowMs,
      }),
      Date.parse('2026-12-21T11:00:00Z')
    );
    assert.equal(
      computePerChannelSyncCutoffMs({
        channel: 'GMAIL',
        latestSubstantiveActivityAtIso: '2026-12-15T06:00:00Z',
        dismissedUntilIso: null,
        syncedThroughByChannel: synced,
        nowMs,
      }),
      Date.parse('2026-12-15T06:00:00Z')
    );

    // 14-day ceiling prevents surfacing 6-month-old chats when Activity is very old
    assert.equal(
      computePerChannelSyncCutoffMs({
        channel: 'WHATSAPP',
        latestSubstantiveActivityAtIso: '2026-06-01T00:00:00Z',
        dismissedUntilIso: null,
        syncedThroughByChannel: {},
        nowMs,
      }),
      nowMs - 14 * 86_400_000
    );

    // 7-day catch-up lookback reaches back 7 days before Activity (22 Dec -> 15 Dec) on unsynced WA
    assert.equal(
      computePerChannelDraftLookbackMs({
        channel: 'WHATSAPP',
        latestSubstantiveActivityAtIso: '2026-12-22T06:45:00Z',
        dismissedUntilIso: null,
        syncedThroughByChannel: synced,
        nowMs,
      }),
      Date.parse('2026-12-15T06:45:00Z')
    );

    // Hard Floor: LINE already synced through 21 Dec -> 7-day lookback MUST NOT cross back before 21 Dec
    assert.equal(
      computePerChannelDraftLookbackMs({
        channel: 'LINE',
        latestSubstantiveActivityAtIso: '2026-12-22T06:45:00Z',
        dismissedUntilIso: null,
        syncedThroughByChannel: synced,
        nowMs,
      }),
      Date.parse('2026-12-21T11:00:00Z')
    );
  });

  it('detects WhatsApp Group and phone call off-system references accurately', () => {
    assert.equal(
      detectExternalOffSystemReferences(['As discussed in the group, please proceed']),
      true
    );
    assert.equal(
      detectExternalOffSystemReferences(['ตามที่โทรคุยเมื่อเช้า ลูกค้ายืนยันแล้ว']),
      true
    );
    assert.equal(
      detectExternalOffSystemReferences(['ส่งไฟล์ในกลุ่มแล้วครับ']),
      true
    );
    assert.equal(
      detectExternalOffSystemReferences(['Please send the revised invoice for 10,008 pcs']),
      false
    );
  });

  it('filters sticker/greeting noise and evaluates board-level purple badge per channel', () => {
    const nowMs = Date.parse('2026-12-24T09:00:00Z');
    const actIso = '2026-12-10T07:02:40.000Z';
    const cutoffMs = computeEffectiveSyncCutoffMs(actIso, null);

    assert.equal(
      isMeaningfulSyncCandidate({
        occurredAtMs: Date.parse('2026-12-21T10:50:00.000Z'),
        messageType: 'TEXT',
        text: '(ชอบ)',
        cutoffMs,
      }),
      false
    );
    assert.equal(
      isMeaningfulSyncCandidate({
        occurredAtMs: Date.parse('2026-12-21T10:57:01.000Z'),
        messageType: 'TEXT',
        text: 'Does the customer ready to make deposit to start the project?',
        cutoffMs,
      }),
      true
    );

    const lineThread = {
      platform: 'LINE_GROUP' as const,
      messages: [
        {
          occurredAt: new Date('2026-12-21T10:57:01Z'),
          messageType: 'TEXT',
          textContent: 'Does the customer ready to make deposit?',
        },
      ],
    };
    const waThread = {
      platform: 'WHATSAPP_COEX' as const,
      messages: [
        {
          occurredAt: new Date('2026-12-22T09:05:10Z'),
          messageType: 'TEXT',
          textContent: 'Please confirm loading date in mid-Jan',
        },
      ],
    };

    // Both LINE & WA newer than 10 Dec Activity -> shows both
    assert.deepEqual(
      evaluateBoardCardActivitySync({
        latestActivityAtIso: actIso,
        storedState: { dismissedUntilIso: null, syncedThroughByChannel: {}, cachedDraft: null },
        threads: [lineThread, waThread],
        nowMs,
      }),
      { hasSyncUpdate: true, channelsLabel: 'LINE · WhatsApp' }
    );

    // After syncing ONLY LINE through 21 Dec -> WA still lights up!
    assert.deepEqual(
      evaluateBoardCardActivitySync({
        latestActivityAtIso: actIso,
        storedState: {
          dismissedUntilIso: null,
          syncedThroughByChannel: { LINE: '2026-12-21T10:57:01Z' },
          cachedDraft: null,
        },
        threads: [lineThread, waThread],
        nowMs,
      }),
      { hasSyncUpdate: true, channelsLabel: 'WhatsApp' }
    );

    // After syncing both LINE and WA -> clean false
    assert.deepEqual(
      evaluateBoardCardActivitySync({
        latestActivityAtIso: actIso,
        storedState: {
          dismissedUntilIso: null,
          syncedThroughByChannel: {
            LINE: '2026-12-21T10:57:01Z',
            WHATSAPP: '2026-12-22T09:05:10Z',
          },
          cachedDraft: null,
        },
        threads: [lineThread, waThread],
        nowMs,
      }),
      { hasSyncUpdate: false }
    );
  });

  it('parses stored state with syncedThroughByChannel safely and bounds draft text', () => {
    const parsed = parseActivitySyncStoredState({
      dismissedUntilIso: '2026-12-21T10:57:01.000Z',
      syncedThroughByChannel: {
        LINE: '2026-12-21T10:57:01.000Z',
        UNKNOWN: '2026-12-21T00:00:00.000Z',
      },
      cachedDraft: {
        cutoffIso: '2026-12-10T07:02:40.000Z',
        draftedThroughIso: '2026-12-21T10:57:01.000Z',
        draftText: 'อัปเดตจาก LINE (21 ธ.ค.): ลูกค้าส่งไฟล์ออกแบบแล้ว',
        sources: ['LINE', 'INVALID_CHANNEL'],
        isRelevantToDeal: true,
        irrelevanceReason: null,
        hasSiblingWarning: false,
        hasOffSystemWarning: true,
        siblingCount: 0,
        unscannedMediaLabels: ['design.zip'],
        generatedAtIso: '2026-12-23T10:00:00.000Z',
      },
    });
    assert.deepEqual(parsed.syncedThroughByChannel, { LINE: '2026-12-21T10:57:01.000Z' });
    assert.equal(parsed.cachedDraft?.hasOffSystemWarning, true);
    assert.deepEqual(parsed.cachedDraft?.sources, ['LINE']);
    assert.ok(normalizeActivitySyncDraftText('a\n\n\n\nb'.repeat(300)).length <= 900);
  });
});
