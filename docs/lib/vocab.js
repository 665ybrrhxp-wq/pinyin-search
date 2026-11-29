/**
 * 단어장 — 이 기기(localStorage)에만 저장
 *  - 단어장은 사용자가 이름을 정해 만들고 지움 (1~20개)
 *  - 단어·문장·한자 카드의 ＋ 버튼으로 넣고 빼기 (메뉴에서 새 단어장을 바로 만들 수도 있음)
 *  - 항목마다 체크칸 (전체 선택·해제) — 듣기·MP4 는 체크한 항목만. 체크 상태도 저장
 *  - ▶ 듣기: 중국어 → (0.6초) → 한국어 뜻 → (2초) → 다음 항목
 *  - ⬇ MP4 저장: 같은 순서를 소리 파일 하나로, 이름은 병음_YYYYMMDD_HHMMSS.mp4 (lib/vocab-audio.js, 음성은 중계 서버 /tts 에서 받음)
 * app.js·lib/vocab-audio.js 다음에 불러옴.
 */
(function () {
'use strict';

const KEY = 'pinyin-search:vocab';
const RELAY = () => String(window.PINYIN_AI_RELAY || 'https://pinyin-ocr-relay.pinyin-ocr-relay.workers.dev').replace(/\/+$/, '');
const MAX_ITEMS = 300; // 단어장 하나에 넣을 수 있는 최대 개수
const MAX_LISTS = 20; // 단어장 최대 개수
const MAX_NAME = 20; // 단어장 이름 최대 글자 수
const svc = window.PinyinService;
const VA = window.VocabAudio;

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const note = (msg) => (typeof window.toast === 'function' ? window.toast(msg) : console.log(msg));

/* ---------------- 저장 ---------------- */
function blank() {
  return { v: 1, active: 0, withMeaning: true, lists: [{ name: '단어장1', items: [] }] };
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (d && Array.isArray(d.lists) && d.lists.length) {
      const lists = d.lists
        .filter((l) => l && typeof l.name === 'string' && Array.isArray(l.items))
        .slice(0, MAX_LISTS);
      if (lists.length) {
        const out = { ...blank(), ...d, lists };
        if (!(out.active >= 0 && out.active < lists.length)) out.active = 0;
        return out;
      }
    }
  } catch {
    /* 깨진 값이면 새로 */
  }
  return blank();
}
let data = load();
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    note('저장 공간이 부족해 단어장을 저장하지 못했어요');
  }
  refreshButtons();
  updateBadge();
}
const listOf = (i) => data.lists[i];
/** 체크된 항목 (on 이 false 인 것만 빠짐 — 예전 데이터·새 항목은 체크된 상태) */
const isOn = (x) => x.on !== false;
const checkedOf = (list) => list.items.filter(isOn);

/** MP4 파일 이름용 시각: YYYYMMDD_HHMMSS (이 기기 시각) */
function fileStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 이름 받기 (빈 값이면 null). 같은 이름이 있으면 뒤에 숫자를 붙임 */
function askName(title, current, exceptIndex = -1) {
  const raw = prompt(title, current);
  if (raw == null) return null;
  let name = [...raw.replace(/\s+/g, ' ').trim()].slice(0, MAX_NAME).join('');
  if (!name) return null;
  const taken = (n) => data.lists.some((l, i) => i !== exceptIndex && l.name === n);
  if (taken(name)) {
    let k = 2;
    while (taken(`${name} ${k}`)) k++;
    name = `${name} ${k}`;
  }
  return name;
}

/** 새 단어장 만들기 → 새 단어장 번호 (취소·가득 차면 -1) */
function createList() {
  if (data.lists.length >= MAX_LISTS) {
    note(`단어장은 ${MAX_LISTS}개까지 만들 수 있어요`);
    return -1;
  }
  let n = data.lists.length + 1;
  while (data.lists.some((l) => l.name === `단어장${n}`)) n++;
  const name = askName('새 단어장 이름', `단어장${n}`);
  if (!name) return -1;
  data.lists.push({ name, items: [] });
  data.active = data.lists.length - 1;
  save();
  note(`'${name}' 단어장을 만들었어요`);
  return data.active;
}

function deleteList(i) {
  const list = listOf(i);
  const msg = list.items.length
    ? `'${list.name}' 단어장과 저장한 항목 ${list.items.length}개를 모두 지울까요? 되돌릴 수 없어요.`
    : `'${list.name}' 단어장을 지울까요?`;
  if (!confirm(msg)) return false;
  data.lists.splice(i, 1);
  if (!data.lists.length) data.lists.push({ name: '단어장1', items: [] }); // 최소 하나는 남김
  data.active = Math.min(i, data.lists.length - 1);
  save();
  note(`'${list.name}' 단어장을 지웠어요`);
  return true;
}
const has = (i, t) => listOf(i).items.some((x) => x.t === t);

/* ---------------- 카드의 ＋ 버튼 ---------------- */
function itemFromCard(card) {
  return {
    t: card.dataset.word,
    py: card.dataset.py || '',
    ko: card.dataset.ko || '',
    kind: card.classList.contains('sentence') ? 'sentence' : card.classList.contains('char-card') ? 'char' : 'word',
    at: Date.now(),
  };
}

function toggle(i, card) {
  const t = card.dataset.word;
  const list = listOf(i);
  if (has(i, t)) {
    list.items = list.items.filter((x) => x.t !== t);
    note(`'${list.name}'에서 뺐어요: ${t}`);
  } else {
    if (list.items.length >= MAX_ITEMS) return note(`'${list.name}' 단어장이 가득 찼어요 (${MAX_ITEMS}개)`);
    const item = itemFromCard(card);
    list.items.push(item);
    note(`'${list.name}'에 넣었어요: ${t}`);
    // 뜻이 아직 안 왔으면 조금 뒤에 다시 채움
    if (!item.ko) setTimeout(() => { if (card.dataset.ko) { item.ko = card.dataset.ko; save(); } }, 4000);
  }
  save();
}

function refreshButtons() {
  document.querySelectorAll('.card [data-act="vocab"]').forEach((btn) => {
    const t = btn.closest('.card')?.dataset.word;
    const where = data.lists.filter((l) => l.items.some((x) => x.t === t)).map((l) => l.name);
    btn.classList.toggle('on', where.length > 0);
    btn.textContent = where.length ? '✓' : '＋';
    btn.title = where.length ? `${where.join(', ')}에 있어요 — 눌러서 넣거나 빼기` : '단어장에 넣기';
  });
}

function closePop() {
  const pop = $('#vocab-pop');
  if (pop) pop.remove();
}

function openPicker(card, btn) {
  closePop();
  const pop = document.createElement('div');
  pop.id = 'vocab-pop';
  pop.className = 'vocab-pop';
  pop.setAttribute('role', 'menu');
  const t = card.dataset.word;
  pop.innerHTML =
    `<p class="vp-title" lang="zh-Hans">${esc(t)}</p>` +
    data.lists
      .map(
        (l, i) =>
          `<button type="button" role="menuitemcheckbox" aria-checked="${has(i, t)}" data-vp="${i}"><span class="vp-check">${has(i, t) ? '✓' : ''}</span>${esc(l.name)} <span class="vp-n">${l.items.length}</span></button>`,
      )
      .join('') +
    (data.lists.length < MAX_LISTS ? `<button type="button" class="vp-new" data-vp-new>＋ 새 단어장에 넣기</button>` : '') +
    `<button type="button" class="vp-open" data-vp-open>📒 단어장 열기</button>`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
  const top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.vpOpen != null) {
      closePop();
      return openPanel();
    }
    if (b.dataset.vpNew != null) {
      closePop();
      const i = createList();
      if (i >= 0) toggle(i, card);
      return;
    }
    toggle(Number(b.dataset.vp), card);
    closePop();
  });
  pop.querySelector('button').focus();
}

/* ---------------- 단어장 화면 ---------------- */
const ui = { file: null, url: null, playing: null, exporting: null, msg: '' };

function updateBadge() {
  const n = data.lists.reduce((s, l) => s + l.items.length, 0);
  const b = $('#vocab-count');
  if (b) {
    b.textContent = n ? String(n) : '';
    b.hidden = !n;
  }
}

function openPanel() {
  $('#vocab').hidden = false;
  $('#vocab-scrim').hidden = false;
  document.body.style.overflow = 'hidden';
  renderPanel();
  $('#vocab-close').focus();
}

function closePanel() {
  stopAll();
  cancelExport();
  $('#vocab').hidden = true;
  $('#vocab-scrim').hidden = true;
  document.body.style.overflow = '';
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function renderPanel() {
  const a = data.active;
  const list = listOf(a);
  const busy = !!(ui.playing || ui.exporting);
  const nOn = checkedOf(list).length;
  $('#vocab-body').innerHTML = `
    <div class="vk-tabs" role="tablist">${data.lists
      .map(
        (l, i) =>
          `<button type="button" role="tab" aria-selected="${i === a}" class="vk-tab${i === a ? ' on' : ''}" data-vk-tab="${i}" ${busy ? 'disabled' : ''}>${esc(l.name)} <span class="vp-n">${l.items.length}</span></button>`,
      )
      .join('')}${
      data.lists.length < MAX_LISTS
        ? `<button type="button" class="vk-tab vk-new" data-vk="new" ${busy ? 'disabled' : ''} aria-label="새 단어장 만들기">＋ 새 단어장</button>`
        : ''
    }</div>
    <div class="vk-tools">
      <button type="button" class="vk-btn primary" data-vk="play" ${nOn || ui.playing ? '' : 'disabled'}>${ui.playing ? '■ 멈추기' : `▶ 선택한 ${nOn}개 듣기`}</button>
      <button type="button" class="vk-btn" data-vk="export" ${(nOn || ui.exporting) && !ui.playing ? '' : 'disabled'}>${ui.exporting ? '✕ 취소' : `⬇ ${nOn}개 MP4 만들기`}</button>
      <label class="vk-opt"><input type="checkbox" data-vk="meaning" ${data.withMeaning ? 'checked' : ''} ${busy ? 'disabled' : ''}> 한국어 뜻도 듣기</label>
    </div>
    ${
      list.items.length
        ? `<div class="vk-sel">
      <span class="vk-sel-n">선택 <b>${nOn}</b> / ${list.items.length}</span>
      <button type="button" class="vk-link" data-vk="all" ${busy || nOn === list.items.length ? 'disabled' : ''}>전체 선택</button>
      <button type="button" class="vk-link" data-vk="none" ${busy || !nOn ? 'disabled' : ''}>전체 해제</button>
    </div>`
        : ''
    }
    <div id="vk-now" class="vk-now" aria-live="polite"></div>
    <div id="vk-status" class="vk-status" aria-live="polite"></div>
    ${
      list.items.length
        ? `<ol class="vk-list">${list.items
            .map(
              (x, i) => `<li data-vk-i="${i}" class="${isOn(x) ? '' : 'off'}">
          <input type="checkbox" class="vk-check" data-vk-check="${i}" ${isOn(x) ? 'checked' : ''} ${busy ? 'disabled' : ''} aria-label="${esc(x.t)} 선택">
          <button type="button" class="vk-word" data-vk-q="${esc(x.t)}" title="검색하기"><span lang="zh-Hans">${esc(x.t)}</span></button>
          <span class="vk-py">${esc(x.py)}</span>
          <span class="vk-ko">${esc(x.ko || '')}</span>
          <span class="vk-acts">
            <button type="button" class="icon-btn sm" data-vk-speak="${i}" aria-label="듣기">🔊</button>
            <button type="button" class="icon-btn sm" data-vk-up="${i}" aria-label="위로" ${i ? '' : 'disabled'}>↑</button>
            <button type="button" class="icon-btn sm" data-vk-del="${i}" aria-label="빼기">✕</button>
          </span>
        </li>`,
            )
            .join('')}</ol>`
        : `<p class="vk-empty">아직 비어 있어요. 검색 결과 카드의 <b>＋</b> 버튼을 눌러 단어나 문장을 넣어 보세요.</p>`
    }
    <div class="vk-foot">
      <button type="button" class="vk-link" data-vk="rename" ${busy ? 'disabled' : ''}>✎ 이름 바꾸기</button>
      ${list.items.length ? `<button type="button" class="vk-link" data-vk="clear" ${busy ? 'disabled' : ''}>비우기</button>` : ''}
      <button type="button" class="vk-link danger" data-vk="delete" ${busy ? 'disabled' : ''}>🗑 이 단어장 지우기</button>
      <span class="vk-count">단어장 ${data.lists.length} / ${MAX_LISTS}</span>
      <p class="legend">단어장은 이 기기의 브라우저에만 저장돼요. MP4는 인터넷에서 음성을 받아 이 기기에서 만들어요.</p>
    </div>`;
  if (ui.file) showFile();
  else if (ui.msg) setStatus(ui.msg);
  if (ui.now) setNow(ui.now);
}

function setStatus(html) {
  ui.msg = html;
  const el = $('#vk-status');
  if (el) el.innerHTML = html;
}

/** 듣기 진행 표시 (MP4 결과 칸과 따로) */
function setNow(text) {
  ui.now = text;
  const el = $('#vk-now');
  if (el) el.textContent = text;
}

function highlight(i) {
  document.querySelectorAll('.vk-list li.now').forEach((li) => li.classList.remove('now'));
  const li = document.querySelector(`.vk-list li[data-vk-i="${i}"]`);
  if (li) {
    li.classList.add('now');
    li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

/* ---------------- 모두 듣기 ---------------- */
const seqAudio = new Audio();
seqAudio.preload = 'auto';

function sleep(ms, ctl) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    ctl.wake = () => {
      clearTimeout(t);
      resolve();
    };
  });
}

function speakDevice(text, tl, ctl) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = tl;
    u.rate = tl === 'ko' ? 1 : 0.85;
    u.onend = u.onerror = () => resolve();
    ctl.wake = () => {
      speechSynthesis.cancel();
      resolve();
    };
    speechSynthesis.speak(u);
  });
}

/** 음성 파일(Google)로 재생, 실패하면 기기 음성 */
function playClip(text, tl, ctl) {
  return new Promise((resolve) => {
    if (navigator.onLine === false) return speakDevice(text, tl, ctl).then(resolve);
    let done = false;
    const finish = (fallback) => {
      if (done) return;
      done = true;
      seqAudio.onended = seqAudio.onerror = null;
      if (fallback && !ctl.stopped) speakDevice(text, tl, ctl).then(resolve);
      else resolve();
    };
    seqAudio.onended = () => finish(false);
    seqAudio.onerror = () => finish(true);
    ctl.wake = () => {
      seqAudio.pause();
      finish(false);
    };
    seqAudio.src = svc.ttsUrl(text, tl);
    const p = seqAudio.play();
    if (p && p.catch) p.catch(() => finish(true));
  });
}

async function playAll() {
  if (ui.playing) return stopAll();
  const all = listOf(data.active).items;
  const idx = all.map((x, i) => (isOn(x) ? i : -1)).filter((i) => i >= 0); // 체크된 항목의 원래 위치
  const items = idx.map((i) => all[i]);
  if (!items.length) return;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // 아이폰 무음 모드에서도 소리
  } catch {
    /* noop */
  }
  const ctl = { stopped: false, wake: null };
  ui.playing = ctl;
  ui.now = '';
  renderPanel();
  const steps = VA.plan(items, { withMeaning: data.withMeaning });
  for (let i = 0; i < steps.length && !ctl.stopped; i++) {
    const s = steps[i];
    highlight(idx[s.item]);
    setNow(`듣는 중 ${s.item + 1} / ${items.length}`);
    if (s.tl === 'ko' && !s.text) continue;
    await playClip(s.text, s.tl, ctl);
    // 음성 파일 앞뒤에 원래 0.3초쯤 무음이 있어서 그만큼 빼고 기다림 (들리는 간격이 2초가 되게)
    if (!ctl.stopped && s.gapAfter) await sleep(Math.max(0, s.gapAfter - 0.3) * 1000, ctl);
  }
  if (ui.playing === ctl) {
    ui.playing = null;
    ui.now = ctl.stopped ? '' : '다 들었어요.';
    renderPanel();
  }
}

function stopAll() {
  const ctl = ui.playing;
  if (!ctl) return;
  ctl.stopped = true;
  ui.playing = null;
  ui.now = '';
  seqAudio.pause();
  try {
    speechSynthesis.cancel();
  } catch {
    /* noop */
  }
  if (ctl.wake) ctl.wake();
  renderPanel();
}

/** 뜻이 비어 있는 항목은 사전·번역에서 채움 */
async function fillMissingMeanings(items) {
  const need = [...new Set(items.filter((x) => !x.ko).map((x) => x.t))];
  if (!need.length) return;
  try {
    const res = await svc.meanings(need.slice(0, 50));
    for (const x of items) if (!x.ko && res.items[x.t] && res.items[x.t].text) x.ko = res.items[x.t].text;
    save();
  } catch {
    /* 뜻 없이 진행 */
  }
}

/* ---------------- MP4 만들기 ---------------- */
function cancelExport() {
  if (ui.exporting) ui.exporting.abort();
}

function clearFile() {
  if (ui.url) URL.revokeObjectURL(ui.url);
  ui.file = null;
  ui.url = null;
}

async function exportFile() {
  if (ui.exporting) return cancelExport();
  const list = listOf(data.active);
  const chosen = checkedOf(list);
  if (!chosen.length) return;
  if (navigator.onLine === false) return setStatus('MP4를 만들려면 인터넷 연결이 필요해요.');
  // 녹음 대안(iOS 옛 버전)이 막히지 않게 버튼을 누른 순간 오디오를 준비
  let ctx = null;
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    ctx = C ? new C() : null;
  } catch {
    ctx = null;
  }
  clearFile();
  const abort = new AbortController();
  ui.exporting = abort;
  ui.msg = '';
  renderPanel();
  const t0 = Date.now();
  try {
    if (data.withMeaning) {
      setStatus('뜻 확인 중…');
      await fillMissingMeanings(chosen);
    }
    const items = chosen.map((x) => ({ t: x.t, ko: x.ko }));
    const { pcm, sampleRate, seconds } = await VA.render(items, {
      relay: RELAY(),
      withMeaning: data.withMeaning,
      signal: abort.signal,
      onProgress: (p) => setStatus(`음성 받는 중 ${p.done} / ${p.total}`),
    });
    const out = await VA.encode(pcm, sampleRate, {
      ctx,
      signal: abort.signal,
      onProgress: (p) =>
        setStatus(
          p.phase === 'record'
            ? `녹음 중 ${fmtTime(p.done)} / ${fmtTime(p.total)} (이 기기에서는 재생 시간만큼 걸려요)`
            : `MP4 만드는 중 ${Math.round((p.done / p.total) * 100)}%`,
        ),
    });
    ui.file = new File([out.blob], `병음_${fileStamp()}.${out.ext}`, { type: out.blob.type });
    ui.url = URL.createObjectURL(ui.file);
    ui.seconds = seconds;
    ui.method = out.method;
    console.log(JSON.stringify({ event: 'vocab-export', items: items.length, seconds: Math.round(seconds), method: out.method, ms: Date.now() - t0 }));
  } catch (err) {
    clearFile();
    setStatus(err && err.name === 'AbortError' ? '취소했어요.' : `MP4를 만들지 못했어요. 잠시 뒤 다시 해 보세요. (${esc((err && err.message) || err)})`);
  } finally {
    ui.exporting = null;
    if (ctx && ctx.close) ctx.close().catch(() => {});
    if (!$('#vocab').hidden) renderPanel();
  }
}

function showFile() {
  if (!ui.file) return;
  const kb = Math.round(ui.file.size / 1024);
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [ui.file] }));
  setStatus(`
    <div class="vk-done">
      <p><b>${esc(ui.file.name)}</b> · ${fmtTime(ui.seconds || 0)} · ${kb >= 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB'}${
        ui.method === 'wav' ? '<br><span class="legend">이 브라우저에서는 MP4를 만들 수 없어 WAV 음성 파일로 만들었어요.</span>' : ''
      }</p>
      <audio controls src="${ui.url}" preload="metadata"></audio>
      <div class="vk-tools">
        <a class="vk-btn primary" href="${ui.url}" download="${esc(ui.file.name)}">⬇ 내려받기</a>
        ${canShare ? '<button type="button" class="vk-btn" data-vk="share">공유·파일로 저장</button>' : ''}
      </div>
    </div>`);
}

async function shareFile() {
  if (!ui.file) return;
  try {
    await navigator.share({ files: [ui.file], title: ui.file.name });
  } catch (err) {
    if (err && err.name !== 'AbortError') note("공유하지 못했어요. '내려받기'를 눌러 주세요.");
  }
}

/* ---------------- 이벤트 ---------------- */
function onPanelClick(e) {
  const b = e.target.closest('button, input');
  if (!b) return;
  const list = listOf(data.active);
  if (b.dataset.vkTab != null) {
    stopAll();
    cancelExport();
    clearFile();
    data.active = Number(b.dataset.vkTab);
    ui.msg = '';
    ui.now = '';
    save();
    return renderPanel();
  }
  if (b.dataset.vkQ) {
    closePanel();
    return window.search && window.search(b.dataset.vkQ);
  }
  if (b.dataset.vkSpeak != null) {
    const x = list.items[Number(b.dataset.vkSpeak)];
    return x && window.speak && window.speak(x.t);
  }
  if (b.dataset.vkUp != null) {
    const i = Number(b.dataset.vkUp);
    if (i > 0) [list.items[i - 1], list.items[i]] = [list.items[i], list.items[i - 1]];
    save();
    return renderPanel();
  }
  if (b.dataset.vkDel != null) {
    list.items.splice(Number(b.dataset.vkDel), 1);
    save();
    return renderPanel();
  }
  const act = b.dataset.vk;
  if (act === 'play') return playAll();
  if (act === 'export') return exportFile();
  if (act === 'share') return shareFile();
  if (act === 'all' || act === 'none') {
    list.items.forEach((x) => (x.on = act === 'all'));
    save();
    return renderPanel();
  }
  if (act === 'new') {
    if (createList() >= 0) {
      ui.msg = '';
      ui.now = '';
      clearFile();
      renderPanel();
    }
    return;
  }
  if (act === 'rename') {
    const name = askName('단어장 이름', list.name, data.active);
    if (name) {
      list.name = name;
      clearFile();
      save();
      renderPanel();
    }
    return;
  }
  if (act === 'delete') {
    if (deleteList(data.active)) {
      ui.msg = '';
      ui.now = '';
      clearFile();
      renderPanel();
    }
    return;
  }
  if (act === 'clear') {
    if (confirm(`'${list.name}' 단어장의 항목 ${list.items.length}개를 모두 비울까요? 되돌릴 수 없어요.`)) {
      list.items = [];
      clearFile();
      save();
      renderPanel();
    }
  }
}

function init() {
  if (!VA || !svc) return;
  $('#vocab-open').addEventListener('click', openPanel);
  $('#vocab-close').addEventListener('click', closePanel);
  $('#vocab-scrim').addEventListener('click', closePanel);
  $('#vocab').addEventListener('click', onPanelClick);
  $('#vocab').addEventListener('change', (e) => {
    if (e.target.dataset.vkCheck != null) {
      const x = listOf(data.active).items[Number(e.target.dataset.vkCheck)];
      if (x) x.on = e.target.checked;
      save();
      return renderPanel();
    }
    if (e.target.dataset.vk === 'meaning') {
      data.withMeaning = e.target.checked;
      clearFile();
      save();
      renderPanel();
    }
  });
  document.addEventListener('click', (e) => {
    if ($('#vocab-pop') && !e.target.closest('#vocab-pop, [data-act="vocab"]')) closePop();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('#vocab-pop')) return closePop();
    if (!$('#vocab').hidden) closePanel();
  });
  // 검색 결과가 그려질 때마다 ＋/✓ 표시 갱신
  new MutationObserver(refreshButtons).observe($('#results'), { childList: true });
  // 다른 탭에서 바꾸면 반영
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      data = load();
      refreshButtons();
      updateBadge();
      if (!$('#vocab').hidden) renderPanel();
    }
  });
  updateBadge();
  refreshButtons();
}

window.Vocab = { openPicker, openPanel, refreshButtons };
init();
})();
