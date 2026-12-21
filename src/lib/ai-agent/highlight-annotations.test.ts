import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHighlightAnnotationsPromptBlock,
  buildHighlightTurnDisplayText,
  extractW3cTextQuoteSelector,
  locateTextQuoteOffset,
  reindexAnnotations,
  sanitizeHighlightAnnotations,
  truncateAnnotationLabel,
} from './highlight-annotations';
import type { AiHighlightAnnotation } from './types';

test('extractW3cTextQuoteSelector + locateTextQuoteOffset disambiguates duplicate quotes via prefix/suffix', () => {
  const doc =
    'รอบแรกเสนอราคา 36.6 บาท สำหรับครีมรักแร้ 5,000 ชิ้น แต่รอบสองปรับจำนวนและเสนอราคา 36.6 บาท สำหรับ 10,008 ชิ้น (139 ลัง) เรียบร้อยแล้ว';
  const secondIdx = doc.indexOf('36.6 บาท', 30);
  const selector = extractW3cTextQuoteSelector(doc, secondIdx, secondIdx + '36.6 บาท'.length);
  assert.ok(selector);
  assert.equal(selector.exact, '36.6 บาท');
  assert.ok(selector.prefix.endsWith('เสนอราคา '));
  assert.ok(selector.suffix.startsWith(' สำหรับ 10,008'));

  const anchored = locateTextQuoteOffset(doc, selector);
  assert.deepEqual(anchored, { start: secondIdx, end: secondIdx + '36.6 บาท'.length });
});

test('extractW3cTextQuoteSelector rejects very short selections (<3 chars) to prevent selection fatigue', () => {
  const doc = 'ราคา 36 บาท';
  assert.equal(extractW3cTextQuoteSelector(doc, 5, 7), null);
});

test('sanitizeHighlightAnnotations enforces bounds and re-indexes sequentially', () => {
  const raw: AiHighlightAnnotation[] = [
    {
      id: 'a1',
      index: 99,
      surface: 'overview',
      exact: '  36.6   บาท/ชิ้น  ',
      prefix: 'ราคา ',
      suffix: ' พร้อมเงื่อนไข',
      surroundingText: 'ลูกค้าให้ตัดสินค้าอื่นออก คงเหลือเฉพาะครีมรักแร้ ราคา 36.6 บาท/ชิ้น',
      comment: '   แตกต้นทุนเทียบราคาเดิม   ',
    },
    {
      id: 'too-short',
      index: 2,
      surface: 'overview',
      exact: 'ab',
      prefix: '',
      suffix: '',
      surroundingText: 'ab',
      comment: 'ignore me',
    },
  ];

  const clean = sanitizeHighlightAnnotations(raw);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].index, 1);
  assert.equal(clean[0].exact, '36.6 บาท/ชิ้น');
  assert.equal(clean[0].comment, 'แตกต้นทุนเทียบราคาเดิม');
});

test('buildHighlightAnnotationsPromptBlock formats multi-pin batch instructions clearly', () => {
  const pins = reindexAnnotations([
    {
      id: 'p1',
      index: 1,
      surface: 'overview',
      exact: 'ราคา 36.6 บาท/ชิ้น',
      prefix: '139 ลัง) ',
      suffix: ' พร้อมเงื่อนไข',
      surroundingText: 'คงเหลือเฉพาะครีมรักแร้ จำนวน 10,008 ชิ้น ราคา 36.6 บาท/ชิ้น',
      comment: 'แตกต้นทุนเทียบใบเสนอราคาเก่า',
    },
    {
      id: 'p2',
      index: 2,
      surface: 'advisor',
      exact: 'เงื่อนไขชำระ 50/50',
      prefix: 'พร้อม',
      suffix: ' ส่งเมื่อ 10 ธ.ค.',
      surroundingText: 'พร้อมเงื่อนไขชำระ 50/50 ส่งเมื่อ 10 ธ.ค.',
      comment: '',
    },
  ]);

  const block = buildHighlightAnnotationsPromptBlock(pins, 'ช่วยสรุปเป็นตารางเปรียบเทียบด้วย');
  assert.match(block, /2 จุด/);
  assert.match(block, /\[หมุด #1 จาก AI Overview\]/);
  assert.match(block, /แตกต้นทุนเทียบใบเสนอราคาเก่า/);
  assert.match(block, /\[หมุด #2 จาก AI Mode reply\]/);
  assert.match(block, /ไม่ได้พิมพ์คำถามเพิ่มเติม/);
  assert.match(block, /ช่วยสรุปเป็นตารางเปรียบเทียบด้วย/);
});

test('buildHighlightTurnDisplayText and truncateAnnotationLabel produce compact readable labels', () => {
  const pin: AiHighlightAnnotation = {
    id: 'p1',
    index: 1,
    surface: 'advisor',
    exact: 'ตัวแทนไม่สามารถทำยอดขายตามเป้าหมายที่กำหนดไว้ในสัญญา',
    prefix: '',
    suffix: '',
    surroundingText: 'ตัวแทนไม่สามารถทำยอดขายตามเป้าหมาย',
    comment: 'อธิบายเพิ่มเติม',
  };
  assert.equal(buildHighlightTurnDisplayText([pin], ''), 'อธิบายเพิ่มเติม');
  assert.equal(buildHighlightTurnDisplayText([pin, { ...pin, id: 'p2', index: 2 }], ''), 'ถามเจาะลึก 2 จุดที่ปักหมุด');
  assert.equal(truncateAnnotationLabel('ตัวแทนไม่สามารถทำยอดขายตามเป้าหมาย', 12).length, 12);
});
