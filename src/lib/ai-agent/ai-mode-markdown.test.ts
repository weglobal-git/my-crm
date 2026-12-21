import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAiModeMarkdown } from './ai-mode-markdown';

test('parseAiModeMarkdown parses headings, tables, ordered and unordered lists, and dividers', () => {
  const input = [
    '## 1. สถานะคำสั่งซื้อ Spa Salt',
    '',
    'ลูกค้าสั่งสินค้าทั้งหมด **2 ตู้** ดังนี้:',
    '',
    '| สูตร | จำนวนลัง | หมายเหตุ |',
    '| --- | ---: | --- |',
    '| Tomato | 600 | ล็อตแรก |',
    '| Turmeric | 500 | รอมัดจำ 30% |',
    '',
    '### ประเด็นที่ต้องติดตาม',
    '- ยังไม่ได้รับสลิปโอนเงินมัดจำ 30%',
    '- กำหนดโหลดตู้ 10 ก.พ. 2027',
    '',
    '---',
    '',
    '1. ทักยืนยันวันโอนมัดจำทาง WhatsApp',
    '2. แจ้งโรงงานจองคิวผลิตทันทีหลังได้รับเงิน',
  ].join('\n');

  const blocks = parseAiModeMarkdown(input);
  assert.equal(blocks.length, 7);
  assert.deepEqual(blocks[0], { type: 'heading', level: 2, text: '1. สถานะคำสั่งซื้อ Spa Salt' });
  assert.deepEqual(blocks[1], { type: 'paragraph', text: 'ลูกค้าสั่งสินค้าทั้งหมด **2 ตู้** ดังนี้:' });
  assert.deepEqual(blocks[2], {
    type: 'table',
    headers: ['สูตร', 'จำนวนลัง', 'หมายเหตุ'],
    rows: [
      ['Tomato', '600', 'ล็อตแรก'],
      ['Turmeric', '500', 'รอมัดจำ 30%'],
    ],
  });
  assert.deepEqual(blocks[3], { type: 'heading', level: 3, text: 'ประเด็นที่ต้องติดตาม' });
  assert.deepEqual(blocks[4], {
    type: 'bullets',
    items: ['ยังไม่ได้รับสลิปโอนเงินมัดจำ 30%', 'กำหนดโหลดตู้ 10 ก.พ. 2027'],
  });
  assert.deepEqual(blocks[5], { type: 'divider' });
  assert.deepEqual(blocks[6], {
    type: 'ordered',
    items: [
      { num: '1', text: 'ทักยืนยันวันโอนมัดจำทาง WhatsApp' },
      { num: '2', text: 'แจ้งโรงงานจองคิวผลิตทันทีหลังได้รับเงิน' },
    ],
  });
});

test('parseAiModeMarkdown normalizes uneven table rows and ignores single pipe lines', () => {
  const input = [
    'ราคา | 36.6 บาท (ไม่ใช่ตารางเพราะไม่มีเส้นคั่น)',
    '',
    '| ข้อ | รายละเอียด | กำหนดเวลา |',
    '| --- | --- | --- |',
    '| 12.1 | ยอดขายไม่ถึงเป้า |',
  ].join('\n');

  const blocks = parseAiModeMarkdown(input);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'paragraph');
  assert.deepEqual(blocks[1], {
    type: 'table',
    headers: ['ข้อ', 'รายละเอียด', 'กำหนดเวลา'],
    rows: [['12.1', 'ยอดขายไม่ถึงเป้า', '']],
  });
});
