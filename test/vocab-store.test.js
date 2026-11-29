'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const VS = require('../docs/lib/vocab-store.js');

const sample = {
  lists: [
    { name: '단어장1', items: [{ t: '喜欢', py: 'xǐ huan', ko: '좋아하다', kind: 'word', at: 1 }, { t: '朋友', py: 'péng you', ko: '친구', on: false }] },
    { name: '여행', items: [{ t: '我觉得我还得再努力。', py: 'wǒ juéde', ko: '더 열심히 해야 할 것 같아요', kind: 'sentence' }] },
  ],
};

test('backup round-trips every list, item and selection state', () => {
  const text = VS.makeBackup(sample, new Date('2026-11-29T05:00:00Z'));
  const parsed = VS.parseBackup(text);
  assert.equal(parsed.exportedAt, '2026-11-29T05:00:00.000Z');
  assert.equal(parsed.count, 3);
  assert.deepEqual(parsed.lists.map((l) => l.name), ['단어장1', '여행']);
  assert.equal(parsed.lists[0].items[1].on, false);
  assert.equal(parsed.lists[0].items[0].on, undefined, 'checked items stay checked (no on:false)');
  assert.equal(parsed.lists[1].items[0].kind, 'sentence');
});

test('parseBackup rejects files that are not vocabulary backups', () => {
  assert.throws(() => VS.parseBackup('not json'), /JSON/);
  assert.throws(() => VS.parseBackup(JSON.stringify({ lists: [] })), /백업 파일이 아니에요/);
  assert.throws(() => VS.parseBackup(JSON.stringify({ type: VS.TYPE, lists: [] })), /단어장이 없어요/);
});

test('parseBackup cleans values: drops empty items, dedupes, trims lengths, fixes kinds', () => {
  const text = JSON.stringify({
    type: VS.TYPE,
    lists: [
      {
        name: '아주아주아주아주아주아주긴단어장이름입니다',
        items: [{ t: '喜欢' }, { t: '喜欢' }, { t: '' }, null, { t: 'x'.repeat(500), kind: 'evil', ko: 5 }],
      },
      { items: [{ t: '你好' }] },
    ],
  });
  const p = VS.parseBackup(text);
  assert.equal([...p.lists[0].name].length, VS.LIMITS.name);
  assert.deepEqual(p.lists[0].items.map((x) => x.t.length), [2, VS.LIMITS.text]);
  assert.equal(p.lists[0].items[1].kind, 'word');
  assert.equal(p.lists[0].items[1].ko, '');
  assert.equal(p.lists[1].name, '단어장2');
});

test('merge adds only new items to same-named lists and appends new lists', () => {
  const current = [{ name: '단어장1', items: [{ t: '喜欢', ko: '좋아하다' }] }];
  const incoming = VS.parseBackup(VS.makeBackup(sample)).lists;
  const r = VS.mergeLists(current, incoming, 'merge');
  assert.deepEqual(r.lists.map((l) => [l.name, l.items.map((x) => x.t).join(',')]), [
    ['단어장1', '喜欢,朋友'],
    ['여행', '我觉得我还得再努力。'],
  ]);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 0);
  assert.equal(current[0].items.length, 1, 'the current lists are not mutated');
});

test('merge respects the list limit; replace swaps everything', () => {
  const full = Array.from({ length: VS.LIMITS.lists }, (_, i) => ({ name: `L${i}`, items: [] }));
  const r = VS.mergeLists(full, [{ name: '새것', items: [{ t: '新' }, { t: '的' }] }], 'merge');
  assert.equal(r.lists.length, VS.LIMITS.lists);
  assert.equal(r.skipped, 2);
  const rep = VS.mergeLists(full, [{ name: '새것', items: [{ t: '新' }] }], 'replace');
  assert.deepEqual(rep.lists.map((l) => l.name), ['새것']);
});

test('backup keeps memo and review progress (box, due)', () => {
  const text = VS.makeBackup({ lists: [{ name: 'A', items: [{ t: '喜欢', memo: '我很喜欢你', box: 2, due: 1800000000000 }, { t: '朋友', box: 9, due: 'x' }] }] });
  const p = VS.parseBackup(text);
  assert.deepEqual([p.lists[0].items[0].memo, p.lists[0].items[0].box, p.lists[0].items[0].due], ['我很喜欢你', 2, 1800000000000]);
  assert.equal(p.lists[0].items[1].box, undefined, 'out-of-range box is dropped');
  assert.equal(p.lists[0].items[1].due, undefined);
});

test('grade moves a known card up one box and an unknown card back to the first box', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 1_000_000;
  assert.deepEqual(VS.grade({}, true, now), { box: 1, due: now + DAY });
  assert.deepEqual(VS.grade({ box: 3 }, true, now), { box: 4, due: now + 14 * DAY });
  assert.deepEqual(VS.grade({ box: 5 }, true, now), { box: 5, due: now + 30 * DAY });
  assert.deepEqual(VS.grade({ box: 4 }, false, now), { box: 0, due: now });
});

test('deckOrder puts due cards first (lower boxes first) and can keep only due cards', () => {
  const now = 10_000;
  const items = [
    { t: 'a', box: 2, due: now + 5 }, // 아직
    { t: 'b' }, // 새 카드
    { t: 'c', box: 3, due: now - 1 }, // 복습할 때
    { t: 'd', box: 1, due: now - 1 }, // 복습할 때 (낮은 상자 먼저)
    { t: 'e', box: 1, due: now + 1 }, // 아직 (곧)
  ];
  assert.deepEqual(VS.deckOrder(items, { now }), [1, 3, 2, 4, 0]);
  assert.deepEqual(VS.deckOrder(items, { now, onlyDue: true }), [1, 3, 2]);
  assert.equal(VS.dueLabel(items[1], now), '새 카드');
  assert.equal(VS.dueLabel(items[2], now), '복습할 때');
  assert.equal(VS.dueLabel({ box: 2, due: now + 3 * 24 * 60 * 60 * 1000 }, now), '3일 뒤');
});

test('backup keeps the full pinyin of a long sentence', () => {
  const t = '我觉得我还得再努力。'.repeat(40); // 400자
  const py = 'wǒ juéde wǒ hái děi zài nǔlì 。 '.repeat(40).trim();
  assert.ok([...py].length > 400);
  const p = VS.parseBackup(VS.makeBackup({ lists: [{ name: 'A', items: [{ t, py, kind: 'sentence' }] }] }));
  assert.equal(p.lists[0].items[0].t, t);
  assert.equal(p.lists[0].items[0].py, py);
});
