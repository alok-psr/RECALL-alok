import assert from 'node:assert/strict';
import test from 'node:test';
import { readIndexProgress } from './indexProgress.js';

test('discovery and an empty folder have no percentage', () => {
  assert.equal(readIndexProgress(null), null);
  assert.equal(readIndexProgress({ status: 'queued' }), null);
  assert.deepEqual(readIndexProgress({ total: 0 }), { total: 0, processed: 0, percent: null });
});

test('progress uses checked files, including skipped or unchanged files', () => {
  assert.deepEqual(readIndexProgress({ total: 12, processed: 7, indexed: 3, unchanged: 3, failed: 1 }),
    { total: 12, processed: 7, percent: 58 });
});

test('progress stays in range and never rounds up to complete', () => {
  assert.equal(readIndexProgress({ total: 251, processed: 250 }).percent, 99);
  assert.equal(readIndexProgress({ total: 12, processed: 13 }).percent, 100);
  assert.equal(readIndexProgress({ total: 12, processed: -1 }).percent, 0);
  assert.equal(readIndexProgress({ total: 12 }).percent, 0);
});
