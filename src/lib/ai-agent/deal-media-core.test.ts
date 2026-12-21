import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDealMediaCatalog,
  extractImageAttachmentsFromActivityContent,
  formatDealMediaIndexForPrompt,
  resolveVerifiedResponseMedia,
  shouldExposeMediaIndexForQuestion,
} from './deal-media-core';

test('extractImageAttachmentsFromActivityContent parses real image tags and ignores PDFs / uploading placeholders', () => {
  const raw = [
    'ส่งภาพกระปุกให้ลูกค้าดูแล้ว',
    '[ATTACHMENT:https://res.cloudinary.com/demo/image/upload/v1/697005_0_0.jpg|697005_0_0.jpg|image/jpeg]',
    '[ATTACHMENT:https://res.cloudinary.com/demo/raw/upload/v1/quote.pdf|quote.pdf|application/pdf]',
    '[ATTACHMENT:uploading...|pending.png|image/png]',
    '[ATTACHMENT:https://res.cloudinary.com/demo/image/upload/v1/S__13074441.webp|S__13074441.webp|image/webp]',
  ].join('\n');

  const imgs = extractImageAttachmentsFromActivityContent(raw);
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].fileName, '697005_0_0.jpg');
  assert.equal(imgs[1].fileName, 'S__13074441.webp');
});

test('buildDealMediaCatalog deduplicates across activity logs & attachments and resolves both mediaIds and cited filenames', () => {
  const catalog = buildDealMediaCatalog({
    activities: [
      {
        dateThai: '31 ต.ค. 2569',
        author: 'YUI',
        content:
          'ส่งตัวอย่างกระปุก 88 cream [ATTACHMENT:https://res.cloudinary.com/demo/697005_0_0.jpg|697005_0_0.jpg|image/jpeg]',
      },
      {
        dateThai: '21 พ.ย. 2569',
        author: 'YUI',
        content:
          'ลูกค้าส่งภาพกระปุกสีส้ม [ATTACHMENT:https://res.cloudinary.com/demo/S__13074441.webp|S__13074441.webp|image/webp]',
      },
    ],
    attachments: [
      {
        cloudinaryUrl: 'https://res.cloudinary.com/demo/697005_0_0.jpg',
        fileName: '697005_0_0.jpg',
        fileType: 'image/jpeg',
        dateThai: '31 ต.ค. 2569',
        author: 'YUI',
      },
    ],
    externalImages: [],
  });

  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].mediaId, 'IMG-1');
  assert.equal(catalog[1].mediaId, 'IMG-2');

  const promptBlock = formatDealMediaIndexForPrompt(catalog);
  assert.match(promptBlock, /IMG-1 \| 31 ต\.ค\. 2569/);
  assert.doesNotMatch(promptBlock, /https:\/\/res\.cloudinary\.com/);

  // Resolves explicit IMG-2 + safety-net cited filename 697005_0_0.jpg, while blocking spoofed URLs
  const resolved = resolveVerifiedResponseMedia({
    catalog,
    requestedIdsOrNames: ['IMG-2', 'https://evil.example.com/spoof.jpg'],
    replyText: 'ทีมงานส่งภาพ 697005_0_0.jpg และ S__13074441.webp แล้วครับ',
    userAskedForImages: true,
  });
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].id, 'IMG-2');
  assert.equal(resolved[1].id, 'IMG-1');
});

test('shouldExposeMediaIndexForQuestion detects visual queries from both text and highlight annotations', () => {
  assert.equal(shouldExposeMediaIndexForQuestion('มีภาพกระปุกมั้ย'), true);
  assert.equal(
    shouldExposeMediaIndexForQuestion('', [
      {
        id: '1',
        index: 1,
        surface: 'advisor',
        exact: 'กระปุกสีส้ม',
        prefix: '',
        suffix: '',
        surroundingText: 'ลูกค้าขอกระปุกสีส้ม',
        comment: 'มีภาพมั้ย',
      },
    ]),
    true
  );
  assert.equal(shouldExposeMediaIndexForQuestion('อัปเดตสถานะการชำระเงินหน่อย'), false);
});
