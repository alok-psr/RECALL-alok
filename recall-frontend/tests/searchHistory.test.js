import assert from 'node:assert/strict';
import test from 'node:test';
import { addHistory, loadHistory, removeHistory, storeHistory } from '../src/searchHistory.js';

const sample = { query: 'Tuition receipt', mode: 'text', folderId: 4, categoryId: null, time: 100 };
const makeStorage = () => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
};

test('deduplicates equivalent searches and keeps the newest across contexts', () => {
  let entries = addHistory([], sample);
  entries = addHistory(entries, { ...sample, query: '  TUITION   receipt ', folderId: '4', time: 200 });
  assert.deepEqual(entries, [{ ...sample, query: 'TUITION receipt', time: 200 }]);
  entries = addHistory(entries, { ...sample, categoryId: 0, time: 300 });
  entries = addHistory(entries, { ...sample, mode: 'all', time: 400 });
  entries = addHistory(entries, { ...sample, folderId: 5, time: 500 });
  assert.deepEqual(entries.map((entry) => entry.time), [500, 400, 300, 200]);
  assert.equal(entries[2].categoryId, 0);
});

test('keeps at most 20 usable entries, newest first', () => {
  let entries = [];
  for (let i = 1; i <= 25; i++) entries = addHistory(entries, { ...sample, query: `file ${i}`, time: i });
  assert.equal(entries.length, 20);
  assert.equal(entries[0].query, 'file 25');
  assert.equal(entries.at(-1).query, 'file 6');
  assert.deepEqual(addHistory(entries, { ...sample, query: ' ' }), entries);
});

test('round-trips storage and removes only the requested context', () => {
  const storage = makeStorage();
  const unsorted = { ...sample, categoryId: 0 };
  const entries = [sample, unsorted];
  assert.equal(storeHistory(entries, storage), true);
  assert.deepEqual(loadHistory(storage), entries);
  assert.deepEqual(removeHistory(entries, { ...sample, query: ' tuition   receipt ' }), [unsorted]);
  assert.equal(storeHistory([], storage), true);
  assert.deepEqual(loadHistory(storage), []);
});

test('invalid JSON, invalid rows, and denied storage do not break search', () => {
  assert.deepEqual(loadHistory({ getItem: () => 'broken' }), []);
  assert.deepEqual(loadHistory({ getItem: () => JSON.stringify([null, {}, sample]) }), [sample]);
  const denied = { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } };
  assert.deepEqual(loadHistory(denied), []);
  assert.equal(storeHistory([sample], denied), false);
});
