'use strict';

/* ================= 공통 ================= */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TONE_KO = { 1: '1성', 2: '2성', 3: '3성', 4: '4성', 5: '경성' };
const ETYM_KO = { pictographic: '상형자', ideographic: '회의자', pictophonetic: '형성자' };
const IDS_KO = {
  '⿰': '좌우 결합', '⿱': '상하 결합', '⿲': '좌·중·우 결합', '⿳': '상·중·하 결합', '⿴': '전체를 에워쌈',
  '⿵': '위에서 에워쌈', '⿶': '아래에서 에워쌈', '⿷': '왼쪽에서 에워쌈', '⿸': '왼쪽 위에서 에워쌈',
  '⿹': '오른쪽 위에서 에워쌈', '⿺': '왼쪽 아래에서 에워쌈', '⿻': '겹침',
};
const PAGE = 20;

const svc = window.PinyinService;
const HW_DATA = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1';

const state = {
  query: '',
  offset: 0,
  total: 0,
  token: 0,
  meaningQueue: new Set(),
  meaningTimer: null,
  writer: null,
};

// 儿화(r)는 앞 음절에 붙여 표기: yī diǎn r → yī diǎnr
const isErhua = (s, i) => i > 0 && /^r$/i.test(s.t);

function pinyinHTML(syllables) {
  return (syllables || [])
    .map(
      (s, i) =>
        `${i === 0 || isErhua(s, i) ? '' : ' '}<span class="t${s.tone || 5}" title="${TONE_KO[s.tone || 5]}">${esc(s.t)}</span>`,
    )
    .join('');
}

function pinyinText(syllables) {
  return (syllables || []).map((s, i) => (i === 0 || isErhua(s, i) ? '' : ' ') + s.t).join('');
}

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

/* ================= 발음 (TTS) ================= */
let zhVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const voices = speechSynthesis.getVoices();
  zhVoice =
    voices.find((v) => /zh[-_]CN/i.test(v.lang) && /natural|online/i.test(v.name)) ||
    voices.find((v) => /zh[-_]CN/i.test(v.lang)) ||
    voices.find((v) => /^zh/i.test(v.lang) && !/HK|TW/i.test(v.lang)) ||
    null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

/*
 * 발음: 온라인이면 음성 파일(Google TTS mp3)을 먼저 재생하고, 오프라인이거나 실패하면 기기 음성(speechSynthesis).
 * 아이폰은 무음 스위치가 켜져 있으면 speechSynthesis 소리가 안 나고, cancel() 직후 speak() 를 무시하는
 * WebKit 버그도 있어 오류 없이 조용히 실패함 → 음성 파일(무음 모드에서도 재생됨)을 우선 사용.
 * 오디오 요소는 하나를 재사용 (iOS 는 사용자 터치 안에서 play() 해야 하므로 클릭 처리에서 바로 호출).
 */
const ttsAudio = new Audio();
ttsAudio.preload = 'auto';

let speakChain = 0; // 긴 문장을 나눠 이어 읽을 때의 순번 (새로 누르면 이전 이어 읽기는 멈춤)

/** 발음 듣기. 음성 파일은 한 번에 200자까지라, 긴 문장은 문장부호 단위로 나눠 이어서 읽음 */
function speak(text) {
  if (!text) return;
  const my = ++speakChain;
  const parts = window.VocabAudio ? window.VocabAudio.splitText(text, 100) : [String(text)];
  if (parts.length <= 1 || navigator.onLine === false) return speakOne(text); // 기기 음성은 긴 문장도 한 번에 읽음
  let i = 0;
  // 한 조각이 끝나면(음성 파일이든 기기 음성이든) 다음 조각 — 새로 누르면 순번이 바뀌어 멈춤
  const next = () => {
    if (my !== speakChain || i >= parts.length) return;
    speakOne(parts[i++], next);
  };
  next();
}

/** 한 조각 읽기. onDone: 다 읽었을 때 (이어 읽기용) */
function speakOne(text, onDone) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // Safari 16.4+: 무음 모드에서도 재생
  } catch {
    /* noop */
  }
  if (navigator.onLine === false) return speakWithDevice(text, onDone);
  let settled = false;
  const fallback = () => {
    if (settled) return;
    settled = true;
    cleanup();
    speakWithDevice(text, onDone);
  };
  const ok = () => {
    settled = true;
    cleanup();
    if (onDone) ttsAudio.addEventListener('ended', onDone, { once: true });
  };
  const timer = setTimeout(fallback, 4000);
  function cleanup() {
    clearTimeout(timer);
    ttsAudio.removeEventListener('playing', ok);
    ttsAudio.removeEventListener('error', fallback);
  }
  ttsAudio.addEventListener('playing', ok);
  ttsAudio.addEventListener('error', fallback);
  try {
    ttsAudio.pause();
    ttsAudio.src = svc.ttsUrl(text);
    const p = ttsAudio.play();
    if (p && p.catch) p.catch(fallback);
  } catch {
    fallback();
  }
}

function speakWithDevice(text, onDone) {
  if (!('speechSynthesis' in window)) return toast('이 기기에서는 발음을 들을 수 없어요');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN'; // 음성 목록을 못 받아도 lang 만으로 기기의 중국어 음성을 고름
  if (zhVoice) u.voice = zhVoice;
  u.rate = 0.8;
  u.onend = () => onDone && onDone();
  u.onerror = (e) => {
    if (e.error === 'canceled' || e.error === 'interrupted') return; // 새로 누른 소리 때문에 끊김 → 이어 읽기도 멈춤
    toast('발음이 나오지 않아요. 무음 모드와 음량을 확인해 주세요');
  };
  if (speechSynthesis.speaking || speechSynthesis.pending) {
    speechSynthesis.cancel();
    setTimeout(() => speechSynthesis.speak(u), 60); // cancel 직후 바로 speak 하면 Safari 가 무시함
  } else {
    speechSynthesis.speak(u);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했어요: ' + text);
  } catch {
    toast('복사하지 못했어요');
  }
}

/* ================= 검색 기록 ================= */
const HISTORY_KEY = 'pinyin-search:history';
function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}
function saveHistory(q) {
  try {
    const list = [q, ...loadHistory().filter((x) => x !== q)].slice(0, 12);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* 저장소 사용 불가 */
  }
  renderHistory();
}
function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* noop */
  }
  renderHistory();
}
function renderHistory() {
  const el = $('#history');
  const list = loadHistory();
  if (!list.length) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  el.innerHTML =
    `<span class="row-label" title="검색 기록은 이 기기(브라우저)에만 저장되고 서버로 보내지 않아요">최근 · 이 기기에만</span>` +
    list.map((q) => `<button type="button" class="chip history" data-q="${esc(q)}">${esc(q)}</button>`).join('') +
    `<button type="button" class="chip" data-clear-history title="기록 지우기">✕ 지우기</button>`;
}

/* ================= 검색 ================= */
/**
 * record: 검색 기록(이 기기 localStorage)에 남길지. 직접 입력·선택한 검색만 남기고,
 * 링크(?q=)로 열기·새로고침·뒤로 가기(push=false)와 예시 칩은 남기지 않는다.
 */
async function search(q, { push = true, offset = 0, record = push } = {}) {
  q = String(q || '').trim();
  if (!q) return;
  const token = ++state.token; // 늦게 도착한 이전 검색 결과는 버림
  const results = $('#results');
  const more = $('#more');

  if (offset === 0) {
    state.query = q;
    state.offset = 0;
    $('#q').value = q;
    $('#status').innerHTML = '';
    results.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    more.hidden = true;
    if (push) {
      const url = `?q=${encodeURIComponent(q)}`;
      if (location.search !== url) history.pushState({ q }, '', url);
    }
    document.title = `${q} · 병음 사전`;
  } else {
    more.disabled = true;
    more.textContent = '불러오는 중…';
  }

  try {
    const data = await svc.search(q, { offset, limit: PAGE });
    if (token !== state.token) return;
    if (offset === 0) {
      results.innerHTML = '';
      renderStatus(data);
      if (record) saveHistory(q);
    }
    if (offset === 0 && data.char) {
      results.appendChild(charCard(data.char));
      queueMeanings([data.char.c]);
    }
    if (offset === 0 && data.sentence) {
      results.appendChild(sentenceCard(data.sentence));
      if (!data.sentence.korean) queueMeanings([data.sentence.hanzi]);
    }
    for (const g of data.groups) results.appendChild(groupCard(g));
    if (offset === 0 && data.sentence) {
      const first = data.sentence.words.findIndex((w) => w.alts);
      if (first >= 0) renderBench(results.querySelector('.card.sentence'), first);
    }
    state.offset = offset + data.groups.length;
    state.total = data.total;
    more.hidden = state.offset >= data.total;
    more.disabled = false;
    more.textContent = `결과 더 보기 (${state.offset}/${data.total})`;
    if (offset === 0 && !data.groups.length) {
      results.innerHTML = `<div class="empty">검색 결과가 없어요.<br>병음 철자를 확인하거나 성조를 빼고 다시 검색해 보세요.</div>`;
    }
    queueMeanings(data.groups.filter((g) => !g.korean).map((g) => g.word));
  } catch (err) {
    if (token !== state.token) return;
    if (offset === 0) results.innerHTML = '';
    $('#status').innerHTML = `<span class="err">검색하지 못했어요: ${esc(err.message)}</span>`;
    more.disabled = false;
  }
}

function renderStatus(data) {
  const parts = [];
  if (data.mode === 'pinyin') {
    if (data.interpretations?.length) {
      parts.push(
        `<span class="interp">음절 나눔: ${data.interpretations
          .slice(0, 6)
          .map((s) => `<span class="pill">${esc(s)}</span>`)
          .join('')}</span>`,
      );
    }
    parts.push(`<span>결과 ${data.total}개</span>`);
    if (data.toneRelaxed) parts.push(`<span class="warn">성조가 맞는 단어가 없어 성조 없이 찾은 결과예요</span>`);
  } else if (data.mode === 'sentence') {
    parts.push(`<span>문장으로 풀이 · 단어 ${data.total}개</span>`);
  } else if (data.mode === 'hanzi') {
    parts.push(`<span>한자 검색 · 결과 ${data.total}개</span>`);
  } else if (data.mode === 'korean') {
    parts.push(
      `<span>한국어 → 중국어: ${(data.translations || []).map((t) => `<span class="pill" lang="zh-Hans">${esc(t)}</span>`).join(' ') || '번역 없음'} · 결과 ${data.total}개</span>`,
    );
  }
  if (data.invalid?.length) parts.push(`<span class="warn">병음이 아닌 부분: ${esc(data.invalid.join(', '))}</span>`);
  for (const w of data.warnings || []) parts.push(`<span class="warn">${esc(w)}</span>`);
  $('#status').innerHTML = parts.join(' · ');
}

function hskBadge(hsk) {
  if (!hsk) return '';
  const lv = (n) => (n >= 7 ? '7-9' : String(n));
  const tip = [];
  if (hsk.t) tip.push(`HSK 3.0 (2026 개정) ${lv(hsk.t)}급`);
  if (hsk.n) tip.push(`HSK 3.0 (2021) ${lv(hsk.n)}급`);
  if (hsk.o) tip.push(`구HSK ${hsk.o}급`);
  const main = hsk.t || hsk.n;
  if (main) return `<span class="badge" title="${esc(tip.join(' · '))}">HSK ${lv(main)}</span>`;
  return `<span class="badge muted" title="${esc(tip.join(' · '))}">구HSK ${hsk.o}</span>`;
}

function meaningAltsHTML(alts) {
  return (alts || [])
    .filter((a) => a.terms && a.terms.length)
    .slice(0, 4)
    .map((a) => `${a.pos ? `<span class="pos">${esc(a.pos)}</span>` : ''}${esc(a.terms.slice(0, 5).join(', '))}`)
    .join(' <span class="sep">·</span> ');
}

function charChip(ch) {
  const hun = (ch.hun && ch.hun[0]) || '';
  const rad = ch.radical ? `${ch.radical.form} ${ch.radical.label}` : '';
  const tradNote = ch.trad && ch.trad !== ch.c ? ` <span lang="zh-Hant">(${esc(ch.trad)})</span>` : '';
  return `<button type="button" class="char-chip" data-char="${esc(ch.c)}" data-trad="${esc(ch.trad || '')}" title="${esc(ch.c)} 한자 정보 보기" aria-label="${esc(ch.c)} ${esc(ch.pinyin || '')} ${esc(hun)} — 한자 정보 보기">
    <span class="big" lang="zh-Hans">${esc(ch.c)}</span>
    <span class="meta">
      <span class="l1"><span class="t${ch.tone || 5}">${esc(ch.pinyin || '')}</span> · ${esc(hun || '훈음 정보 없음')}${tradNote}</span>
      <span class="l2">${rad ? `부수 ${esc(rad)}` : '부수 정보 없음'}${ch.strokes ? ` · ${ch.strokes}획` : ''}</span>
    </span>
  </button>`;
}

function groupCard(g) {
  const r0 = g.readings[0];
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.word = g.word;
  card.dataset.py = pinyinText(r0.syllables);
  card.dataset.en = (r0.defs || []).slice(0, 2).join(', ');

  // 늘 보이는 줄: 번체 · 양사 · [영어 뜻] 버튼
  const cls = [...new Set(g.readings.flatMap((r) => r.cl || []))];
  const metaBits = [];
  if (g.trad && g.trad !== g.word) metaBits.push(`<span class="trad" lang="zh-Hant" title="번체자">繁 ${esc(g.trad)}</span>`);
  if (cls.length) metaBits.push(`<span class="cl" title="이 명사에 쓰는 양사">양사 <span lang="zh-Hans">${esc(cls.join(', '))}</span></span>`);
  metaBits.push(
    `<button type="button" class="en-toggle" data-act="en" aria-expanded="false">영어 뜻 ${g.readings.length > 1 ? `(${g.readings.length}가지 발음) ` : ''}▾</button>`,
  );
  const sensesHTML = (defs) =>
    (defs || []).length
      ? defs.map((d) => `<span class="sense">${esc(d)}</span>`).join('<span class="sense-sep">·</span>')
      : '<span class="sense">—</span>';
  // 접힌 상자: 발음별 영어 뜻 (뜻 사이 ';' 대신 · 로 구분)
  const enHTML = `<ul class="readings en-box" hidden>${g.readings
    .map(
      (r) =>
        `<li>${g.readings.length > 1 ? `<span class="r-py">${pinyinHTML(r.syllables)}</span>` : ''}<span class="r-def">${
          r.trad && r.trad !== g.trad ? `<span class="trad" lang="zh-Hant">繁 ${esc(r.trad)}</span> ` : ''
        }${sensesHTML(r.defs)}</span></li>`,
    )
    .join('')}</ul>`;
  // 따라 말하기는 머리의 아이콘이 많아지지 않게 이 줄에 둠
  metaBits.push('<button type="button" class="en-toggle" data-act="shadow">🎙 따라 말하기</button>');
  const readingsHTML = `<div class="meta-row">${metaBits.join('<span class="sense-sep">·</span>')}</div>${enHTML}`;

  const ko = g.korean;
  card.innerHTML = `
    <div class="card-head">
      <div class="actions">
        ${hskBadge(g.hsk)}
        <button type="button" class="icon-btn" data-act="speak" aria-label="발음 듣기" title="발음 듣기">🔊</button>
        <button type="button" class="icon-btn" data-act="copy" aria-label="복사" title="'한자 (병음): 뜻' 형식으로 복사">⧉</button>
        <button type="button" class="icon-btn vocab-btn" data-act="vocab" aria-label="단어장에 넣기" title="단어장에 넣기">＋</button>
      </div>
      <p class="headline"><span class="word" lang="zh-Hans">${esc(g.word)}</span> <span class="py"><span class="paren">(</span>${pinyinHTML(
        r0.syllables,
      )}<span class="paren">)</span></span><span class="paren">:</span> <span class="ko ${ko ? '' : 'pending'}" data-ko>${
        ko ? esc(ko.text) : '한국어 뜻 불러오는 중…'
      }</span></p>
    </div>
    <p class="ko-alts" data-alts hidden></p>
    ${readingsHTML}
    <div class="chars">${(g.chars || []).map(charChip).join('')}</div>`;
  if (ko) fillMeaning(card, ko);
  return card;
}

/** 한자 한 글자 검색 시 맨 위에 보여 주는 글자 카드 (훈음·부수·획수·구성 요약, 자세히는 서랍) */
function charCard(info) {
  const r = info.radical;
  const card = document.createElement('article');
  card.className = 'card char-card';
  card.dataset.word = info.c;
  card.dataset.py = (info.readings || []).map((p) => p.t).join(', ');
  card.dataset.en = info.definition || '';
  const rows = [];
  const hun = (info.hunSources || [])
    .map((h) => `<span lang="zh-Hant">${esc(h.char)}</span> ${esc(h.hun.slice(0, 4).join(' / '))}`)
    .join('<br>');
  rows.push(['훈음', hun || '—']);
  if (r) {
    const bits = [`<b lang="zh-Hans">${esc(r.form)}</b>${r.form !== r.char ? `(<span lang="zh-Hant">${esc(r.char)}</span>)` : ''} ${esc(r.label)}`];
    if (r.positionLabel) bits.push(esc(r.positionLabel));
    if (r.num) bits.push(`제${r.num}부수`);
    rows.push(['부수', bits.join(' · ')]);
  }
  if (info.strokes) rows.push(['획수', `총 ${info.strokes}획${info.extraStrokes != null ? ` (부수 외 ${info.extraStrokes}획)` : ''}`]);
  const comps = info.decomposition?.components || [];
  if (comps.length) {
    const op = IDS_KO[[...(info.decomposition.ids || '')][0]];
    rows.push([
      '구성',
      comps.map((x) => `<button type="button" class="comp" data-char="${esc(x)}" lang="zh-Hans">${esc(x)}</button>`).join(' + ') +
        (op ? ` <span class="legend">${op}</span>` : ''),
    ]);
  }
  if (info.etymology?.type) rows.push(['글자 유래', esc(ETYM_KO[info.etymology.type] || info.etymology.type)]);
  card.innerHTML = `
    <div class="card-head">
      <div class="actions">
        <button type="button" class="icon-btn" data-act="speak" aria-label="발음 듣기" title="발음 듣기">🔊</button>
        <button type="button" class="icon-btn" data-act="copy" aria-label="복사" title="'한자 (병음): 뜻' 형식으로 복사">⧉</button>
        <button type="button" class="icon-btn vocab-btn" data-act="vocab" aria-label="단어장에 넣기" title="단어장에 넣기">＋</button>
      </div>
      <div class="hero">
        <div class="hero-char" lang="zh-Hans">${esc(info.c)}</div>
        <div class="hero-info">
          <div class="hero-py">${(info.readings || []).map((p) => `<span class="t${p.tone || 5}">${esc(p.t)}</span>`).join(' · ') || '—'}</div>
          <div class="hero-hun">${esc((info.hun || [])[0] || '훈음 정보 없음')}</div>
          <div class="hero-trad">${info.traditional?.length ? `번체 <span lang="zh-Hant">${esc(info.traditional.join(' '))}</span>` : ''}</div>
        </div>
      </div>
    </div>
    <p class="headline"><span class="ko pending" data-ko>뜻 불러오는 중…</span></p>
    <p class="ko-alts" data-alts hidden></p>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <div class="meta-row"><button type="button" class="char-open" data-open-char="${esc(info.c)}">✎ 획순·자세히 보기</button></div>`;
  return card;
}

/** 문장 카드: 한자 문장 + 병음 + 번역 + 단어 나눔 (단어 칩을 누르면 그 단어 카드로 이동) */
function sentenceCard(s) {
  const card = document.createElement('article');
  card.className = 'card sentence';
  card._sent = s; // 단어를 누르면 아래 작업대에 풀이를 보여 줄 때 씀
  card.dataset.word = s.hanzi;
  // 문장부호·숫자(punct)는 병음 없이 그대로 보여 줌
  card.dataset.py = s.words.map((w) => (w.punct ? w.word : pinyinText(w.syllables).replace(/ /g, ''))).join(' ');
  card.dataset.en = '';
  let segHTML = '';
  let needSep = false;
  for (const [i, w] of s.words.entries()) {
    if (w.punct) {
      segHTML += `<span class="seg-punct" lang="zh-Hans">${esc(w.word)}</span>`;
      needSep = false;
      continue;
    }
    if (needSep) segHTML += '<span class="seg-sep">/</span>';
    segHTML += `<button type="button" class="seg-chip${w.alts ? ' multi' : ''}" data-pick="${i}" aria-pressed="false" title="${esc(w.word)} 풀이 보기">
          <span class="w" lang="zh-Hans">${esc(w.word)}</span><span class="p">${pinyinHTML(w.syllables)}</span></button>`;
    needSep = true;
  }
  card.innerHTML = `
    <div class="card-head">
      <div class="actions">
        <button type="button" class="icon-btn" data-act="speak" aria-label="문장 발음 듣기" title="문장 발음 듣기">🔊</button>
        <button type="button" class="icon-btn" data-act="shadow" aria-label="따라 말하기" title="따라 말하기 (녹음해서 비교)">🎙</button>
        <button type="button" class="icon-btn" data-act="copy" aria-label="복사" title="'문장 (병음): 뜻' 형식으로 복사">⧉</button>
        <button type="button" class="icon-btn vocab-btn" data-act="vocab" aria-label="단어장에 넣기" title="단어장에 넣기">＋</button>
      </div>
      <p class="headline"><span class="word" lang="zh-Hans">${esc(s.hanzi)}</span></p>
    </div>
    <p class="sent-py">${s.words
      .map((w) =>
        w.punct
          ? `<span class="sent-p">${esc(w.word)}</span>`
          : `<span class="sent-w">${pinyinHTML(w.syllables).replace(/> </g, '><')}</span>`,
      )
      .join(' ')}</p>
    <p class="headline"><span class="ko ${s.korean ? '' : 'pending'}" data-ko>${s.korean ? esc(s.korean.text) : '번역 불러오는 중…'}</span></p>
    <p class="ko-alts" data-alts hidden></p>
    <div class="seg">${segHTML}</div>
    <p class="bench-hint" data-bench-hint>단어를 누르면 여기에 풀이가 나와요</p>
    <div class="bench" data-bench hidden></div>`;
  if (s.korean) fillMeaning(card, s.korean);
  return card;
}

/**
 * 문장 작업대: 문장 속 단어를 누르면 문장은 그대로 두고 바로 아래에 그 단어 풀이를 보여 줌
 * (뜻·품사·글자 칩은 아래 단어 카드에서 가져오고, 없으면 뜻만 따로 불러옴)
 */
function renderBench(card, idx) {
  const s = card && card._sent;
  const w = s && s.words[idx];
  if (!w || w.punct) return;
  card.querySelectorAll('.seg-chip').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.pick) === idx)));
  const src = document.querySelector(`.card:not(.sentence):not(.bench)[data-word="${CSS.escape(w.word)}"]`);
  const ko = (src && src.dataset.ko) || '';
  const en = (src && src.dataset.en) || ''; // 문장 결과의 단어 카드는 이 문장에서 고른 읽기 하나뿐 → 그 읽기의 영어 풀이
  const pos = src && src.querySelector('.pos-tag') ? src.querySelector('.pos-tag').textContent : '';
  const chars = src && src.querySelector('.chars') ? src.querySelector('.chars').innerHTML : '';
  const py = pinyinText(w.syllables);
  const bench = card.querySelector('[data-bench]');
  bench.className = 'card bench';
  bench.dataset.word = w.word;
  bench.dataset.py = py;
  bench.dataset.ko = ko;
  bench.dataset.en = en;
  bench.innerHTML = `
    <div class="bench-head">
      <span class="bench-w${[...w.word].length >= 3 ? ' long' : ''}" lang="zh-Hans">${esc(w.word)}</span>
      <div class="bench-info">
        <span class="bench-py">${pinyinHTML(w.syllables)}</span>
        <span class="bench-ko">${pos ? `<span class="pos-tag">${esc(pos)}</span>` : ''}<span class="ko ${ko ? '' : 'pending'}" data-ko>${ko ? esc(ko) : '뜻 불러오는 중…'}</span></span>
      </div>
    </div>
    <p class="ko-alts" data-alts hidden></p>
    ${
      w.alts
        ? `<p class="bench-warn">읽는 법이 여러 개예요. 이 문장에서는 <b>${esc(py)}</b>${en ? ` <span class="bench-gloss" lang="en">(${esc(en)})</span>` : ''} · 다른 읽기: ${w.alts.map(esc).join(', ')}</p>`
        : ''
    }
    ${chars ? `<div class="chars">${chars}</div>` : ''}
    <div class="bench-acts">
      <button type="button" class="vk-btn" data-act="speak">🔊 듣기</button>
      <button type="button" class="vk-btn" data-act="shadow">🎙 따라 말하기</button>
      <button type="button" class="vk-btn" data-open-char="${esc([...w.word][0])}">✎ 획순</button>
      <button type="button" class="icon-btn vocab-btn" data-act="vocab" aria-label="단어장에 넣기" title="단어장에 넣기">＋</button>
      ${src ? `<button type="button" class="vk-link" data-jump="${esc(w.word)}">단어 카드로 ↓</button>` : ''}
    </div>`;
  bench.hidden = false;
  const hint = card.querySelector('[data-bench-hint]');
  if (hint) hint.hidden = true;
  if (!ko) queueMeanings([w.word]);
  if (window.Vocab) window.Vocab.refreshButtons();
}

/* ================= 한국어 뜻 (비동기) ================= */
function queueMeanings(words) {
  for (const w of words) state.meaningQueue.add(w);
  clearTimeout(state.meaningTimer);
  state.meaningTimer = setTimeout(flushMeanings, 30);
}

async function flushMeanings() {
  const words = [...state.meaningQueue].slice(0, 25);
  words.forEach((w) => state.meaningQueue.delete(w));
  if (!words.length) return;
  try {
    const data = await svc.meanings(words);
    for (const w of words) {
      document.querySelectorAll(`.card[data-word="${CSS.escape(w)}"]`).forEach((card) => fillMeaning(card, data.items[w]));
    }
  } catch {
    for (const w of words) {
      document.querySelectorAll(`.card[data-word="${CSS.escape(w)}"]`).forEach((card) => fillMeaning(card, null));
    }
  }
  if (state.meaningQueue.size) flushMeanings();
}

function fillMeaning(card, m) {
  const ko = card.querySelector('[data-ko]');
  const alts = card.querySelector('[data-alts]');
  if (!m || !m.text) {
    ko.className = 'ko failed';
    ko.textContent = card.dataset.en || '한국어 뜻을 불러오지 못했어요';
    ko.title = '한국어 뜻을 불러오지 못해 영어 뜻을 보여 드려요';
    return;
  }
  ko.className = 'ko';
  ko.innerHTML =
    (m.pos ? `<span class="pos-tag">${esc(m.pos)}</span>` : '') +
    esc(m.text) +
    (m.kind === 'mt' ? ` <span class="mt-tag" title="사전에 한국어 풀이가 없어 자동 번역한 뜻이에요. 참고해 주세요.">자동 번역</span>` : '');
  ko.title = [m.full && m.full !== m.text ? m.full : '', m.provider ? `출처: ${m.provider}` : ''].filter(Boolean).join('\n');
  card.dataset.ko = m.text;
  const altText = meaningAltsHTML(m.alts);
  if (altText) {
    alts.innerHTML = altText;
    alts.hidden = false;
  }
}

/* ================= 한자 상세 ================= */
function openDrawer() {
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#drawer-close').focus();
}

function closeDrawer() {
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
  document.body.style.overflow = '';
  try {
    state.writer?.cancelQuiz?.();
  } catch {
    /* noop */
  }
  state.writer = null;
  state.lastChip?.focus?.();
}

async function openChar(c, trad) {
  const body = $('#drawer-body');
  body.innerHTML = `<div class="skeleton" style="height:180px"></div>`;
  $('#drawer-title').textContent = `한자 정보 · ${c}`;
  openDrawer();
  let info;
  try {
    info = await svc.charInfo(c, trad);
  } catch (err) {
    body.innerHTML = `<p class="err">정보를 불러오지 못했어요: ${esc(err.message)}</p>`;
    return;
  }
  renderChar(info);
}

function renderChar(info) {
  const body = $('#drawer-body');
  const r = info.radical;
  const pys = (info.readings || []).map((p) => `<span class="t${p.tone || 5}">${esc(p.t)}</span>`).join(' · ');
  const variants = [];
  if (info.traditional?.length) variants.push(`번체 <span lang="zh-Hant">${esc(info.traditional.join(' '))}</span>`);
  if (info.simplified?.length) variants.push(`간체 <span lang="zh-Hans">${esc(info.simplified.join(' '))}</span>`);

  const hunRows = (info.hunSources || [])
    .map(
      (h) =>
        `<div><span lang="zh-Hant">${esc(h.char)}</span> ${esc(h.hun.join(' / '))}${
          h.char !== info.c ? ' <span class="legend">(번체자 기준)</span>' : ''
        }</div>`,
    )
    .join('');

  let radHTML = '부수 정보 없음';
  if (r) {
    const bits = [];
    bits.push(`<b lang="zh-Hans">${esc(r.form)}</b>`);
    if (r.form !== r.char) bits.push(`(<span lang="zh-Hant">${esc(r.char)}</span>)`);
    bits.push(esc(r.name));
    let line = bits.join(' ');
    const extra = [];
    if (r.formName && r.formName !== r.name) extra.push(esc(r.formName));
    if (r.positionLabel) extra.push(esc(r.positionLabel));
    if (r.num) extra.push(`제${r.num}부수`);
    if (r.strokes) extra.push(`${r.strokes}획`);
    if (extra.length) line += ` <span class="legend">— ${extra.join(' · ')}</span>`;
    radHTML = line;
  }

  const strokeText = info.strokes
    ? `총 ${info.strokes}획${info.extraStrokes != null ? ` <span class="legend">(부수 외 ${info.extraStrokes}획)</span>` : ''}`
    : '—';

  const comps = info.decomposition?.components || [];
  const decomp = comps.length
    ? `${comps
        .map((x) => `<button type="button" class="comp" data-char="${esc(x)}" lang="zh-Hans" title="${esc(x)} 정보 보기">${esc(x)}</button>`)
        .join(' + ')}${
        IDS_KO[[...(info.decomposition.ids || '')][0]]
          ? ` <span class="legend">${IDS_KO[[...info.decomposition.ids][0]]}</span>`
          : ''
      }`
    : '—';

  let etym = '—';
  if (info.etymology) {
    const e = info.etymology;
    const bits = [`<b>${esc(ETYM_KO[e.type] || e.type || '')}</b>`];
    if (e.semantic) bits.push(`뜻 부분 <span lang="zh-Hans">${esc(e.semantic)}</span>`);
    if (e.phonetic) bits.push(`소리 부분 <span lang="zh-Hans">${esc(e.phonetic)}</span>`);
    etym = bits.join(' · ') + (e.hint ? `<div class="legend">${esc(e.hint)}</div>` : '');
  }

  body.innerHTML = `
    <div class="hero">
      <div class="hero-char" lang="zh-Hans">${esc(info.c)}</div>
      <div class="hero-info">
        <div class="hero-py">${pys || '—'}</div>
        <div class="hero-hun">${esc((info.hun || [])[0] || '훈음 정보 없음')}</div>
        <div class="hero-trad">${variants.join(' · ')}</div>
      </div>
      <button type="button" class="icon-btn" data-speak="${esc(info.c)}" aria-label="발음 듣기" style="margin-left:auto">🔊</button>
    </div>
    <dl class="kv">
      <dt>훈음</dt><dd>${hunRows || '—'}${
        info.hangul?.length ? `<div class="legend">한국 한자음: ${esc(info.hangul.join(', '))}</div>` : ''
      }</dd>
      <dt>부수</dt><dd>${radHTML}</dd>
      <dt>획수</dt><dd>${strokeText}</dd>
      <dt>구성</dt><dd>${decomp}</dd>
      <dt>자원</dt><dd>${etym}</dd>
      <dt>뜻(영어)</dt><dd>${esc(info.definition || '—')}</dd>
      <dt>뜻(한국어)</dt><dd id="char-ko" class="legend">불러오는 중…</dd>
    </dl>

    <h3 class="section-title">획순 <span class="legend"><span class="sw"></span>부수 획</span></h3>
    <div class="stroke-wrap">
      <div id="stroke-box" class="stroke-box">획순 불러오는 중…</div>
      <div class="stroke-btns">
        <button type="button" class="btn" data-stroke="animate">▶ 다시 보기</button>
        <button type="button" class="btn" data-stroke="loop">↻ 반복 재생</button>
        <button type="button" class="btn" data-stroke="quiz">✎ 따라 쓰기</button>
      </div>
    </div>

    <h3 class="section-title">이 글자가 들어간 단어</h3>
    <div class="word-list">${
      (info.words || [])
        .map(
          (w) => `<button type="button" class="word-chip" data-q="${esc(w.word)}">
            <span class="w" lang="zh-Hans">${esc(w.word)}</span>
            <span class="p">${pinyinHTML(w.syllables)}</span>
            <span class="d">${esc(w.def || '')}</span>
          </button>`,
        )
        .join('') || '<span class="legend">—</span>'
    }</div>`;

  showStrokes(info.c);
  svc
    .meanings([info.c])
    .then((d) => {
      const m = d.items[info.c];
      const el = $('#char-ko');
      if (!el) return;
      if (!m || !m.text) {
        el.textContent = '뜻 정보 없음';
        return;
      }
      const alts = meaningAltsHTML(m.alts);
      el.className = '';
      el.innerHTML =
        (m.pos ? `<span class="pos-tag">${esc(m.pos)}</span>` : '') +
        esc(m.full || m.text) +
        (m.kind === 'mt' ? ' <span class="mt-tag">자동 번역</span>' : '') +
        (alts ? `<div class="legend">${alts}</div>` : '') +
        `<div class="legend">출처: ${esc(m.provider || '')}</div>`;
    })
    .catch(() => {
      const el = $('#char-ko');
      if (el) el.textContent = '번역을 불러오지 못했어요';
    });
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function showStrokes(c) {
  const box = $('#stroke-box');
  if (!box) return;
  if (!window.HanziWriter) {
    box.textContent = '획순을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.';
    state.writer = null;
    return;
  }
  box.innerHTML = '';
  try {
    state.writer = HanziWriter.create(box, c, {
      width: 200,
      height: 200,
      padding: 14,
      showOutline: true,
      strokeColor: cssVar('--ink'),
      radicalColor: cssVar('--accent'),
      outlineColor: cssVar('--line'),
      drawingColor: cssVar('--t4'),
      highlightColor: cssVar('--t3'),
      strokeAnimationSpeed: 1.1,
      delayBetweenStrokes: 180,
      // 획순 데이터는 CDN 에서 받고, 서비스 워커가 보관해 두 번째부터 오프라인에서도 보임
      charDataLoader: (ch, onComplete, onError) => {
        fetch(`${HW_DATA}/${encodeURIComponent(ch)}.json`)
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          })
          .then(onComplete, onError);
      },
      onLoadCharDataError: () => {
        box.textContent = '이 글자의 획순을 불러오지 못했어요';
        state.writer = null;
      },
    });
    state.writer.animateCharacter();
  } catch {
    box.textContent = '획순을 표시할 수 없어요';
    state.writer = null;
  }
}

function strokeAction(kind) {
  const w = state.writer;
  if (!w) return;
  try {
    w.cancelQuiz?.();
  } catch {
    /* noop */
  }
  if (kind === 'animate') {
    w.showCharacter();
    w.animateCharacter();
  } else if (kind === 'loop') {
    w.showCharacter();
    w.loopCharacterAnimation();
  } else if (kind === 'quiz') {
    w.quiz({
      onComplete: (s) => toast(`다 썼어요! 틀리게 그은 횟수 ${s.totalMistakes}번`),
    });
    toast('칸 안에 획순대로 그어 보세요');
  }
}

/* ================= 상태 표시 ================= */
function loadEngineInfo() {
  const s = svc.status();
  const bits = [];
  if (s.counts) {
    bits.push(`사전 ${Number(s.counts.cedict || 0).toLocaleString()}단어`);
    bits.push(`한자 ${Number(s.counts.chars || 0).toLocaleString()}자`);
    if (s.counts.hun) bits.push(`훈음 ${Number(s.counts.hun).toLocaleString()}자`);
  }
  if (s.providers) {
    bits.push(`후보 순위: ${s.providers.candidates}`);
    bits.push(`한국어 뜻: ${s.providers.korean}`);
  }
  if (s.data) bits.push(`데이터 ${s.data.version} (${s.data.fromCache ? '이 기기에 저장됨' : '방금 받음'})`);
  $('#engine').textContent = bits.join(' · ');
}

/* ================= 사전 준비 ================= */
const DATA_LABEL = {
  radicals: '부수표', cedict: '단어 사전', mmah: '한자 구성', unihan: '부수·획수', hun: '훈음',
  kowikt: '한국어 뜻', hsk: 'HSK', freq: '빈도',
};

async function prepare() {
  const status = $('#status');
  const showLoading = (done, total, name, fromCache) => {
    status.innerHTML = `<span class="loading">${
      fromCache ? '사전을 여는 중' : '사전 데이터를 받는 중 (처음 한 번, 약 5.5MB)'
    } · ${done}/${total}${name ? ` <span class="legend">${esc(DATA_LABEL[name] || name)}</span>` : ''}</span>`;
  };
  showLoading(0, 8, '', true);
  try {
    await svc.init(showLoading);
    status.innerHTML = '';
    loadEngineInfo();
    return true;
  } catch (err) {
    status.innerHTML = `<span class="err">${esc(err.message)}</span> <button type="button" class="chip" data-retry>다시 시도</button>`;
    return false;
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('서비스 워커 등록 실패:', err));
}

/* ================= 아래쪽 검색대 ================= */
/**
 * 아이폰 사파리는 키보드가 열려도 화면 아래 고정 요소를 키보드 위로 올려 주지 않음 →
 * visualViewport 로 키보드 높이를 재서 검색대를 그만큼 올림 (안드로이드는 interactive-widget 으로 자동)
 */
function keepDockAboveKeyboard() {
  const vv = window.visualViewport;
  const dock = $('#dock');
  if (!vv || !dock) return;
  const fit = () => {
    const off = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    dock.style.transform = off > 1 ? `translateY(${-off}px)` : '';
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

/* ================= 이벤트 ================= */
function init() {
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    search($('#q').value);
    // 휴대폰은 검색 뒤 키보드를 닫아 결과가 보이게
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) $('#q').blur();
  });
  keepDockAboveKeyboard();

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-q]');
    if (!t) return;
    if (t.matches('[data-clear-history]')) return clearHistory();
    if (t.matches('[data-retry]')) return start();
    // 예시 칩은 내가 찾은 검색이 아니므로 기록에 남기지 않음
    if (t.dataset.q && t.closest('#examples')) return search(t.dataset.q, { record: false });
    if (t.dataset.q && !t.closest('.drawer')) return search(t.dataset.q);
    if (t.dataset.q && t.closest('.drawer')) {
      closeDrawer();
      return search(t.dataset.q);
    }
    if (t.matches('.char-chip')) {
      state.lastChip = t;
      return openChar(t.dataset.char, t.dataset.trad);
    }
    if (t.matches('.comp')) return openChar(t.dataset.char);
    if (t.dataset.openChar) {
      state.lastChip = t;
      return openChar(t.dataset.openChar);
    }
    if (t.dataset.pick != null && t.closest('.card.sentence')) {
      const sc = t.closest('.card.sentence');
      renderBench(sc, Number(t.dataset.pick));
      // 풀이가 화면 밖(아래 검색대 뒤)이면 보이는 만큼만 스크롤 — 문장은 되도록 화면에 남김
      const bench = sc.querySelector('[data-bench]');
      if (bench && !bench.hidden) bench.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    if (t.dataset.jump) {
      const target = document.querySelector(`.card:not(.sentence):not(.bench)[data-word="${CSS.escape(t.dataset.jump)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.remove('flash');
        void target.offsetWidth;
        target.classList.add('flash');
      }
      return;
    }
    if (t.dataset.speak) return speak(t.dataset.speak);
    if (t.dataset.stroke) return strokeAction(t.dataset.stroke);
    const card = t.closest('.card');
    if (card && t.dataset.act === 'speak') return speak(card.dataset.word);
    if (card && t.dataset.act === 'shadow') return window.Shadow && window.Shadow.open(card.dataset.word, card.dataset.py);
    if (card && t.dataset.act === 'vocab') return window.Vocab && window.Vocab.openPicker(card, t);
    if (card && t.dataset.act === 'en') {
      const box = card.querySelector('.en-box');
      const open = box.hidden;
      box.hidden = !open;
      t.setAttribute('aria-expanded', String(open));
      t.textContent = t.textContent.replace(open ? '▾' : '▴', open ? '▴' : '▾');
      return;
    }
    if (card && t.dataset.act === 'copy') {
      const meaning = card.dataset.ko || card.dataset.en || '';
      return copyText(`${card.dataset.word} (${card.dataset.py}): ${meaning}`);
    }
  });

  $('#more').addEventListener('click', () => search(state.query, { push: false, offset: state.offset }));
  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#scrim').addEventListener('click', closeDrawer);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer();
    if (e.key === '/' && document.activeElement !== $('#q')) {
      e.preventDefault();
      $('#q').focus();
      $('#q').select();
    }
  });

  window.addEventListener('popstate', () => {
    const q = new URLSearchParams(location.search).get('q');
    if (q) search(q, { push: false });
    else {
      $('#results').innerHTML = '';
      $('#status').innerHTML = '';
      $('#more').hidden = true;
      $('#q').value = '';
    }
  });

  window.addEventListener('online', loadEngineInfo);
  window.addEventListener('offline', loadEngineInfo);

  renderHistory();
  registerServiceWorker();
  start();
}

async function start() {
  const q0 = new URLSearchParams(location.search).get('q');
  if (!q0) $('#q').focus();
  if (!(await prepare())) return;
  if (q0) search(q0, { push: false });
}

init();
