import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readAiModeSessionTurns,
  resetAiModeSessionStoreForTest,
  writeAiModeSessionTurns,
} from './ai-mode-session-store';

test('ai-mode-session-store: preserves per-channel turns across drawer close/reopen', () => {
  resetAiModeSessionStoreForTest();
  const t0 = 1_700_000_000_000;

  writeAiModeSessionTurns(
    'deal',
    'deal_1',
    {
      activity: [{ id: 'u1', text: 'สรุปหน่อย' }],
      gmail: [{ id: 'u2', text: 'เช็กอีเมล' }],
    },
    t0
  );

  const restored = readAiModeSessionTurns<{ id: string; text: string }>('deal', 'deal_1', t0 + 1000);
  assert.equal(restored.activity?.length, 1);
  assert.equal(restored.activity?.[0].text, 'สรุปหน่อย');
  assert.equal(restored.gmail?.length, 1);
  assert.equal(restored.gmail?.[0].text, 'เช็กอีเมล');
  assert.equal(restored.whatsapp, undefined);
});

test('ai-mode-session-store: caps entities to 20 (LRU), caps turns to 24, and expires after 12h TTL', () => {
  resetAiModeSessionStoreForTest();
  const base = 1_700_000_000_000;

  for (let i = 1; i <= 25; i++) {
    writeAiModeSessionTurns('deal', `deal_${i}`, { activity: [{ id: `t_${i}` }] }, base + i * 100);
  }

  // Oldest 5 entities evicted
  assert.deepEqual(readAiModeSessionTurns('deal', 'deal_1', base + 5000), {});
  assert.deepEqual(readAiModeSessionTurns('deal', 'deal_5', base + 5000), {});
  assert.equal(readAiModeSessionTurns('deal', 'deal_6', base + 5000).activity?.length, 1);
  assert.equal(readAiModeSessionTurns('deal', 'deal_25', base + 5000).activity?.length, 1);

  // Turn cap = 24 (keeps newest 24)
  const thirtyTurns = Array.from({ length: 30 }, (_, idx) => ({ id: `m_${idx + 1}` }));
  writeAiModeSessionTurns('radar', 'ent_1', { gmail: thirtyTurns }, base + 6000);
  const capped = readAiModeSessionTurns<{ id: string }>('radar', 'ent_1', base + 6001);
  assert.equal(capped.gmail?.length, 24);
  assert.equal(capped.gmail?.[0].id, 'm_7');
  assert.equal(capped.gmail?.[23].id, 'm_30');

  // Expires after 12h TTL
  const thirteenHoursLater = base + 13 * 60 * 60 * 1000;
  assert.deepEqual(readAiModeSessionTurns('radar', 'ent_1', thirteenHoursLater), {});
});
