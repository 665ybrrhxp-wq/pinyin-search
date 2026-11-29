/**
 * 사전 엔진: CC-CEDICT 색인 + 한자 정보(Make Me a Hanzi, Unihan, libhangul 훈음, 부수표)
 * 브라우저(전역 DictLib)와 Node(require) 양쪽에서 동작. 파일을 직접 읽지 않고 loadData()로 데이터를 받음.
 *
 * CC-CEDICT 는 [간체, 번체(같으면 ''), 숫자 병음, 뜻('/'로 구분)] 배열로 받고,
 * 항목은 실제로 필요할 때만 풀어서(entry) 휴대폰에서도 메모리·시작 시간을 아낌.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pinyin'));
  else root.DictLib = factory(root.PinyinLib);
})(typeof self !== 'undefined' ? self : this, function (PinyinLib) {
'use strict';

const { parseCedictPinyin, parseQuery } = PinyinLib;

const HAN_RE = /[\u3400-\u9fff\uf900-\ufaff\u{20000}-\u{3134f}]/u;
const HANGUL_RE = /[\uac00-\ud7a3\u3131-\u318e]/;

/* ---------- 긴 문장 나누기 ---------- */
// 문장부호 → 중국어 전각 부호 (결과 문장에 그대로 살림)
const PUNCT_ZH = { ',': '，', '.': '。', '!': '！', '?': '？', ';': '；', ':': '：', '，': '，', '。': '。', '！': '！', '？': '？', '；': '；', '：': '：', '、': '、', '…': '…' };
const CLAUSE_RE = /([^,，.。!！?？;；:：、…]+)([,，.。!！?？;；:：、…]*)/g;
const CLAUSE_MAX = 78; // 한 조각의 최대 글자 수 (병음 분절 한도 80자 안, 조각마다 따로 분절)
// 이 말 바로 뒤의 得 + 동사는 děi(해야 한다)로 읽음: 주어(대명사)·부사 (我得走了, 还得再努力)
const DEI_AFTER = new Set(['我', '你', '您', '他', '她', '它', '咱', '我们', '你们', '他们', '她们', '咱们', '大家', '谁', '自己', '这', '那', '还', '也', '就', '都', '又', '才', '可', '总', '一定', '还是', '就是', '必须']);

/** 띄어쓰기 없는 긴 병음을 음절 경계 근처(모음 뒤 자음 앞)에서 자름 */
function hardSplit(run, max) {
  const out = [];
  let rest = run;
  while (rest.length > max) {
    let cut = max;
    for (let k = max; k > max - 20 && k > 1; k--) {
      if (/[aeiouv]/i.test(rest[k - 1]) && /[bpmfdtlgkhjqxzcsryw]/i.test(rest[k])) {
        cut = k;
        break;
      }
    }
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * 긴 입력을 구절로 나눔: 문장부호에서 끊고, 그래도 길면 띄어쓰기에서 다시 끊음.
 * joins(앞 음절, 뒤 음절) 가 true 면(두 음절이 한 단어: yi qi → 一起) 그 사이에서는 자르지 않고 한 칸 앞에서 자름.
 * 반환: [{ text, punct }] — punct 는 그 구절 뒤의 전각 부호('' 가능)
 */
function splitClauses(text, { max = CLAUSE_MAX, joins = null } = {}) {
  const out = [];
  for (const m of String(text || '').matchAll(CLAUSE_RE)) {
    const body = m[1].replace(/\s+/g, ' ').trim();
    const punct = [...m[2]].map((c) => PUNCT_ZH[c] || '').join('').slice(0, 2);
    if (!body) {
      if (out.length && punct) out[out.length - 1].punct += punct;
      continue;
    }
    const toks = [];
    for (const tok of body.split(' ')) toks.push(...(tok.length > max ? hardSplit(tok, max) : [tok]));
    const pieces = [];
    let cur = [];
    const len = (arr) => arr.join(' ').length;
    for (const tok of toks) {
      if (cur.length && len([...cur, tok]) > max) {
        // 마지막 음절과 다음 음절이 한 단어면 마지막 음절을 다음 조각으로 넘김
        let carry = [];
        if (joins && cur.length > 1 && joins(cur[cur.length - 1], tok)) carry = [cur.pop()];
        pieces.push(cur.join(' '));
        cur = [...carry, tok];
      } else cur.push(tok);
    }
    if (cur.length) pieces.push(cur.join(' '));
    pieces.forEach((pc, i) => out.push({ text: pc, punct: i === pieces.length - 1 ? punct : '' }));
  }
  return out;
}

const IDS_ARITY = {
  '⿰': 2, '⿱': 2, '⿲': 3, '⿳': 3, '⿴': 2, '⿵': 2, '⿶': 2, '⿷': 2, '⿸': 2, '⿹': 2, '⿺': 2, '⿻': 2,
};

const POSITION_LABEL = {
  변: '왼쪽(변)',
  방: '오른쪽(방)',
  머리: '위(머리)',
  발: '아래(발)',
  엄: '위·왼쪽을 덮음(엄)',
  받침: '왼쪽·아래를 받치는 자리(받침)',
  몸: '바깥을 에워쌈(몸)',
  제부수: '글자 자체가 부수(제부수)',
};

// 부수 이름 끝의 위치 표현 (예: 볼견방(간체), 수레거변)
const POS_SUFFIX_RE = /(변|방|머리|발|엄|받침|몸)(\([^)]*\))?$/;

// Make Me a Hanzi 에 없는 글자를 위해: Unihan 의 간체 부수 표시(149' 등) → 간체 부수 모양
const SIMPLIFIED_RADICAL_FORM = {
  120: '纟', 147: '见', 149: '讠', 154: '贝', 159: '车', 167: '钅', 168: '长', 169: '门', 178: '韦',
  181: '页', 182: '风', 183: '飞', 184: '饣', 187: '马', 195: '鱼', 196: '鸟', 197: '卤', 199: '麦',
  201: '黄', 205: '黾', 210: '齐', 211: '齿', 212: '龙', 213: '龟',
};

const TONE_OF_MARK = (() => {
  const map = new Map();
  const table = { 1: 'āēīōūǖ', 2: 'áéíóúǘḿń', 3: 'ǎěǐǒǔǚň', 4: 'àèìòùǜǹ' };
  for (const [t, chars] of Object.entries(table)) for (const ch of chars) map.set(ch, Number(t));
  return map;
})();

function toneOfMarked(s) {
  for (const ch of String(s).normalize('NFC')) {
    const t = TONE_OF_MARK.get(ch.toLowerCase());
    if (t) return t;
  }
  return 5;
}

function pushMap(map, key, val) {
  const arr = map.get(key);
  if (arr) arr.push(val);
  else map.set(key, [val]);
}

function isBoundOrVariantDef(d) {
  return /^(old |archaic |ancient |obscure |Japanese |Taiwan |)variant of /i.test(d) || /^see [^ ]+\[/i.test(d);
}

/**
 * CC-CEDICT 뜻 정리: 뜻 하나 안의 ';' 는 쉼표로, 양사 표기 "CL:個|个[ge4],件[jian4]" 는 따로 뽑아 ['个','件']
 * 반환: { defs: [뜻...], cl: [양사...] }
 */
function cleanDefs(defs) {
  const out = [];
  const cl = [];
  for (const d of defs || []) {
    if (/^CL:/.test(d)) {
      for (const item of d.slice(3).split(',')) {
        const w = item.replace(/\[.*?\]/g, '').split('|').pop().trim();
        if (w && !cl.includes(w)) cl.push(w);
      }
      continue;
    }
    const s = d.replace(/\s*;\s*/g, ', ').trim();
    if (s) out.push(s);
  }
  return { defs: out, cl };
}

/** "Xi1 an1" → "xi an", "lu:4 se4" → "lv se" (성조 숫자·비음절 토큰 제거) — 색인 키 */
function pinyinKey(py) {
  const k = py.toLowerCase().replace(/u:/g, 'v').replace(/ü/g, 'v').replace(/[1-5]/g, '');
  if (/^[a-z]+(?: [a-z]+)*$/.test(k)) return k;
  return k
    .split(/\s+/)
    .filter((t) => /^[a-z]+$/.test(t))
    .join(' ');
}

class Dictionary {
  constructor() {
    this.raw = []; // [simp, trad|'', pinyin, defs]
    this.cache = [];
    this.byKey = new Map();
    this.bySimp = new Map();
    this.byTrad = new Map();
    this.chars = {}; // Make Me a Hanzi
    this.unihan = {};
    this.hun = {};
    this.freq = {};
    this.hsk = {};
    this.kowikt = {};
    this.radicals = new Map();
    this.loaded = false;
  }

  /** 데이터 객체를 받아 색인을 만듦 */
  loadData({ cedict, mmah, unihan, hun, freq, hsk, kowikt, radicals } = {}) {
    this.raw = cedict || [];
    this.cache = new Array(this.raw.length);
    this.byKey = new Map();
    this.bySimp = new Map();
    this.byTrad = new Map();
    for (let id = 0; id < this.raw.length; id++) {
      const r = this.raw[id];
      pushMap(this.byKey, pinyinKey(r[2]), id);
      pushMap(this.bySimp, r[0], id);
      if (r[1]) pushMap(this.byTrad, r[1], id);
    }
    this.chars = mmah || {};
    this.unihan = unihan || {};
    this.hun = hun || {};
    this.freq = freq || {};
    this.hsk = hsk || {};
    this.kowikt = kowikt || {};
    this.radicals = new Map();
    for (const r of (radicals && radicals.radicals) || []) this.radicals.set(r.num, r);
    this.loaded = true;
    return this;
  }

  get size() {
    return this.raw.length;
  }

  stats() {
    return {
      cedict: this.raw.length,
      chars: Object.keys(this.chars).length,
      unihan: Object.keys(this.unihan).length,
      hun: Object.keys(this.hun).length,
      radicals: this.radicals.size,
      hsk: Object.keys(this.hsk).length,
      freq: Object.keys(this.freq).length,
      kowikt: Object.keys(this.kowikt).length,
    };
  }

  /** id → 풀어 둔 항목 { id, simp, trad, syl, defs, proper, variantOnly } */
  entry(id) {
    let e = this.cache[id];
    if (e) return e;
    const [simp, trad0, py, defStr] = this.raw[id];
    const syl = parseCedictPinyin(py);
    const defs = defStr ? defStr.split('/').filter(Boolean) : [];
    e = {
      id,
      simp,
      trad: trad0 || simp,
      syl,
      numbered: syl
        .filter((s) => s.isSyl)
        .map((s) => s.base + (s.tone || 5))
        .join(''),
      defs,
      proper: syl.some((s) => s.proper),
      variantOnly: defs.length > 0 && defs.every(isBoundOrVariantDef),
    };
    this.cache[id] = e;
    return e;
  }

  /* ---------------- 점수 ---------------- */
  wordFreq(word) {
    return this.freq[word] || 0;
  }

  hskLevel(word) {
    const h = this.hsk[word];
    return h ? h.t || h.n || h.o || null : null;
  }

  /** 이 항목의 발음이 그 단어의 주된 발음이 아닌지 (예: 见 xiàn — 주로 jiàn) */
  isSecondaryReading(e) {
    // 한 글자: Make Me a Hanzi 발음 목록의 첫 번째가 주된 발음 (见 → jiàn, 吗 → ma)
    if ([...e.simp].length === 1 && e.syl[0]) {
      const p = this.chars[e.simp] && this.chars[e.simp].p;
      if (p && p.length) return p[0].normalize('NFC').toLowerCase() !== e.syl[0].marked.normalize('NFC').toLowerCase();
    }
    // 여러 글자: HSK 에 발음이 하나만 있을 때만 판단 (HSK 자료는 CC-CEDICT 의 발음을 모두 나열하기도 함)
    const h = this.hsk[e.simp];
    if (h && h.py && h.py.length === 1) return h.py[0] !== e.numbered;
    return false;
  }

  entryScore(e) {
    // 빈도는 단어(글자) 단위라 드문 발음에도 그대로 붙으므로, 주된 발음이 아니면 깎음
    let s = Math.log10(1 + this.wordFreq(e.simp)) * 10; // 0 ~ 70 정도
    if (this.isSecondaryReading(e)) s -= 15;
    const lv = this.hskLevel(e.simp);
    if (lv) s += 18 - Math.min(9, lv);
    if (e.proper) s -= 12;
    if (e.variantOnly) s -= 25;
    if (e.defs.some((d) => /^surname /i.test(d)) && e.defs.length === 1) s -= 6;
    if (e.defs.some((d) => /^(used in|see also)/i.test(d)) && e.defs.length <= 2) s -= 3;
    s += Math.min(e.defs.length, 6) * 0.4;
    return s;
  }

  /* ---------------- 결과 묶기 ---------------- */
  buildGroups(ids, { imeRank } = {}) {
    const groups = new Map();
    for (const id of ids) {
      const e = this.entry(id);
      let g = groups.get(e.simp);
      if (!g) {
        g = { word: e.simp, ids: [], score: -Infinity };
        groups.set(e.simp, g);
      }
      if (!g.ids.includes(id)) g.ids.push(id);
      g.score = Math.max(g.score, this.entryScore(e));
    }
    for (const g of groups.values()) {
      if (imeRank && imeRank.has(g.word)) g.score += 200 - imeRank.get(g.word) * 4;
    }
    return [...groups.values()].sort((a, b) => b.score - a.score || a.word.length - b.word.length);
  }

  /** 단어 묶음 → 화면에 넘길 형태 */
  serializeGroup(g) {
    const hsk = this.hsk[g.word] || null;
    const hskPy = new Set((hsk && hsk.py) || []);
    let entries = g.ids.map((id) => this.entry(id));
    // 실제 뜻이 있는 항목이 있으면 '이체자(variant of …)'뿐인 항목은 뺌 (是 의 昰 같은 것)
    if (entries.some((e) => !e.variantOnly)) entries = entries.filter((e) => !e.variantOnly);
    const readings = entries
      .sort((a, b) => {
        const am = hskPy.has(a.numbered) ? 1 : 0;
        const bm = hskPy.has(b.numbered) ? 1 : 0;
        const ap = a.proper ? 1 : 0;
        const bp = b.proper ? 1 : 0;
        return bm - am || ap - bp || this.entryScore(b) - this.entryScore(a) || a.id - b.id;
      });
    const first = readings[0];
    return {
      word: g.word,
      trad: first.trad,
      hsk: hsk && (hsk.t || hsk.n || hsk.o) ? { t: hsk.t || null, n: hsk.n || null, o: hsk.o || null } : null,
      readings: readings.map((e) => ({
        trad: e.trad,
        syllables: e.syl.map((s) => ({ t: s.marked, tone: s.isSyl ? s.tone || 5 : 5 })),
        ...cleanDefs(e.defs),
        proper: e.proper,
      })),
      chars: this.charSummaries(first),
    };
  }

  charSummaries(e) {
    const simp = [...e.simp];
    const trad = [...e.trad];
    const out = [];
    simp.forEach((c, i) => {
      if (!HAN_RE.test(c)) return;
      const s = e.syl[i];
      const t = trad[i] && trad[i] !== c ? trad[i] : null;
      out.push({
        c,
        trad: t,
        pinyin: s ? s.marked : '',
        tone: s && s.isSyl ? s.tone || 5 : 5,
        hun: this.hunFor(c, t),
        radical: this.radicalInfo(c, { brief: true }),
        strokes: this.totalStrokes(c),
      });
    });
    return out;
  }

  /* ---------------- 검색 ---------------- */
  /** 병음 검색 → { parsed, groups, interpretations, toneRelaxed, invalid } */
  searchPinyin(q, { imeWords } = {}) {
    const parsed = parseQuery(q);
    const interpretations = [];
    const strict = new Set();
    const loose = new Set();
    for (const seg of parsed.segmentations) {
      const key = seg.map((s) => s.base).join(' ');
      const ids = this.byKey.get(key);
      if (!ids) continue;
      let any = false;
      for (const id of ids) {
        loose.add(id);
        const syls = this.entry(id).syl.filter((s) => s.isSyl);
        const ok = seg.every((s, i) => !s.tone || (syls[i] && (syls[i].tone || 5) === s.tone));
        if (ok) {
          strict.add(id);
          any = true;
        }
      }
      if (any || !parsed.hasTone) {
        interpretations.push(seg.map((s) => s.base + (s.tone ? s.tone : '')).join(' '));
      }
    }
    let ids = strict;
    let toneRelaxed = false;
    if (!strict.size && loose.size && parsed.hasTone) {
      ids = loose;
      toneRelaxed = true;
    }
    const imeRank = new Map();
    (imeWords || []).forEach((w, i) => {
      if (!imeRank.has(w)) imeRank.set(w, i);
    });
    // 입력기 후보가 번체로만 사전에 있으면 간체 묶음으로 연결
    for (const [w, r] of [...imeRank]) {
      if (this.bySimp.has(w)) continue;
      for (const id of this.byTrad.get(w) || []) {
        const simp = this.raw[id][0];
        if (!imeRank.has(simp) || imeRank.get(simp) > r) imeRank.set(simp, r);
      }
    }
    const groups = this.buildGroups([...ids], { imeRank });
    return { parsed, groups, interpretations, toneRelaxed, invalid: parsed.invalid };
  }

  /**
   * 문장 병음 → 단어 나누기 (예: "wo jue de wo hai dei zai nu li" → 我 / 觉得 / 我 / 还 / 得 / 再 / 努力)
   * 음절 구간마다 사전 단어를 후보로 놓고, 점수 합이 가장 큰 조합을 고름(비터비).
   * imeSentence(입력기가 문장 전체를 바꾼 결과)가 있으면 같은 자리 글자와 일치하는 단어를 크게 우대.
   * 각 단어의 발음은 사용자가 입력한 음절에서 정해지므로 다음자도 문맥대로 나옴 (还得 → 得 děi).
   * 반환: { hanzi, words:[{ word, id, start, len }] } | null
   */
  searchSentence(q, { imeSentence } = {}) {
    const parsed = parseQuery(q);
    let best = null;
    for (const seg of parsed.segmentations.slice(0, 6)) {
      const n = seg.length;
      if (n < 2) continue;
      const ime = imeSentence && [...imeSentence].length === n ? [...imeSentence] : null;
      const dp = new Array(n + 1).fill(null);
      dp[0] = { score: 0 };
      for (let i = 0; i < n; i++) {
        if (!dp[i]) continue;
        for (let len = 1; len <= Math.min(6, n - i); len++) {
          const part = seg.slice(i, i + len);
          const ids = this.byKey.get(part.map((s) => s.base).join(' '));
          if (!ids) continue;
          const imeStr = ime ? ime.slice(i, i + len).join('') : null;
          let pick = null;
          let pickScore = -Infinity;
          for (const id of ids) {
            const e = this.entry(id);
            if (e.variantOnly) continue;
            const syls = e.syl.filter((s) => s.isSyl);
            if (!part.every((s, k) => !s.tone || (syls[k] && (syls[k].tone || 5) === s.tone))) continue;
            // 단어 확률의 로그처럼 계산: 조각마다 음수가 붙어 잘게 쪼갤수록 손해 (觉+的 < 觉得)
            // 고유명사(中国·北京·汉语)도 후보로 두고, 같은 단어의 발음끼리는 일반 점수로 가름 (东西 dōngxi)
            let s = Math.log10(1 + this.wordFreq(e.simp)) * 10 - 75 + this.entryScore(e) * 0.05;
            if (e.proper) s -= 3;
            if (this.isSecondaryReading(e)) s -= 15;
            if (this.hskLevel(e.simp)) s += 5;
            if (imeStr && (e.simp === imeStr || e.trad === imeStr)) s += 60 * len; // 글자 수만큼 → 쪼개도 이득 없음
            if (s > pickScore) {
              pickScore = s;
              pick = id;
            }
          }
          if (pick == null) continue;
          const total = dp[i].score + pickScore;
          if (!dp[i + len] || total > dp[i + len].score) dp[i + len] = { score: total, prev: i, pick, len };
        }
      }
      if (!dp[n]) continue;
      const picks = [];
      for (let k = n; k > 0; k = dp[k].prev) picks.unshift({ id: dp[k].pick, start: dp[k].prev, len: dp[k].len });
      const avg = dp[n].score / n;
      if (!best || avg > best.avg) best = { avg, picks, seg };
    }
    if (!best) return null;
    let words = best.picks.map((p) => ({ word: this.entry(p.id).simp, id: p.id, start: p.start, len: p.len }));
    // 성조 없이 친 음절(ba·de)은 문맥으로 발음을 다시 고름 — 사용자가 친 음절·성조와 맞는 항목 안에서만
    const seg = best.seg;
    words = this.contextReadings(words, (i, id) => {
      const part = seg.slice(words[i].start, words[i].start + words[i].len);
      if (!(this.byKey.get(part.map((s) => s.base).join(' ')) || []).includes(id)) return false;
      const syls = this.entry(id).syl.filter((s) => s.isSyl);
      return part.every((s, k) => !s.tone || (syls[k] && (syls[k].tone || 5) === s.tone));
    });
    return { hanzi: words.map((w) => w.word).join(''), words };
  }

  /** 문장 속 단어에 쓸 만한 읽기 (이형자·고유명사·"used in 得瑟" 같은 한 단어 전용 읽기 제외), 사전 순서대로 */
  usableReadings(word) {
    const out = [];
    const seen = new Set();
    for (const id of this.exactIds(word)) {
      const e = this.entry(id);
      if (e.variantOnly || e.proper || /^used in\b/i.test(e.defs[0] || '') || seen.has(e.numbered)) continue;
      seen.add(e.numbered);
      out.push({ id, numbered: e.numbered, marked: e.syl.map((s) => s.marked).join('') });
    }
    return out;
  }

  /**
   * 문맥으로 발음 다시 고르기 (한 글자 단어만, 같은 글자의 다른 사전 항목으로 바꿈)
   * - 구절 끝 어기조사: 吧 ba · 啊 a · 呀 ya · 啦 la · 嘛 ma … (경성이면서 'particle' 인 항목)
   * - 得: 뒤가 了 → dé(얻다), 주어·부사(我·还·也…) 뒤 + 뒤에 말이 이어짐 → děi(해야 한다), 그 밖에 앞말 뒤 → de(구조조사)
   * words: [{ word, id, punct? }] (문장부호가 끼어 있으면 구절 끝으로 봄), allowed(i, id): 바꿔도 되는 항목인지
   * 규칙일 뿐이라 틀릴 수 있음 → 화면에서 다른 읽기를 함께 보여 줌
   */
  contextReadings(words, allowed = () => true) {
    const solid = (w) => !!w && !w.punct;
    const neutral = (e) => e.syl.filter((s) => s.isSyl).every((s) => (s.tone || 5) === 5);
    return words.map((w, i) => {
      if (!solid(w) || w.id == null || [...w.word].length !== 1) return w;
      const ids = this.exactIds(w.word).filter((id) => {
        const e = this.entry(id);
        return !e.variantOnly && !e.proper && allowed(i, id);
      });
      if (ids.length < 2) return w;
      const prev = words[i - 1];
      const next = words[i + 1];
      let prefs = [];
      if (w.word === '得') {
        if (solid(next) && next.word[0] === '了') prefs = [(e) => e.numbered === 'de2'];
        else if (solid(prev) && solid(next) && DEI_AFTER.has(prev.word)) prefs = [(e) => e.numbered === 'dei3', (e) => e.numbered === 'de5'];
        else if (solid(prev)) prefs = [(e) => e.numbered === 'de5'];
      } else if (!solid(next)) {
        prefs = [(e) => neutral(e) && e.defs.some((d) => /particle/i.test(d))];
      }
      for (const want of prefs) {
        const hit = ids.find((id) => want(this.entry(id)));
        if (hit != null) return hit === w.id ? w : { ...w, id: hit };
      }
      return w;
    });
  }

  /**
   * 긴 병음 문장(여러 구절) → 구절마다 searchSentence 로 나눈 뒤 문장부호를 살려 합침.
   * clauses: splitClauses() 결과, imeTops: 구절별 입력기 변환(없으면 null)
   * 반환: { hanzi, words:[{ word, id, punct? }], clauses:[{ text, hanzi, usedIme, ok }] } | null
   */
  /** 사전을 보며 구절 나누기: 두 음절이 사전에 있는 한 단어면 그 사이에서는 자르지 않음 */
  clausesFor(text) {
    const key = (t) => pinyinKey(t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    return splitClauses(text, { joins: (a, b) => this.byKey.has(`${key(a)} ${key(b)}`) });
  }

  searchSentenceClauses(clauses, imeTops = []) {
    const words = [];
    const info = [];
    clauses.forEach((c, i) => {
      const n = (parseQuery(c.text).segmentations[0] || []).length;
      let part = null;
      if (n >= 2) part = this.searchSentence(c.text, { imeSentence: imeTops[i] || null });
      else if (n === 1) {
        const g = this.searchPinyin(c.text).groups[0];
        if (g) part = { hanzi: g.word, words: [{ word: g.word, id: g.ids[0] }] };
      }
      if (part) words.push(...part.words.map((w) => ({ word: w.word, id: w.id })));
      info.push({ text: c.text, hanzi: part ? part.hanzi : '', usedIme: !!(part && imeTops[i] && part.hanzi === imeTops[i]), ok: !!part });
      if (c.punct && words.length) words.push({ word: c.punct, id: null, punct: true });
    });
    if (!words.some((w) => !w.punct)) return null;
    return { hanzi: words.map((w) => w.word).join(''), words, clauses: info };
  }

  /**
   * 한자 문장 → 단어 나누기 (예: 我觉得我还得再努力 → 我 / 觉得 / 我 / 还 / 得 / 再 / 努力)
   * 병음 문장과 같은 방식(단어 빈도의 로그 합이 최대인 조합). 한자가 아닌 문자는 단어 나눔에서 빼되,
   * 문장부호·숫자는 parts/text 에 제자리로 남겨 화면·번역·발음에 씀.
   * 발음은 한자만으로는 정할 수 없으니 그 단어의 주된 발음을 고름 → 다음자(得 děi 등)는 틀릴 수 있음.
   * 반환: { hanzi, words:[{ word, id|null }], text, parts:[{ word, id, punct? }] } | null — 사전에 없는 글자는 id null
   */
  segmentHanzi(text) {
    const all = [...String(text)];
    if (all.filter((c) => HAN_RE.test(c)).length < 2) return null;
    // 한자가 이어진 덩어리마다 따로 나눔 → 문장부호·숫자·띄어쓰기를 넘어 한 단어로 묶지 않음 (北京，大学 ≠ 北京大学)
    const parts = [];
    let run = [];
    let raw = '';
    const flushRaw = () => {
      if (raw) parts.push({ word: raw, id: null, punct: true });
      raw = '';
    };
    const flushRun = () => {
      if (run.length) parts.push(...this.segmentHanRun(run));
      run = [];
    };
    for (const ch of all) {
      if (HAN_RE.test(ch)) {
        flushRaw();
        run.push(ch);
      } else {
        flushRun();
        if (/\s/.test(ch)) flushRaw();
        else raw += PUNCT_ZH[ch] || ch;
      }
    }
    flushRun();
    flushRaw();
    // 한자만으로는 발음이 안 정해지니 앞뒤 단어·문장부호를 보고 다시 고름 (我们走吧 → ba, 还得 → děi)
    const ctx = this.contextReadings(parts);
    const ctxWords = ctx.filter((w) => !w.punct);
    return { hanzi: ctxWords.map((w) => w.word).join(''), words: ctxWords, text: ctx.map((w) => w.word).join(''), parts: ctx };
  }

  /** 한자만 이어진 한 덩어리 → 사전 단어로 나눔 (단어 빈도의 로그 합이 최대인 조합). 반환 [{ word, id|null }] */
  segmentHanRun(chars) {
    const n = chars.length;
    const dp = new Array(n + 1).fill(null);
    dp[0] = { score: 0 };
    for (let i = 0; i < n; i++) {
      if (!dp[i]) continue;
      for (let len = 1; len <= Math.min(8, n - i); len++) {
        const w = chars.slice(i, i + len).join('');
        let pick = null;
        let pickScore = -Infinity;
        for (const id of this.exactIds(w)) {
          const e = this.entry(id);
          if (e.variantOnly) continue;
          let s = Math.log10(1 + this.wordFreq(e.simp)) * 10 - 75 + this.entryScore(e) * 0.05;
          if (this.isSecondaryReading(e)) s -= 15;
          if (e.proper) s -= 3;
          if (s > pickScore) {
            pickScore = s;
            pick = id;
          }
        }
        if (pick == null && len === 1) pickScore = -120; // 사전에 없는 글자도 한 글자로는 지나가게
        else if (pick == null) continue;
        const total = dp[i].score + pickScore;
        if (!dp[i + len] || total > dp[i + len].score) dp[i + len] = { score: total, prev: i, pick, word: w };
      }
    }
    const words = [];
    for (let k = n; k > 0; k = dp[k].prev) {
      const p = dp[k];
      words.unshift({ word: p.pick != null ? this.entry(p.pick).simp : p.word, id: p.pick });
    }
    return words;
  }

  /** 한자 검색: 정확히 일치 → 포함 단어 */
  searchHanzi(q) {
    const text = [...q].filter((c) => HAN_RE.test(c)).join('');
    if (!text) return { groups: [] };
    const exact = this.exactIds(text);
    const exactGroups = this.buildGroups(exact).map((g) => ({ ...g, score: g.score + 1000 }));
    const containing = [];
    for (let id = 0; id < this.raw.length; id++) {
      const r = this.raw[id];
      if (r[0] === text || r[1] === text) continue;
      if (r[0].includes(text) || (r[1] && r[1].includes(text))) containing.push(id);
    }
    // 앞부분이 일치하는 단어를 조금 우대
    const containGroups = this.buildGroups(containing)
      .map((g) => ({ ...g, score: g.score + (g.word.startsWith(text) ? 4 : 0) - g.word.length }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 200);
    return { groups: [...exactGroups, ...containGroups] };
  }

  /** 단어 정확히 찾기 (간체·번체) */
  exactIds(word) {
    return [...(this.bySimp.get(word) || []), ...(this.byTrad.get(word) || [])];
  }

  /**
   * 한국어 위키낱말사전 뜻 (번체 표제어 우선, 간체는 대부분 번체로 넘겨주기만 함)
   * 반환: { text, full, pos, alts:[{pos, terms}], provider, kind:'dict' } | null
   */
  koreanDict(word) {
    const forms = [];
    for (const id of this.bySimp.get(word) || []) {
      const t = this.raw[id][1] || word;
      if (!forms.includes(t)) forms.push(t);
    }
    if (!forms.includes(word)) forms.push(word);
    if ([...word].length === 1) for (const t of this.unihan[word]?.tv || []) if (!forms.includes(t)) forms.push(t);
    let groups = null;
    for (const f of forms) {
      if (this.kowikt[f]) {
        groups = this.kowikt[f];
        break;
      }
    }
    if (!groups || !groups.length) return null;
    const order = this.hsk[word]?.p || [];
    const rank = (pos) => {
      const i = order.indexOf(pos);
      return i >= 0 ? i : pos ? 50 : 99;
    };
    const sorted = [...groups].sort((a, b) => rank(a.pos) - rank(b.pos));
    // 위키낱말사전 풀이 안의 ';' 도 따로따로 나눔 ("~라고 생각하다; ~라는 의견을 가지다" → 두 항목)
    const split = (g) => [...new Set(g.flatMap((x) => x.split(/\s*;\s*/)).map((x) => x.trim()).filter(Boolean))];
    const [main, ...rest] = sorted.map((x) => ({ pos: x.pos, g: split(x.g) }));
    const alts = [];
    if (main.g.length > 3) alts.push({ pos: main.pos, terms: main.g.slice(3) });
    for (const r of rest) alts.push({ pos: r.pos, terms: r.g });
    // 제목줄에는 짧게 (긴 풀이는 말줄임 + 전체는 full 로 전달 → 툴팁)
    const full = main.g.slice(0, 3).join(', ');
    const short = main.g
      .slice(0, 3)
      .map((x) => x.replace(/\s*\([^)]{12,}\)/g, '').trim()) // 긴 괄호 설명은 제목줄에서 생략
      .join(', ');
    const text = short.length > 48 ? short.slice(0, 46).replace(/[\s,;(]+$/u, '') + '…' : short;
    return {
      text,
      full,
      pos: main.pos || null,
      alts,
      provider: '한국어 위키낱말사전',
      kind: 'dict',
    };
  }

  /* ---------------- 한자 정보 ---------------- */
  hunFor(c, trad) {
    if (trad && this.hun[trad]) return this.hun[trad];
    if (this.hun[c]) return this.hun[c];
    for (const t of this.unihan[c]?.tv || []) if (this.hun[t]) return this.hun[t];
    return [];
  }

  totalStrokes(c) {
    return this.unihan[c]?.ts || null;
  }

  parseRS(c) {
    const rs = this.unihan[c]?.rs;
    if (!rs) return null;
    const m = /^(\d+)('*)\.(-?\d+)/.exec(String(rs).split(' ')[0]);
    if (!m) return null;
    return { num: Number(m[1]), simplifiedRadical: m[2].length > 0, extra: Number(m[3]) };
  }

  radicalInfo(c, { brief = false } = {}) {
    const rs = this.parseRS(c);
    const mm = this.chars[c];
    let num = rs?.num || null;
    let form = mm?.r || null;
    if (!num && form) {
      // Unihan 이 없을 때: 부수 모양으로 번호 찾기
      for (const r of this.radicals.values()) {
        if (r.char === form || (r.forms || []).some((f) => f.form === form)) {
          num = r.num;
          break;
        }
      }
    }
    if (!num) return null;
    const r = this.radicals.get(num);
    if (r && form && form !== r.char && !(r.forms || []).some((f) => f.form === form)) {
      // Make Me a Hanzi 의 부수(예: 军→车)가 Unihan 부수(冖)와 다르면 Unihan 기준으로 통일하고,
      // 분해식에 실제로 나오는 그 부수의 모양(视 → 礻, 军 → 冖)을 찾아 씀 — 획수도 Unihan 기준이라 서로 맞음
      const glyphs = [r.char, ...(r.forms || []).map((f) => f.form)];
      const ids = (mm && mm.dc) || '';
      form = glyphs.find((g) => ids.includes(g)) || (rs?.simplifiedRadical && SIMPLIFIED_RADICAL_FORM[num]) || r.char;
    }
    if (!form) form = rs?.simplifiedRadical ? SIMPLIFIED_RADICAL_FORM[num] || r?.char : r?.char;
    if (!r) return { num, char: form, form, name: '', label: form };

    const position = c === form || c === r.char ? '제부수' : idsPosition(mm?.dc, form);
    const forms = r.forms || [];
    // 변형 글리프(亻 氵 讠 …)는 위치와 무관하게 고유 이름을 쓰고,
    // 부수 글자 그대로인 경우(口 女 木 …)는 실제 위치가 맞을 때만 그 이름을 씀 (喜의 口는 '입구변'이 아님)
    const isVariantGlyph = form !== r.char;
    let fe = forms.find((f) => f.form === form && f.position === position);
    if (!fe && isVariantGlyph) {
      const cand = forms.find((f) => f.form === form);
      // 이름에 위치가 박혀 있으면(볼견방, 수레거변 …) 실제 위치가 다를 때는 쓰지 않음 (觉의 见은 아래쪽)
      const conflicts = cand && position && cand.position && cand.position !== position && POS_SUFFIX_RE.test(cand.name);
      if (cand && !conflicts) fe = cand;
    }
    let formName = fe ? fe.name : null;
    if (!formName && position === '변' && r.name) formName = r.name.replace(/\s+/g, '') + '변';
    const label = formName || r.name || form;
    if (brief) return { form, char: r.char, label };
    return {
      num,
      char: r.char,
      form,
      name: r.name,
      formName,
      position,
      positionLabel: position ? POSITION_LABEL[position] : null,
      strokes: r.strokes || null,
      label,
    };
  }

  charInfo(c, { trad } = {}) {
    c = [...String(c)][0];
    if (!c) return null;
    const mm = this.chars[c] || null;
    const uh = this.unihan[c] || null;
    const rs = this.parseRS(c);

    let readings = [];
    if (mm && mm.p && mm.p.length) readings = mm.p.map((p) => ({ t: p, tone: toneOfMarked(p) }));
    else if (uh && uh.mand) readings = [{ t: uh.mand, tone: toneOfMarked(uh.mand) }];
    else {
      const seen = new Set();
      for (const id of this.bySimp.get(c) || []) {
        const s = this.entry(id).syl[0];
        if (s && !seen.has(s.marked)) {
          seen.add(s.marked);
          readings.push({ t: s.marked, tone: s.tone || 5 });
        }
      }
    }

    const traditional = (uh?.tv || []).filter((x) => x !== c);
    const simplified = (uh?.sv || []).filter((x) => x !== c);
    const hunChars = [];
    if (trad && trad !== c) hunChars.push(trad);
    if (this.hun[c]) hunChars.push(c);
    for (const t of traditional) if (!hunChars.includes(t)) hunChars.push(t);
    const hunSources = hunChars.filter((x) => this.hun[x]).map((x) => ({ char: x, hun: this.hun[x] }));

    let decomposition = null;
    if (mm && mm.dc && mm.dc !== '？') {
      const components = [...new Set([...mm.dc].filter((x) => !IDS_ARITY[x] && x !== '？' && x !== c))];
      decomposition = { ids: mm.dc, components };
    }

    let etymology = null;
    if (mm && mm.e) {
      etymology = { type: mm.e.type, hint: mm.e.hint || null, semantic: mm.e.semantic || null, phonetic: mm.e.phonetic || null };
    }

    return {
      c,
      readings,
      traditional,
      simplified,
      hun: hunSources[0]?.hun || [],
      hunSources,
      hangul: uh?.kh || [],
      radical: this.radicalInfo(c),
      strokes: this.totalStrokes(c),
      extraStrokes: rs ? rs.extra : null,
      decomposition,
      etymology,
      definition: mm?.d || uh?.def || null,
      words: this.wordsWithChar(c, 14),
    };
  }

  /** 이 글자가 들어간 단어 (색인 없이 훑어봄: 12만 항목도 수십 ms) */
  wordsWithChar(c, limit) {
    const ids = [];
    for (let id = 0; id < this.raw.length; id++) {
      const r = this.raw[id];
      if ((r[0].includes(c) || (r[1] && r[1].includes(c))) && [...r[0]].length >= 2) ids.push(id);
    }
    const usable = ids.filter((id) => {
      const e = this.entry(id);
      return !e.variantOnly && !e.proper;
    });
    return this.buildGroups(usable)
      .slice(0, limit)
      .map((g) => {
        const e = this.entry(g.ids[0]);
        return {
          word: g.word,
          syllables: e.syl.map((s) => ({ t: s.marked, tone: s.isSyl ? s.tone || 5 : 5 })),
          def: cleanDefs(e.defs).defs.slice(0, 2).join(' · '),
        };
      });
  }
}

/** IDS 분해식에서 부수 위치(변/방/머리/발/엄/받침/몸) 추정 */
function idsPosition(ids, form) {
  if (!ids || !form || ids === '？') return null;
  const chars = [...ids];
  let i = 0;
  function parse() {
    const ch = chars[i++];
    if (ch === undefined) return null;
    const arity = IDS_ARITY[ch];
    if (!arity) return { leaf: ch };
    const kids = [];
    for (let k = 0; k < arity; k++) kids.push(parse());
    return { op: ch, kids };
  }
  const contains = (node) => node && (node.leaf === form || (node.kids || []).some(contains));
  const tree = parse();
  if (!tree || !tree.op) return null;
  const idx = tree.kids.findIndex(contains);
  if (idx < 0) return null;
  const last = tree.kids.length - 1;
  switch (tree.op) {
    case '⿰':
    case '⿲':
      return idx === 0 ? '변' : idx === last ? '방' : null;
    case '⿱':
    case '⿳':
      return idx === 0 ? '머리' : idx === last ? '발' : null;
    case '⿸':
      return idx === 0 ? '엄' : null;
    case '⿺':
      return idx === 0 ? '받침' : null;
    case '⿴':
    case '⿵':
    case '⿶':
    case '⿷':
    case '⿹':
      return idx === 0 ? '몸' : null;
    default:
      return null;
  }
}

return { Dictionary, HAN_RE, HANGUL_RE, idsPosition, toneOfMarked, pinyinKey, splitClauses };
});
