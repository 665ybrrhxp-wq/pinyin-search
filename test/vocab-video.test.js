'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const VV = require('../docs/lib/vocab-video.js');

const timeline = [
  { item: 0, part: 'zh', start: 0.3, end: 1.0 },
  { item: 0, part: 'ko', start: 1.6, end: 2.4 },
  { item: 1, part: 'zh', start: 4.4, end: 5.1 },
  { item: 1, part: 'ko', start: 5.7, end: 6.3 },
];

test('sceneAt shows the item being read and reveals its meaning when the Korean starts', () => {
  assert.deepEqual(VV.sceneAt(timeline, 0), { idx: 0, showMeaning: false });
  assert.deepEqual(VV.sceneAt(timeline, 1.2), { idx: 0, showMeaning: false });
  assert.deepEqual(VV.sceneAt(timeline, 1.6), { idx: 0, showMeaning: true });
  assert.deepEqual(VV.sceneAt(timeline, 3.9), { idx: 0, showMeaning: true }, 'the gap keeps the previous item on screen');
  assert.deepEqual(VV.sceneAt(timeline, 4.5), { idx: 1, showMeaning: false });
  assert.deepEqual(VV.sceneAt(timeline, 9), { idx: 1, showMeaning: true });
});

test('sceneAt without meanings reveals nothing until the Chinese has been read', () => {
  const zhOnly = [
    { item: 0, part: 'zh', start: 0.3, end: 1.0 },
    { item: 1, part: 'zh', start: 3.0, end: 3.8 },
  ];
  assert.equal(VV.sceneAt(zhOnly, 0.5).showMeaning, false);
  assert.equal(VV.sceneAt(zhOnly, 1.0).showMeaning, true);
  assert.equal(VV.sceneAt(zhOnly, 3.2).idx, 1);
});

// 캔버스 없이 글자 폭을 어림하는 가짜 2D 문맥 (한자·한글은 글자 크기만큼, 나머지는 절반 남짓)
function fakeCtx() {
  const g = {
    font: '',
    measureText(t) {
      const size = Number((g.font.match(/(\d+)px/) || [0, 16])[1]);
      return { width: [...t].reduce((w, c) => w + (/[㐀-鿿가-힯]/.test(c) ? size : size * 0.55), 0) };
    },
  };
  return g;
}

test('layout keeps short words big and fits a 400-character sentence without dropping any hanzi', () => {
  const room = VV.H - 170 - 220;
  const short = VV.layout(fakeCtx(), { t: '喜欢', py: 'xǐ huan' }, '좋아하다');
  assert.equal(short.z, 220);
  assert.ok(short.height <= room);
  const t = '我觉得我还得再努力。'.repeat(40);
  const long = VV.layout(fakeCtx(), { t, py: 'wǒ juéde wǒ hái děi zài nǔlì 。 '.repeat(40), kind: 'sentence' }, '더 열심히 해야겠다는 생각이 든다. '.repeat(10));
  assert.equal(long.zLines.map((l) => l.join('')).join(''), t, 'every hanzi is on screen');
  assert.ok(long.height <= room + 1, `fits (${Math.round(long.height)} <= ${room})`);
  assert.ok(long.pLines.cut || long.kLines.cut, 'only pinyin/meaning lines are shortened (with …)');
});
