import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityFeedKey,
  buildInitialActivityFallback,
  dealInboxKey,
  dealQuotationHistoryKey,
  dealSummaryKey,
  sharedMediaKey,
} from './pipeline-activity-cache';
import { getAccountOverviewKey } from './contact/account-cache-keys';

test('standalone Summary and other right-menu views do not fetch Activity/System logs', () => {
  for (const view of ['summary', 'collaborate', 'information', 'notes', 'sharedMedia', 'quotation']) {
    assert.equal(activityFeedKey('deal', view, true, null), null);
  }
  assert.equal(activityFeedKey('deal', 'activity', false, null), null);
});

test('Activity/System keep separate cache keys and stop at the last page', () => {
  assert.deepEqual(activityFeedKey('deal', 'activity', true, null), ['activity-logs', 'deal', 'COMMENT', '']);
  assert.deepEqual(activityFeedKey('deal', 'system', true, { nextCursor: 'next' }), ['activity-logs', 'deal', 'SYSTEM_UPDATE', 'next']);
  assert.equal(activityFeedKey('deal', 'system', true, {}), null);
});

test('dealSummaryKey: only fetches on-demand when actively viewing summary tab', () => {
  assert.equal(dealSummaryKey('deal-1', 'activity', true), null);
  assert.equal(dealSummaryKey('deal-1', 'collaborate', true), null);
  assert.equal(dealSummaryKey('deal-1', 'notes', true), null);
  assert.equal(dealSummaryKey('deal-1', 'sharedMedia', true), null);
  assert.equal(dealSummaryKey('deal-1', 'summary', false), null);
  assert.equal(dealSummaryKey(undefined, 'summary', true), null);
  assert.deepEqual(dealSummaryKey('deal-1', 'summary', true), ['deal-summary-on-demand', 'deal-1']);
});

test('sharedMediaKey: only fetches on-demand when actively viewing sharedMedia tab', () => {
  assert.equal(sharedMediaKey('deal-1', 'activity', true), null);
  assert.equal(sharedMediaKey('deal-1', 'summary', true), null);
  assert.equal(sharedMediaKey('deal-1', 'notes', true), null);
  assert.equal(sharedMediaKey('deal-1', 'sharedMedia', false), null);
  assert.equal(sharedMediaKey(undefined, 'sharedMedia', true), null);
  assert.deepEqual(sharedMediaKey('deal-1', 'sharedMedia', true), ['opportunity-shared-media', 'deal-1']);
});

test('dealQuotationHistoryKey: only fetches on-demand when viewing quotation -> history with an account', () => {
  assert.equal(dealQuotationHistoryKey('comp-1', 'activity', 'history', true), null);
  assert.equal(dealQuotationHistoryKey('comp-1', 'quotation', 'builder', true), null);
  assert.equal(dealQuotationHistoryKey('comp-1', 'quotation', 'memory', true), null);
  assert.equal(dealQuotationHistoryKey('comp-1', 'quotation', 'history', false), null);
  assert.equal(dealQuotationHistoryKey(null, 'quotation', 'history', true), null);
  assert.deepEqual(dealQuotationHistoryKey('comp-1', 'quotation', 'history', true), [
    'deal-quotation-history',
    'comp-1',
  ]);
});

test('dealInboxKey: strictly on-demand — returns null unless Inbox tab is active & open with companyId', () => {
  assert.equal(dealInboxKey('comp-1', 'activity', true), null);
  assert.equal(dealInboxKey('comp-1', 'progress', true), null);
  assert.equal(dealInboxKey('comp-1', 'inbox', false), null);
  assert.equal(dealInboxKey(null, 'inbox', true), null);
  assert.deepEqual(dealInboxKey('comp-1', 'inbox', true), ['account-gmail-inbox', 'comp-1', '']);
  assert.deepEqual(dealInboxKey('comp-1', 'inbox', true, '  PI 2026 '), [
    'account-gmail-inbox',
    'comp-1',
    'pi 2026',
  ]);
});

test('getAccountOverviewKey is shared cleanly across Contact and Pipeline drawers', () => {
  assert.equal(getAccountOverviewKey(null), null);
  assert.deepEqual(getAccountOverviewKey('comp-1'), ['account-overview', 'comp-1']);
});

test('buildInitialActivityFallback builds instant 0ms activity page from card DTO', () => {
  assert.equal(buildInitialActivityFallback('deal-1', undefined), undefined);
  const createdAt = new Date('2026-12-16T06:00:00.000Z');
  const pages = buildInitialActivityFallback('deal-1', [
    {
      id: 'log-1',
      content: 'Sent quotation',
      type: 'COMMENT',
      createdAt,
      user: { name: 'YUI', image: null },
    },
  ]);
  assert.equal(pages?.length, 1);
  assert.equal(pages?.[0].data[0].id, 'log-1');
  assert.equal(pages?.[0].data[0].user.name, 'YUI');
});

