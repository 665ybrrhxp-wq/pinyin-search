/**
 * 단어장 백업 파일 만들기·읽기·합치기 — 브라우저(전역 VocabStore)와 Node(require, 시험용) 양쪽에서 동작
 *  - makeBackup(data): 모든 단어장을 JSON 문자열로 (파일로 내려받아 다른 기기·친구에게 옮김)
 *  - parseBackup(text): 백업 파일을 읽어 검사·정리 (이상한 값은 버리고 길이 제한)
 *  - mergeLists(current, incoming, mode): 'merge' 는 같은 이름 단어장끼리 합치고(같은 단어는 한 번만), 'replace' 는 통째로 바꿈
 *  - 카드 복습(간격 반복, 상자 5칸): grade(item, known) → 알면 다음 상자(1·3·7·14·30일 뒤 다시), 모르면 첫 상자(지금 다시)
 *    항목에 box(0~5)·due(다시 볼 시각, ms)를 저장 → 백업 파일에도 들어감. 메모(memo)도 함께
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VocabStore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPE = 'pinyin-search-vocab';
  const LIMITS = { lists: 20, items: 300, name: 20, text: 400, py: 4000, meaning: 400, memo: 200 }; // 병음은 한자 400자의 몇 배
  const DAY = 24 * 60 * 60 * 1000;
  const INTERVALS = [0, 1, 3, 7, 14, 30]; // 상자 번호 → 며칠 뒤 다시 볼지
  const MAX_BOX = INTERVALS.length - 1;
  const KINDS = new Set(['word', 'sentence', 'char']);

  const str = (v, max) => (typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : '');

  function makeBackup(data, now = new Date()) {
    return JSON.stringify(
      {
        type: TYPE,
        v: 1,
        exportedAt: now.toISOString(),
        lists: (data.lists || []).map((l) => ({
          name: l.name,
          items: (l.items || []).map((x) => {
            const out = { t: x.t, py: x.py || '', ko: x.ko || '', kind: x.kind || 'word', on: x.on !== false, at: x.at || 0 };
            if (x.memo) out.memo = x.memo;
            if (x.box) out.box = x.box;
            if (x.due) out.due = x.due;
            return out;
          }),
        })),
      },
      null,
      1,
    );
  }

  function cleanItem(x) {
    if (!x || typeof x !== 'object') return null;
    const t = str(x.t, LIMITS.text);
    if (!t) return null;
    const item = { t, py: str(x.py, LIMITS.py), ko: str(x.ko, LIMITS.meaning), kind: KINDS.has(x.kind) ? x.kind : 'word', at: Number(x.at) || 0 };
    if (x.on === false) item.on = false;
    const memo = str(x.memo, LIMITS.memo);
    if (memo) item.memo = memo;
    const box = Math.floor(Number(x.box));
    if (box >= 1 && box <= MAX_BOX) item.box = box;
    const due = Number(x.due);
    if (Number.isFinite(due) && due > 0) item.due = due;
    return item;
  }

  /* ---------------- 카드 복습 (간격 반복) ---------------- */

  /** 지금 볼 때가 됐는지 (처음 보는 카드도 포함) */
  const isDue = (x, now = Date.now()) => !x.due || x.due <= now;

  /** 알아요(known=true) / 몰라요 → 새 { box, due } */
  function grade(x, known, now = Date.now()) {
    const box = known ? Math.min((x.box || 0) + 1, MAX_BOX) : 0;
    return { box, due: now + INTERVALS[box] * DAY };
  }

  /** 카드 순서: 볼 때가 된 것 먼저(상자 낮은 것 → 오래 기다린 것), onlyDue 면 그것만. 반환: 항목 번호 목록 */
  function deckOrder(items, { now = Date.now(), onlyDue = false } = {}) {
    const idx = items.map((x, i) => i);
    const due = idx.filter((i) => isDue(items[i], now)).sort((a, b) => (items[a].box || 0) - (items[b].box || 0) || (items[a].due || 0) - (items[b].due || 0) || a - b);
    if (onlyDue) return due;
    const later = idx.filter((i) => !isDue(items[i], now)).sort((a, b) => items[a].due - items[b].due || a - b);
    return [...due, ...later];
  }

  /** 다시 볼 때까지 남은 시간을 사람 말로 */
  function dueLabel(x, now = Date.now()) {
    if (isDue(x, now)) return x.box ? '복습할 때' : '새 카드';
    const days = Math.ceil((x.due - now) / DAY);
    return days <= 1 ? '내일' : `${days}일 뒤`;
  }

  /** 백업 파일 글 → { lists, exportedAt, count } (잘못된 파일이면 Error) */
  function parseBackup(text) {
    let d;
    try {
      d = JSON.parse(String(text || ''));
    } catch {
      throw new Error('백업 파일을 읽을 수 없어요 (JSON 형식이 아니에요)');
    }
    if (!d || d.type !== TYPE || !Array.isArray(d.lists)) throw new Error('병음 사전 단어장 백업 파일이 아니에요');
    const lists = [];
    for (const l of d.lists.slice(0, LIMITS.lists)) {
      if (!l || typeof l !== 'object') continue;
      const name = str(l.name, LIMITS.name) || `단어장${lists.length + 1}`;
      const seen = new Set();
      const items = [];
      for (const raw of Array.isArray(l.items) ? l.items : []) {
        const x = cleanItem(raw);
        if (!x || seen.has(x.t)) continue;
        seen.add(x.t);
        items.push(x);
        if (items.length >= LIMITS.items) break;
      }
      lists.push({ name, items });
    }
    if (!lists.length) throw new Error('백업 파일에 단어장이 없어요');
    return { lists, exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt : null, count: lists.reduce((n, l) => n + l.items.length, 0) };
  }

  /**
   * 단어장 합치기. 반환: { lists, added, skipped }
   *  merge: 같은 이름 단어장에 없는 단어만 더함 · 새 이름은 새 단어장으로(최대 개수까지)
   *  replace: incoming 으로 통째로 바꿈
   */
  function mergeLists(current, incoming, mode = 'merge') {
    if (mode === 'replace') {
      return { lists: incoming.map((l) => ({ name: l.name, items: l.items.map((x) => ({ ...x })) })), added: incoming.reduce((n, l) => n + l.items.length, 0), skipped: 0 };
    }
    const lists = current.map((l) => ({ name: l.name, items: l.items.map((x) => ({ ...x })) }));
    let added = 0;
    let skipped = 0;
    for (const inc of incoming) {
      let target = lists.find((l) => l.name === inc.name);
      if (!target) {
        if (lists.length >= LIMITS.lists) {
          skipped += inc.items.length;
          continue;
        }
        target = { name: inc.name, items: [] };
        lists.push(target);
      }
      const have = new Set(target.items.map((x) => x.t));
      for (const x of inc.items) {
        if (have.has(x.t)) continue;
        if (target.items.length >= LIMITS.items) {
          skipped++;
          continue;
        }
        target.items.push({ ...x });
        have.add(x.t);
        added++;
      }
    }
    return { lists, added, skipped };
  }

  return { TYPE, LIMITS, INTERVALS, makeBackup, parseBackup, mergeLists, isDue, grade, deckOrder, dueLabel };
});
