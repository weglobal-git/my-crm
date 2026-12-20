export type BilingualDraftChannel = 'WHATSAPP_COEX' | 'EMAIL' | 'LINE_GROUP';

export type BilingualRewriteMode = 'TH_TO_EN' | 'EN_TO_TH';

export type BilingualRewriteTone = 'DEFAULT' | 'SHORTER' | 'POLITE';

export interface BilingualSyncResult {
  draftTextEn: string;
  draftTextTh: string;
  emailSubjectEn?: string | null;
  emailSubjectTh?: string | null;
  missingNumbers: string[];
}

/**
 * Unescapes literal "\n" / "\r\n" sequences occasionally emitted by LLM JSON tool outputs
 * and normalizes paragraph spacing for both English and Thai drafts (matching email greetings,
 * paragraph breaks, and sign-offs cleanly).
 */
export function normalizeMultilineDraftText(
  raw: string | null | undefined,
  options?: { isEmail?: boolean }
): string {
  if (!raw) return '';
  let text = raw
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();

  if (!text) return '';

  if (options?.isEmail) {
    text = text.replace(
      /^((?:hi|hello|dear|good\s+(?:morning|afternoon|evening))\s+[^\n,]{1,50},)[ \t]+(\S)/i,
      '$1\n\n$2'
    );
    text = text.replace(/^((?:สวัสดี|เรียน)[^\n,]{1,50},)[ \t]+(\S)/, '$1\n\n$2');
    text = text.replace(
      /^((?:(?:hi|hello|dear|good\s+(?:morning|afternoon|evening))\s+[^\n]{1,60}[,:]|(?:สวัสดี|เรียน)[^\n]{1,60}))\n(?!\n)/i,
      '$1\n\n'
    );
    text = text.replace(
      /([^\n])\n((?:best\s+regards|kind\s+regards|warm\s+regards|regards|sincerely|cheers|thank\s+you|thanks|ขอแสดงความนับถือ|ด้วยความนับถือ|ด้วยความเคารพ)[,.]?(?:\s*$|\n))/i,
      '$1\n\n$2'
    );
  }

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Returns true when text is predominantly Thai (e.g. Thai customer reply that
 * happens to contain a customer name, brand, or invoice code in Latin letters).
 * Used to avoid showing redundant Thai translations on already-Thai messages.
 */
export function isPredominantlyThaiText(text: string | null | undefined): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  const thaiMatches = clean.match(/[\u0E00-\u0E7F]/g);
  const latinMatches = clean.match(/[A-Za-z]/g);
  const thaiCount = thaiMatches?.length ?? 0;
  const latinCount = latinMatches?.length ?? 0;
  if (thaiCount === 0) return false;
  if (latinCount === 0) return true;
  if (thaiCount >= 6 && latinCount <= 12) return true;
  return thaiCount / (thaiCount + latinCount) >= 0.45;
}

/**
 * Determines whether the Bilingual Thai translation & Thai-edit helper should be
 * shown for an external customer draft.
 */
export function shouldShowBilingualHelper(
  draftText: string | null | undefined,
  draftTextTh?: string | null
): boolean {
  const clean = (draftText || '').trim();
  if (!clean) return Boolean(draftTextTh?.trim());
  return !isPredominantlyThaiText(clean);
}

/**
 * Distinguishes real AI cautions (topic mismatch, missing info, wrong card warning)
 * from routine meta-chatter ("ระบบได้ร่างข้อความเรียบร้อยแล้วครับ").
 */
export function isCautionAdvisorNote(note: string | null | undefined): boolean {
  const clean = (note || '').trim();
  if (!clean) return false;
  return /(?:⚠️|คำเตือน|คนละดีล|คนละโปรเจกต์|คนละเรื่อง|ไม่ตรงกับ|โปรดตรวจสอบข้อมูล|ไม่พบประวัติ|warning|mismatch|different deal|different product|cannot find|not match)/i.test(
    clean
  );
}

/**
 * Extracts critical numeric tokens and alphanumeric reference codes
 * (percentages, prices, quantities, invoice/quote numbers like EXPT2569/052).
 */
export function extractCriticalNumericTokens(text: string): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];

  const seen = new Set<string>();
  const tokens: string[] = [];
  const pattern =
    /\b[A-Za-z]{2,}[0-9A-Za-z/-]*\d[0-9A-Za-z/-]*\b|\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\d+(?:\.\d+)?%?/g;

  for (const match of clean.matchAll(pattern)) {
    const raw = match[0].trim();
    if (!raw) continue;
    const key = raw.replace(/,/g, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(raw);
  }
  return tokens;
}

/**
 * Verifies that every critical number, percentage, and invoice/order code written
 * by the salesperson in Thai survived intact in the generated English message.
 * Allows standard Buddhist Era <-> Gregorian year conversion (e.g. 2570 <-> 2027)
 * and comma formatting differences (e.g. 885,000 <-> 885000).
 */
export function detectMissingNumericTokens(
  sourceThai: string,
  targetEnglish: string
): string[] {
  const sourceTokens = extractCriticalNumericTokens(sourceThai);
  if (sourceTokens.length === 0) return [];

  const targetRaw = (targetEnglish || '').trim();
  const targetNormalized = targetRaw.replace(/,/g, '').toLowerCase();
  const targetTokenKeys = new Set(
    extractCriticalNumericTokens(targetRaw).map((t) => t.replace(/,/g, '').toLowerCase())
  );

  const missing: string[] = [];
  for (const token of sourceTokens) {
    const normalized = token.replace(/,/g, '').toLowerCase();

    if (targetTokenKeys.has(normalized)) continue;

    // Percentage: accept "30%", "30 %", or "30 percent"
    if (normalized.endsWith('%')) {
      const bare = normalized.slice(0, -1);
      const pctRegex = new RegExp(`\\b${bare.replace('.', '\\.')}\\s*(?:%|percent)\\b`, 'i');
      if (pctRegex.test(targetNormalized)) continue;
      missing.push(token);
      continue;
    }

    // Alphanumeric invoice/SKU code: accept exact case-insensitive substring
    if (/[a-z]/i.test(normalized)) {
      if (targetNormalized.includes(normalized)) continue;
      missing.push(token);
      continue;
    }

    // 4-digit Thai Buddhist year (2540..2599) <-> Gregorian year (-543)
    if (/^\d{4}$/.test(normalized)) {
      const num = Number(normalized);
      if (num >= 2540 && num <= 2599) {
        const gregorian = String(num - 543);
        if (targetTokenKeys.has(gregorian) || targetNormalized.includes(gregorian)) {
          continue;
        }
      }
    }

    // Bare number match (also accept e.g. "30" matching "30%" or "$30")
    const escaped = normalized.replace('.', '\\.');
    if (new RegExp(`(?<![0-9.])${escaped}(?![0-9.])`).test(targetNormalized)) {
      continue;
    }

    missing.push(token);
  }

  return missing;
}

export function buildBilingualRewritePrompts(params: {
  mode: BilingualRewriteMode;
  channel: BilingualDraftChannel;
  tone?: BilingualRewriteTone;
  dealTopic?: string | null;
  referenceEnglish?: string | null;
  thaiText?: string | null;
  englishText?: string | null;
  emailSubjectEn?: string | null;
  emailSubjectTh?: string | null;
}): { systemInstruction: string; prompt: string } {
  const isEmail = params.channel === 'EMAIL';
  const toneRule =
    params.tone === 'SHORTER'
      ? 'Keep the English message extra concise and direct while staying friendly.'
      : params.tone === 'POLITE'
        ? 'Use an extra warm, courteous business tone while still sounding completely natural and human.'
        : 'Keep a natural, warm, practical export-sales tone.';

  if (params.mode === 'EN_TO_TH') {
    return {
      systemInstruction: `คุณคือผู้เชี่ยวชาญด้านการแปลข้อความสื่อสารธุรกิจ B2B ส่งออก (เครื่องสำอาง/OEM) ระหว่างภาษาอังกฤษและภาษาไทย
หน้าที่: แปลข้อความภาษาอังกฤษเป็นภาษาไทยที่อ่านเข้าใจง่าย ตรงตัว 100% เพื่อให้พนักงานขายชาวไทยตรวจความหมายก่อนกดส่งให้ลูกค้า

กฎเหล็ก:
1. แปลความหมายตรงตามต้นฉบับภาษาอังกฤษทุกประเด็น ทุกตัวเลข เปอร์เซ็นต์ วันที่ ชื่อลูกค้า และรหัสเอกสาร (ห้ามตัดหรือเติมข้อเท็จจริงเอง)
2. รักษาการขึ้นบรรทัดใหม่และการเว้นย่อหน้าให้ตรงกับต้นฉบับภาษาอังกฤษทุกย่อหน้า (ใช้การขึ้นบรรทัดจริง ห้ามพิมพ์ตัวอักษร \\n)
3. ห้ามเขียนข้อความเกริ่นนำอย่าง "ระบบได้ร่างข้อความ..." หรือ "ข้อความนี้หมายถึง..." — ส่งเฉพาะคำแปลภาษาไทยล้วนๆ
4. หากมีหัวข้ออีเมล (emailSubjectEn) ให้แปลเป็นภาษาไทยสั้นๆ ใส่ emailSubjectTh ด้วย`,
      prompt: [
        params.dealTopic ? `Deal topic: ${params.dealTopic}` : '',
        isEmail && params.emailSubjectEn?.trim()
          ? `Email Subject (EN): ${params.emailSubjectEn.trim()}`
          : '',
        'English message to translate into Thai:',
        '"""',
        (params.englishText || '').trim().slice(0, 3000),
        '"""',
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }

  const channelStyleRule = isEmail
    ? `EMAIL (Gmail) STYLE RULES (B2B Humanizer):
- Write clear, natural human B2B English with clean paragraph breaks (blank line between paragraphs).
- Use natural phrasing and everyday contractions where appropriate ("I'm", "we're", "let us know").
- NEVER use em dashes ("—"), stiff AI clichés ("I hope this finds you well", "Please do not hesitate to", "I am writing to follow up"), or generic signature "Export Team".
- Keep it practical and ready to send.`
    : `WHATSAPP / CHAT STYLE RULES:
- Write a SHORT, natural WhatsApp chat message (1 compact paragraph, 2-3 casual polite sentences max) like a real export coordinator texting a customer.
- NEVER write an email format: NO "Dear Mr./Ms.", NO "Good day!", NO "I hope this finds you well", NO "Best regards,", NO "Export Team" signature.
- Example vibe: "Hi Humphrey, just checking in on the 30% deposit for the 2 containers. If you can arrange it by Monday, we'll lock in the early Jan production slot for you. Thanks!"`;

  return {
    systemInstruction: `You are an expert Thai-to-English B2B export communication specialist for SB Interlab (OEM/ODM cosmetics & skincare).
Task: Convert the salesperson's Thai message into natural, ready-to-send English for the customer, AND provide an honest literal Thai back-translation of the English you actually wrote so the salesperson can verify nothing was lost or distorted.

HARD RULES:
1. Preserve 100% of facts, numbers, percentages, quantities, prices, dates, customer names, SKU/product names, and invoice/order codes from the Thai input. Never invent new commitments or omit numbers.
2. When the Thai message mentions a product/customer name already seen in the Reference English or Deal Topic, reuse the exact established English name/spelling so the customer recognizes it.
3. Convert Thai Buddhist years (e.g. 2569 / 2570) to Gregorian years (2026 / 2027) in English.
4. ${channelStyleRule}
5. ${toneRule}
6. For \`backTranslationTh\`: translate the FINAL English \`draftTextEn\` back into honest, natural Thai preserving the exact same paragraph breaks and line spacing (do NOT blindly copy-paste raw Thai; never emit literal escaped \`\\n\` text; never write meta-commentary like "ระบบได้แปลให้แล้ว").
${isEmail ? '7. If emailSubjectTh is given, convert it to clean English in `emailSubjectEn` and back-translate in `emailSubjectTh`. If only existing emailSubjectEn is given, keep it aligned with the updated message.' : ''}`,
    prompt: [
      params.dealTopic ? `Deal topic: ${params.dealTopic}` : '',
      params.referenceEnglish?.trim()
        ? `Previous English draft (reference for customer name, product terms, and codes):\n"""\n${params.referenceEnglish.trim().slice(0, 1500)}\n"""`
        : '',
      isEmail && params.emailSubjectEn?.trim()
        ? `Current Email Subject (EN): ${params.emailSubjectEn.trim()}`
        : '',
      isEmail && params.emailSubjectTh?.trim()
        ? `Updated Email Subject in Thai: ${params.emailSubjectTh.trim()}`
        : '',
      'Salesperson message in Thai to convert to ready-to-send English:',
      '"""',
      (params.thaiText || '').trim().slice(0, 3000),
      '"""',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}
