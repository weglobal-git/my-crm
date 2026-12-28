import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildVerifiedCrossChannelDeltaBlock,
  mergeConsecutiveChatBubbles,
  resolvePipelineAllowedDraftAction,
  resolveVerifiedReplyChannel,
} from './cross-channel-core';

describe('pipeline cross-channel-core (Verified Cross-Channel & Draft Guard)', () => {
  it('blocks unrequested drafts on advisory questions like "ทำไงดี" while allowing explicit commands', () => {
    assert.deepEqual(
      resolvePipelineAllowedDraftAction({ question: 'ทำไงดี' }),
      { allowDraft: false }
    );
    assert.deepEqual(
      resolvePipelineAllowedDraftAction({
        question: 'เช็คให้หน่อยว่า LINE กับ Activity ขัดแย้งกันตรงไหนบ้าง',
      }),
      { allowDraft: false }
    );
    assert.deepEqual(
      resolvePipelineAllowedDraftAction({
        question: 'ช่วยร่างข้อความตามมัดจำลูกค้า Shukri ใน LINE หน่อย',
      }),
      { allowDraft: true }
    );
    assert.deepEqual(
      resolvePipelineAllowedDraftAction({
        question: 'สรุปลง activity ให้หน่อยว่าลูกค้าส่งไฟล์ออกแบบแล้ว',
      }),
      { allowDraft: true }
    );
    assert.deepEqual(
      resolvePipelineAllowedDraftAction({
        question: 'ทำไงดี',
        requestedActionType: 'SEND_EXTERNAL_REPLY',
      }),
      { allowDraft: true, forcedActionType: 'SEND_EXTERNAL_REPLY' }
    );
  });

  it('preserves key file messages amidst sticker bursts and surfaces BLIND_SPOTS & siblingOpenDeals', () => {
    const res = buildVerifiedCrossChannelDeltaBlock({
      dealTopic: '#OEM ครีมรักแร้ 88',
      dealType: 'SALES_DEAL',
      siblingOpenDeals: ['#OEM เซรั่มวิตามินซี (SALES_DEAL)'],
      latestActivityAtIso: '2026-12-10T07:02:00.000Z',
      buckets: [
        {
          channel: 'LINE',
          displayName: 'SB-Shukri',
          totalMessagesInChannel: 45,
          messages: [
            {
              occurredAtIso: '2026-12-21T09:43:00.000Z',
              direction: 'INBOUND',
              sender: 'Shukri',
              messageType: 'FILE',
              text: '[ไฟล์: كريم تحت الابط.zip]',
              hasUnscannedMedia: true,
              mediaLabel: 'كريم تحت الابط.zip',
            },
            {
              occurredAtIso: '2026-12-21T09:45:00.000Z',
              direction: 'INBOUND',
              sender: 'Warehouse',
              messageType: 'IMAGE',
              text: '[IMAGE]',
              hasUnscannedMedia: true,
              mediaLabel: 'LINE IMAGE (2026-12-21)',
            },
            { occurredAtIso: '2026-12-21T09:50:00.000Z', direction: 'INBOUND', sender: 'Shukri', messageType: 'TEXT', text: '(ชอบ)' },
            { occurredAtIso: '2026-12-21T09:51:00.000Z', direction: 'INBOUND', sender: 'Shukri', messageType: 'TEXT', text: '(รักนะ)' },
            { occurredAtIso: '2026-12-21T09:52:00.000Z', direction: 'INBOUND', sender: 'Shukri', messageType: 'TEXT', text: 'Ok' },
            { occurredAtIso: '2026-12-21T10:57:00.000Z', direction: 'INBOUND', sender: 'Warehouse', messageType: 'TEXT', text: 'Does the customer ready to make deposit to start the project?' },
          ],
        },
      ],
    });

    assert.deepEqual(res.includedChannels, ['LINE']);
    assert.ok(res.promptBlock.includes('كريم تحت الابط.zip'));
    assert.ok(res.promptBlock.includes('Does the customer ready to make deposit'));
    assert.ok(res.promptBlock.includes('BLIND_SPOTS'));
    assert.ok(res.promptBlock.includes('#OEM เซรั่มวิตามินซี'));
    assert.ok(res.promptBlock.includes('older messages exist'));
    assert.equal(res.unscannedMediaLabels.length, 2);
  });

  it('never allows WHATSAPP_COEX reply drafts on zero-message dormant bindings (Shukri safeguard)', () => {
    const lineActive = new Date('2026-12-21T10:57:01Z');
    // Real Shukri DB state: LINE_GROUP has 13 messages, WHATSAPP_COEX is an empty 0-message stub (lastMessageAt: null)
    // Even if Gemini hallucinates WHATSAPP_COEX, Server Guard MUST fall back to LINE_GROUP
    assert.equal(
      resolveVerifiedReplyChannel({
        requestedChannel: 'WHATSAPP_COEX',
        userQuestion: 'Draft the recommended customer reply based on your analysis above.',
        effectiveScope: undefined,
        boundChannels: [
          { platform: 'WHATSAPP_COEX', lastMessageAt: null },
          { platform: 'LINE_GROUP', lastMessageAt: lineActive },
        ],
        deltaChannels: ['LINE'],
        hasEmailRecipient: true,
      }),
      'LINE_GROUP'
    );

    // If the salesperson EXPLICITLY asks to message via WhatsApp and a binding exists, honor it
    assert.equal(
      resolveVerifiedReplyChannel({
        requestedChannel: 'WHATSAPP_COEX',
        userQuestion: 'ช่วยร่างข้อความทัก WhatsApp ลูกค้าหน่อย',
        effectiveScope: undefined,
        boundChannels: [
          { platform: 'WHATSAPP_COEX', lastMessageAt: null },
          { platform: 'LINE_GROUP', lastMessageAt: lineActive },
        ],
        deltaChannels: ['LINE'],
        hasEmailRecipient: true,
      }),
      'WHATSAPP_COEX'
    );

    // Explicitly requested EMAIL is allowed when an email exists
    assert.equal(
      resolveVerifiedReplyChannel({
        requestedChannel: 'EMAIL',
        userQuestion: 'Draft follow-up email',
        effectiveScope: undefined,
        boundChannels: [{ platform: 'LINE_GROUP', lastMessageAt: lineActive }],
        deltaChannels: ['LINE'],
        hasEmailRecipient: true,
      }),
      'EMAIL'
    );

    // Deal with zero active chat and zero email returns null (generic copy-only)
    assert.equal(
      resolveVerifiedReplyChannel({
        requestedChannel: 'WHATSAPP_COEX',
        userQuestion: 'Draft reply',
        effectiveScope: undefined,
        boundChannels: [{ platform: 'WHATSAPP_COEX', lastMessageAt: null }],
        deltaChannels: [],
        hasEmailRecipient: false,
      }),
      null
    );

    // Account with real active WhatsApp history gets WHATSAPP_COEX cleanly
    assert.equal(
      resolveVerifiedReplyChannel({
        requestedChannel: 'WHATSAPP_COEX',
        userQuestion: 'Draft recommended reply',
        effectiveScope: undefined,
        boundChannels: [{ platform: 'WHATSAPP_COEX', lastMessageAt: lineActive }],
        deltaChannels: ['WHATSAPP'],
        hasEmailRecipient: true,
      }),
      'WHATSAPP_COEX'
    );
  });

  it('merges rapid-fire same-sender TEXT bubbles within 3 min without merging media or other senders', () => {
    const merged = mergeConsecutiveChatBubbles([
      {
        occurredAtIso: '2026-12-24T07:00:00Z',
        direction: 'INBOUND',
        sender: 'Namwhan',
        messageType: 'TEXT',
        text: 'สวัสดีค่ะคุณยุ้ย',
        hasUnscannedMedia: false,
      },
      {
        occurredAtIso: '2026-12-24T07:01:00Z',
        direction: 'INBOUND',
        sender: 'Namwhan',
        messageType: 'TEXT',
        text: 'ขอเลื่อนโหลดตู้เป็นต้นเดือนมกราค่ะ',
        hasUnscannedMedia: false,
      },
      {
        occurredAtIso: '2026-12-24T07:02:00Z',
        direction: 'INBOUND',
        sender: 'Namwhan',
        messageType: 'IMAGE',
        text: '[IMAGE]',
        hasUnscannedMedia: true,
        mediaLabel: 'LINE IMAGE (2026-12-24)',
      },
      {
        occurredAtIso: '2026-12-24T07:02:30Z',
        direction: 'OUTBOUND',
        sender: 'YUI',
        messageType: 'TEXT',
        text: 'รับทราบค่ะ',
        hasUnscannedMedia: false,
      },
      {
        occurredAtIso: '2026-12-24T07:10:00Z',
        direction: 'OUTBOUND',
        sender: 'YUI',
        messageType: 'TEXT',
        text: 'แจ้งวันหยุดปีใหม่ให้แล้วนะคะ',
        hasUnscannedMedia: false,
      },
    ]);

    assert.equal(merged.length, 4);
    assert.equal(merged[0]?.text, 'สวัสดีค่ะคุณยุ้ย | ขอเลื่อนโหลดตู้เป็นต้นเดือนมกราค่ะ');
    assert.equal(merged[1]?.messageType, 'IMAGE');
    assert.equal(merged[2]?.text, 'รับทราบค่ะ');
    assert.equal(merged[3]?.text, 'แจ้งวันหยุดปีใหม่ให้แล้วนะคะ');
  });

  it('reports honest truncation metadata when high-volume post-cutoff chats exceed query or turn cap', () => {
    const cutoffMs = Date.parse('2026-12-20T00:00:00Z');
    const built = buildVerifiedCrossChannelDeltaBlock({
      dealTopic: 'Order 11/26',
      dealType: 'SALES',
      siblingOpenDeals: [],
      latestActivityAtIso: '2026-12-20T00:00:00Z',
      maxMessagesPerChannel: 2,
      mergeConsecutiveBubbles: false,
      buckets: [
        {
          channel: 'LINE',
          displayName: 'Namwhan Group',
          totalMessagesInChannel: 140,
          cutoffMs,
          queryOverflowCount: 15,
          messages: [
            {
              occurredAtIso: '2026-12-21T08:00:00Z',
              direction: 'INBOUND',
              sender: 'Namwhan',
              messageType: 'TEXT',
              text: 'Message 1 after cutoff',
              hasUnscannedMedia: false,
            },
            {
              occurredAtIso: '2026-12-22T09:00:00Z',
              direction: 'INBOUND',
              sender: 'Namwhan',
              messageType: 'TEXT',
              text: 'Message 2 after cutoff',
              hasUnscannedMedia: false,
            },
            {
              occurredAtIso: '2026-12-23T10:00:00Z',
              direction: 'INBOUND',
              sender: 'Namwhan',
              messageType: 'TEXT',
              text: 'Message 3 after cutoff',
              hasUnscannedMedia: false,
            },
          ],
        },
      ],
    });

    assert.equal(built.truncatedChannels.length, 1);
    assert.equal(built.truncatedChannels[0]?.channel, 'LINE');
    assert.equal(built.truncatedChannels[0]?.omittedCount, 16);
    assert.equal(built.truncatedChannels[0]?.coveredFromIso, '2026-12-22T09:00:00Z');
    assert.match(built.promptBlock, /TRUNCATED: 16 newer messages/);
  });
});
