import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBilingualRewritePrompts,
  detectMissingNumericTokens,
  extractCriticalNumericTokens,
  isCautionAdvisorNote,
  isPredominantlyThaiText,
  normalizeMultilineDraftText,
  shouldShowBilingualHelper,
} from './bilingual-draft-core';

test('bilingual-draft-core: detects Thai vs English drafts accurately including mixed brand/invoice codes', () => {
  assert.equal(
    isPredominantlyThaiText('Hi Humphrey, just following up on the 30% deposit for 2 containers.'),
    false
  );
  assert.equal(
    isPredominantlyThaiText('สวัสดีคุณ Humphrey ทักมาติดตามเรื่องมัดจำ 30% และ Invoice EXPT2569/052 ครับ'),
    true
  );
  assert.equal(isPredominantlyThaiText('ขอบคุณครับ'), true);
  assert.equal(isPredominantlyThaiText(''), false);

  assert.equal(
    shouldShowBilingualHelper('Hi Humphrey, please confirm the 30% deposit.'),
    true
  );
  assert.equal(
    shouldShowBilingualHelper('สวัสดีคุณฝน ขอสอบถามฟีดแบ็กตัวอย่างสินค้าแคร์บิวครับ'),
    false
  );
});

test('bilingual-draft-core: flags missing numbers, percentages, and invoice codes while allowing year/comma normalization', () => {
  const tokens = extractCriticalNumericTokens(
    'ติดตามมัดจำ 30% ยอด 885,000 บาท สำหรับ 2 ตู้ (EXPT2569/052) โหลด 13 ม.ค. 2570'
  );
  assert.ok(tokens.includes('30%'));
  assert.ok(tokens.includes('885,000'));
  assert.ok(tokens.includes('2'));
  assert.ok(tokens.includes('EXPT2569/052'));
  assert.ok(tokens.includes('2570'));

  // All numbers preserved (including comma-stripped 885000 and Buddhist 2570 -> Gregorian 2027)
  const cleanMissing = detectMissingNumericTokens(
    'ติดตามมัดจำ 30% ยอด 885,000 บาท สำหรับ 2 ตู้ (EXPT2569/052) โหลด 13 ม.ค. 2570',
    'Hi Humphrey, following up on the 30% deposit (885000 THB) for 2 containers under EXPT2569/052 for the 13 Jan 2027 loading.'
  );
  assert.deepEqual(cleanMissing, []);

  // Dropped percentage and wrong invoice code must be caught
  const dropped = detectMissingNumericTokens(
    'มัดจำ 30% จำนวน 500 ชิ้น ตามเอกสาร EXPT2569/052',
    'Hi, following up on the deposit for 50 pieces.'
  );
  assert.deepEqual(dropped, ['30%', '500', 'EXPT2569/052']);
});

test('bilingual-draft-core: builds channel-specific WhatsApp vs Gmail rewrite prompts and detects caution notes', () => {
  const wa = buildBilingualRewritePrompts({
    mode: 'TH_TO_EN',
    channel: 'WHATSAPP_COEX',
    tone: 'SHORTER',
    dealTopic: 'Order 12/26 (ตู้7)',
    referenceEnglish: 'Hi Humphrey, just checking in on the 30% deposit.',
    thaiText: 'ถ้าโอนภายในวันจันทร์นี้ จะล็อกคิวผลิตต้นเดือนมกราให้เลยครับ',
  });
  assert.match(wa.systemInstruction, /WHATSAPP \/ CHAT STYLE RULES/);
  assert.match(wa.systemInstruction, /NO "Dear Mr\./);
  assert.match(wa.systemInstruction, /extra concise/i);
  assert.match(wa.prompt, /Order 12\/26/);

  const email = buildBilingualRewritePrompts({
    mode: 'TH_TO_EN',
    channel: 'EMAIL',
    tone: 'POLITE',
    dealTopic: '#OEM Vitamin E Cream',
    emailSubjectEn: 'Re: #OEM Vitamin E Cream',
    thaiText: 'ขออัปเดตเรื่องกลิ่นและจำนวนผลิตขั้นต่ำครับ',
  });
  assert.match(email.systemInstruction, /B2B Humanizer/);
  assert.match(email.systemInstruction, /NEVER use em dashes/);
  assert.match(email.prompt, /Current Email Subject/);

  const enToTh = buildBilingualRewritePrompts({
    mode: 'EN_TO_TH',
    channel: 'WHATSAPP_COEX',
    englishText: 'Hi Humphrey, checking on the 30% deposit.',
  });
  assert.match(enToTh.systemInstruction, /แปลความหมายตรงตามต้นฉบับ/);

  assert.equal(
    isCautionAdvisorNote('ระบบได้ร่างข้อความ WhatsApp สั้นๆ สำหรับติดตามเงินมัดจำ 30% เรียบร้อยแล้วครับ'),
    false
  );
  assert.equal(
    isCautionAdvisorNote('⚠️ แชตล่าสุดเป็นเรื่องคนละดีลกับโปรเจกต์นี้ โปรดตรวจสอบก่อนส่ง'),
    true
  );
});

test('bilingual-draft-core: unescapes literal \\n sequences and preserves Thai/English email paragraph breaks', () => {
  const escapedThaiEmail =
    'สวัสดีคุณมามูน,\\n\\nขอบคุณสำหรับอีเมลครับ\\n\\nราคาต่อหน่วย 36.6 บาท\\n\\nด้วยความเคารพ\\nยุ้ย';
  const normalized = normalizeMultilineDraftText(escapedThaiEmail, { isEmail: true });
  assert.equal(normalized.includes('\\n'), false);
  assert.equal(
    normalized,
    'สวัสดีคุณมามูน,\n\nขอบคุณสำหรับอีเมลครับ\n\nราคาต่อหน่วย 36.6 บาท\n\nด้วยความเคารพ\nยุ้ย'
  );

  // Also inserts clean blank line after Thai greeting and before sign-off when single-spaced
  const singleSpaced = 'สวัสดีคุณมามูน,\nขอบคุณสำหรับอีเมลครับ\nด้วยความเคารพ\nยุ้ย';
  assert.equal(
    normalizeMultilineDraftText(singleSpaced, { isEmail: true }),
    'สวัสดีคุณมามูน,\n\nขอบคุณสำหรับอีเมลครับ\n\nด้วยความเคารพ\nยุ้ย'
  );
});
