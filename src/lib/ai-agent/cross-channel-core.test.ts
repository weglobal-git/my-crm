import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildVerifiedCrossChannelDeltaBlock,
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
});
