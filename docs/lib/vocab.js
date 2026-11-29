/**
 * 단어장 — 이 기기(localStorage)에만 저장
 *  - 단어장은 사용자가 이름을 정해 만들고 지움 (1~20개)
 *  - 단어·문장·한자 카드의 ＋ 버튼으로 넣고 빼기 (메뉴에서 새 단어장을 바로 만들 수도 있음)
 *  - 항목마다 체크칸 (전체 선택·해제) — 듣기·MP4 는 체크한 항목만. 체크 상태도 저장
 *  - ▶ 듣기(라디오): 중국어(2번 읽기 선택) → (0.6초) → 한국어 뜻 → (간격 1~5초) → 다음 항목. 속도(중국어만)·반복 설정,
 *    이전·다음·멈춤, 잠금 화면·이어폰 버튼 조작
 *  - 🃏 카드로 외우기: 앞면(한자·뜻·소리) → 답 보기 → 알아요/몰라요, 간격 반복(1·3·7·14·30일). 항목마다 메모·예문
 *  - ⬇ MP4 저장: 같은 순서·설정을 소리 파일 하나로, 이름은 병음_YYYYMMDD_HHMMSS.mp4 (lib/vocab-audio.js, 음성은 중계 서버 /tts 에서 받음)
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
const VS = window.VocabStore;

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
    // 뜻이 아직 안 왔으면 조금 뒤에 다시 채움 — 같은 단어의 카드에서만 가져옴 (문장 작업대는 그사이 다른 단어로 바뀔 수 있음)
    if (!item.ko)
      setTimeout(() => {
        const src = [...document.querySelectorAll('.card[data-word]')].find((c) => c.dataset.word === item.t && c.dataset.ko);
        if (src && !item.ko) {
          item.ko = src.dataset.ko;
          save();
        }
      }, 4000);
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
const ui = { file: null, url: null, playing: null, exporting: null, msg: '', pendingImport: null, cards: null };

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
  ui.cards = null;
  $('#vocab').hidden = true;
  $('#vocab-scrim').hidden = true;
  document.body.style.overflow = '';
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function renderPanel() {
  if (ui.cards) return renderCards();
  const a = data.active;
  const list = listOf(a);
  const busy = !!(ui.playing || ui.exporting);
  const nOn = checkedOf(list).length;
  const nDue = checkedOf(list).filter((x) => VS.isDue(x)).length; // 오늘 볼 카드 (새 카드 포함)
  const o = audioOpts();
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
    <section class="vk-player${ui.playing ? ' on' : ''}" aria-label="듣기">
      ${ui.playing ? '<div id="vk-stage" class="vk-stage"></div>' : ''}
      <div class="vk-ctrls">
        ${ui.playing ? `<button type="button" class="vk-round" data-vk="prev" aria-label="이전 (읽는 중이면 이 단어를 처음부터)">${ICON.prev}</button>` : ''}
        <button type="button" class="vk-round big" data-vk="play" ${nOn || ui.playing ? '' : 'disabled'} aria-label="${ui.playing ? '잠깐 멈추기' : `선택한 ${nOn}개 듣기`}">${ui.playing ? ICON.pause : ICON.play}</button>
        ${
          ui.playing
            ? `<button type="button" class="vk-round" data-vk="next" aria-label="다음">${ICON.next}</button>
        <button type="button" class="vk-round" data-vk="stop" aria-label="그만 듣기">${ICON.stop}</button>`
            : `<span class="vk-play-label">선택한 <b>${nOn}</b>개<br>차례로 듣기</span>`
        }
      </div>
      <div class="vk-chips" role="group" aria-label="듣기 설정">
        <button type="button" class="vk-chip" data-vk-opt="rate" ${ui.exporting ? 'disabled' : ''} aria-label="중국어 속도 ${o.rate}배. 누르면 바뀌어요">속도 ${rateLabel(o.rate)}</button>
        <button type="button" class="vk-chip" data-vk-opt="gap" ${ui.exporting ? 'disabled' : ''} aria-label="항목 사이 간격 ${o.gap}초. 누르면 바뀌어요">간격 ${o.gap}초</button>
        <button type="button" class="vk-chip" data-vk-opt="twice" ${ui.exporting ? 'disabled' : ''} aria-pressed="${o.twice}">중국어 2번</button>
        <button type="button" class="vk-chip" data-vk-opt="meaning" ${ui.exporting ? 'disabled' : ''} aria-pressed="${!!data.withMeaning}">한국어 뜻</button>
        <button type="button" class="vk-chip" data-vk-opt="loop" aria-pressed="${o.loop}">처음부터 반복</button>
      </div>
      <p class="vk-hint">속도는 중국어 음성에만 적용돼요. 설정은 MP4에도 그대로 들어가요(반복 빼고).</p>
    </section>
    <div class="vk-tools">
      <button type="button" class="vk-btn" data-vk="export" ${(nOn || ui.exporting) && !ui.playing && !(ui.exporting && ui.exportingVideo) ? '' : 'disabled'}>${ui.exporting && !ui.exportingVideo ? '✕ 취소' : `⬇ 소리 MP4 (${nOn}개)`}</button>
      <button type="button" class="vk-btn" data-vk="export-video" ${(nOn || ui.exporting) && !ui.playing && !(ui.exporting && !ui.exportingVideo) && window.VocabVideo ? '' : 'disabled'}>${ui.exporting && ui.exportingVideo ? '✕ 취소' : '🎬 영상 MP4'}</button>
      <button type="button" class="vk-btn" data-vk="cards" ${nOn && !busy ? '' : 'disabled'} aria-label="카드로 외우기${nDue ? `, 오늘 볼 카드 ${nDue}장` : ''}">🃏 카드로 외우기${nDue ? ` <span class="vk-due-n" aria-hidden="true">${nDue}</span>` : ''}</button>
    </div>
    ${
      list.items.length
        ? `<div class="vk-sel">
      <span class="vk-sel-n">선택 <b>${nOn}</b> / ${list.items.length}</span>
      <button type="button" class="vk-link" data-vk="all" ${ui.exporting || nOn === list.items.length ? 'disabled' : ''}>전체 선택</button>
      <button type="button" class="vk-link" data-vk="none" ${ui.exporting || !nOn ? 'disabled' : ''}>전체 해제</button>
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
          <input type="checkbox" class="vk-check" data-vk-check="${i}" ${isOn(x) ? 'checked' : ''} ${ui.exporting ? 'disabled' : ''} aria-label="${esc(x.t)} 선택">
          <button type="button" class="vk-word" data-vk-q="${esc(x.t)}" title="검색하기"><span lang="zh-Hans">${esc(x.t)}</span></button>
          <span class="vk-py">${esc(x.py)}${x.box ? ` <span class="vk-due" title="카드 복습">· ${esc(VS.dueLabel(x))}</span>` : ''}</span>
          <span class="vk-ko">${esc(x.ko || '')}</span>
          ${x.memo ? `<span class="vk-memo">✎ ${esc(x.memo)}</span>` : ''}
          <span class="vk-acts">
            <button type="button" class="icon-btn sm" data-vk-speak="${i}" aria-label="듣기">🔊</button>
            <button type="button" class="icon-btn sm" data-vk-memo="${i}" aria-label="메모·예문" title="메모·예문" ${busy ? 'disabled' : ''}>✎</button>
            <button type="button" class="icon-btn sm" data-vk-up="${i}" aria-label="위로" ${i && !busy ? '' : 'disabled'}>↑</button>
            <button type="button" class="icon-btn sm" data-vk-del="${i}" aria-label="빼기" ${busy ? 'disabled' : ''}>✕</button>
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
      <div class="vk-backup">
        <button type="button" class="vk-btn" data-vk="backup" ${busy ? 'disabled' : ''}>⬆ 백업 파일로 저장</button>
        <button type="button" class="vk-btn" data-vk="restore" ${busy ? 'disabled' : ''}>⬇ 백업 불러오기</button>
      </div>
      <p class="legend">영상 MP4는 소리에 맞춰 한자·병음이 크게 나오고 뜻은 읽어 줄 때 나타나는 세로 영상이에요(720×1280). 단어장은 이 기기의 브라우저에만 저장돼요. 휴대폰을 바꾸거나 브라우저 데이터를 지우기 전에 백업 파일로 저장해 두세요. 백업 파일은 친구에게 보내 함께 쓸 수도 있어요. MP4는 인터넷에서 음성을 받아 이 기기에서 만들어요.</p>
    </div>`;
  if (ui.file) showFile();
  else if (ui.msg) setStatus(ui.msg);
  if (ui.now) setNow(ui.now);
  if (ui.playing) showNow(ui.playing);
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

function highlight(i, scroll = true) {
  document.querySelectorAll('.vk-list li.now').forEach((li) => li.classList.remove('now'));
  const li = document.querySelector(`.vk-list li[data-vk-i="${i}"]`);
  if (li) {
    li.classList.add('now');
    if (scroll) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

/* ---------------- 듣기 (라디오) ---------------- */
// 항목을 하나씩 음성 파일로 차례로 재생. 쉼도 무음 소리 파일로 재생해서 화면이 꺼져도 끊기지 않게 하고,
// 잠금 화면·이어폰 버튼(이전·재생·다음)으로도 조작할 수 있게 함 (Media Session).
// 설정(속도·간격·2번 읽기)은 재생 중에 바꿔도 다음 소리부터 바로 적용되고, MP4 에도 똑같이 들어감 (반복은 듣기에만).
const RATES = [0.6, 0.8, 1, 1.2];
const GAPS = [1, 2, 3, 5];
const seqAudio = new Audio();
seqAudio.preload = 'auto';
const silences = new Map(); // 쉼 길이(0.1초 단위) → 무음 WAV 주소

function audioOpts() {
  const a = data.audio || {};
  return { rate: RATES.includes(a.rate) ? a.rate : 1, gap: GAPS.includes(a.gap) ? a.gap : 2, twice: !!a.twice, loop: !!a.loop };
}

function changeAudioOpt(key) {
  const a = audioOpts();
  if (key === 'rate') a.rate = RATES[(RATES.indexOf(a.rate) + 1) % RATES.length];
  else if (key === 'gap') a.gap = GAPS[(GAPS.indexOf(a.gap) + 1) % GAPS.length];
  else if (key === 'twice' || key === 'loop') a[key] = !a[key];
  if (key === 'meaning') data.withMeaning = !data.withMeaning;
  else data.audio = a;
  save();
  renderPanel();
}

const rateLabel = (r) => `${r}×`;

function silenceUrl(sec) {
  const k = Math.round(sec * 10);
  if (!silences.has(k)) silences.set(k, URL.createObjectURL(VA.silenceWav(k / 10)));
  return silences.get(k);
}

function sleep(ms, ctl) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    ctl.wake = () => {
      clearTimeout(t);
      resolve();
    };
    ctl.hold = null;
  });
}

function speakDevice(text, tl, ctl, rate = 1) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = tl;
    u.rate = (tl === 'ko' ? 1 : 0.85) * rate;
    u.onend = u.onerror = () => resolve();
    ctl.wake = () => {
      speechSynthesis.cancel();
      resolve();
    };
    ctl.hold = (on) => (on ? speechSynthesis.pause() : speechSynthesis.resume());
    if (speechSynthesis.paused) speechSynthesis.resume(); // 멈춘 채 넘기면 Safari 는 다음 말도 멈춰 있음
    speechSynthesis.speak(u);
  });
}

/** 소리 파일 하나 재생 → 끝까지 들었거나 넘기면 true, 재생 실패면 false */
function playSrc(src, ctl, rate = 1) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      seqAudio.onended = seqAudio.onerror = null;
      resolve(ok);
    };
    seqAudio.onended = () => finish(true);
    seqAudio.onerror = () => finish(false);
    ctl.wake = () => {
      seqAudio.pause();
      finish(true);
    };
    const start = () => {
      const p = seqAudio.play();
      // AbortError = 멈추기·넘기기로 끊긴 것 (넘기기는 wake 가 이미 끝냄, 멈추기는 이어 듣기를 기다림)
      if (p && p.catch) p.catch((err) => (err && err.name === 'AbortError' ? null : finish(false)));
    };
    ctl.hold = (on) => (on ? seqAudio.pause() : start());
    seqAudio.src = src;
    // 음 높이는 그대로 두고 빠르기만 (브라우저 기본값도 같지만 확실히)
    seqAudio.defaultPlaybackRate = rate;
    seqAudio.playbackRate = rate;
    if ('preservesPitch' in seqAudio) seqAudio.preservesPitch = true;
    else if ('webkitPreservesPitch' in seqAudio) seqAudio.webkitPreservesPitch = true;
    if (!ctl.paused) start();
  });
}

/** 음성(Google) 재생, 실패하면 기기 음성 */
async function playClip(text, tl, ctl, rate = 1) {
  if (navigator.onLine !== false) {
    const ok = await playSrc(svc.ttsUrl(text, tl), ctl, rate);
    if (ok || ctl.stopped || ctl.jump != null) return;
  }
  if (!ctl.stopped && ctl.jump == null) await speakDevice(text, tl, ctl, rate);
}

/** 쉼: 무음 소리 파일로 (안 되면 타이머) */
async function rest(sec, ctl) {
  if (sec < 0.05 || ctl.stopped || ctl.jump != null) return;
  const ok = await playSrc(silenceUrl(sec), ctl, 1);
  if (!ok && !ctl.stopped && ctl.jump == null) await sleep(sec * 1000, ctl);
}

/** 체크한 항목 중 i 다음 것 (끝이면 wrap 일 때 처음부터, 아니면 -1) */
function nextOn(i, wrap) {
  const items = listOf(data.active).items;
  for (let k = i + 1; k < items.length; k++) if (isOn(items[k])) return k;
  if (wrap) for (let k = 0; k <= Math.min(i, items.length - 1); k++) if (isOn(items[k])) return k;
  return -1;
}
function prevOn(i) {
  const items = listOf(data.active).items;
  for (let k = Math.min(i, items.length) - 1; k >= 0; k--) if (isOn(items[k])) return k;
  return isOn(items[i] || {}) ? i : nextOn(-1, false); // 맨 앞이면 그 항목을 처음부터
}

const ICON = {
  play: '<svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>',
  pause:
    '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>',
  prev: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L9 12l9 6z"/><path d="M6 6v12"/></svg>',
  next: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l9 6-9 6z"/><path d="M18 6v12"/></svg>',
  stop: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
};

const toneOf = (syl) => {
  for (const [t, re] of [[1, /[āēīōūǖ]/], [2, /[áéíóúǘ]/], [3, /[ǎěǐǒǔǚ]/], [4, /[àèìòùǜ]/]]) if (re.test(syl)) return t;
  return 5;
};
const toneHTML = (py) =>
  String(py || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => `<span class="t${toneOf(s.normalize('NFC'))}">${esc(s)}</span>`)
    .join(' ');

/** 듣는 중인 항목을 크게 보여 줌 (패널 전체를 다시 그리지 않고 이 부분만) */
function showNow(ctl) {
  const items = listOf(data.active).items;
  const item = items[ctl.cur];
  if (!item) return;
  const onIdx = items.map((x, k) => (isOn(x) ? k : -1)).filter((k) => k >= 0);
  const pos = onIdx.indexOf(ctl.cur) + 1;
  const o = audioOpts();
  const ko = item.kind === 'sentence' ? item.ko : VA.shortMeaning(item.ko);
  const stage = $('#vk-stage');
  if (stage) {
    stage.innerHTML = `
      <span class="vk-pos">${pos ? `${pos} / ${onIdx.length}` : '선택에서 뺀 항목'}${ctl.paused ? ' · 멈춤' : ''}</span>
      <span class="vk-big${[...item.t].length > 4 ? ' long' : ''}" lang="zh-Hans">${esc(item.t)}</span>
      <span class="vk-bigpy">${toneHTML(item.py)}</span>
      ${data.withMeaning && ko ? `<span class="vk-bigko">${esc(ko)}</span>` : ''}
      <ol class="vk-steps" aria-label="읽는 순서">
        <li class="${ctl.part === 'zh' ? 'on' : ''}"${ctl.part === 'zh' ? ' aria-current="step"' : ''}>중국어${o.twice ? ' ×2' : ''}</li>
        ${data.withMeaning ? `<li class="${ctl.part === 'ko' ? 'on' : ''}"${ctl.part === 'ko' ? ' aria-current="step"' : ''}>뜻</li>` : ''}
        <li class="${ctl.part === 'gap' ? 'on' : ''}"${ctl.part === 'gap' ? ' aria-current="step"' : ''}>${o.gap}초 쉼</li>
      </ol>`;
  }
  const btn = $('[data-vk="play"]');
  if (btn) {
    btn.innerHTML = ctl.paused ? ICON.play : ICON.pause;
    btn.setAttribute('aria-label', ctl.paused ? '이어 듣기' : '잠깐 멈추기');
  }
  const moved = ctl.metaFor !== ctl.cur;
  highlight(ctl.cur, moved); // 항목이 바뀔 때만 목록을 스크롤
  if (moved) {
    ctl.metaFor = ctl.cur;
    mediaMeta(item, pos, onIdx.length);
  }
}

function mediaMeta(item, pos, total) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${item.t} ${item.py || ''}`.trim(),
      artist: item.kind === 'sentence' ? item.ko || '' : VA.shortMeaning(item.ko),
      album: `${listOf(data.active).name} · ${pos} / ${total}`,
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
    });
  } catch {
    /* noop */
  }
}

/** 잠금 화면·이어폰 버튼 */
function mediaSession(on) {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const set = (a, f) => {
    try {
      ms.setActionHandler(a, f);
    } catch {
      /* 지원하지 않는 버튼 */
    }
  };
  set('play', on ? () => ui.playing && ui.playing.paused && togglePause() : null);
  set('pause', on ? () => ui.playing && !ui.playing.paused && togglePause() : null);
  set('previoustrack', on ? () => jump(-1) : null);
  set('nexttrack', on ? () => jump(1) : null);
  set('stop', on ? () => stopAll() : null);
  try {
    ms.playbackState = on ? 'playing' : 'none';
    if (!on) ms.metadata = null;
  } catch {
    /* noop */
  }
}

async function playAll() {
  if (ui.playing) return togglePause();
  const first = nextOn(-1, false);
  if (first < 0) return;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // 아이폰 무음 모드에서도 소리
  } catch {
    /* noop */
  }
  const ctl = { stopped: false, paused: false, wake: null, hold: null, cur: first, part: '', stepNo: 0, jump: null, metaFor: -1 };
  ui.playing = ctl;
  ui.now = '';
  renderPanel();
  mediaSession(true);
  let i = first;
  while (!ctl.stopped && i >= 0) {
    ctl.cur = i;
    ctl.jump = null;
    const item = listOf(data.active).items[i];
    if (!item) break;
    const steps = VA.itemSteps(item, { withMeaning: data.withMeaning, twice: audioOpts().twice });
    for (const [k, s] of steps.entries()) {
      if (ctl.stopped || ctl.jump != null) break;
      ctl.stepNo = k;
      ctl.part = s.part;
      showNow(ctl);
      await playClip(s.text, s.tl, ctl, s.tl === 'zh-CN' ? audioOpts().rate : 1);
      // 음성 파일 앞뒤에 원래 0.3초쯤 무음이 있어서 그만큼 빼고 쉼
      if (s.gapAfter) await rest(s.gapAfter - 0.3, ctl);
    }
    if (ctl.stopped) break;
    if (ctl.jump != null) {
      i = ctl.jump;
      continue;
    }
    if (nextOn(i, audioOpts().loop) < 0) break;
    ctl.part = 'gap';
    showNow(ctl);
    await rest(audioOpts().gap - 0.3, ctl);
    if (ctl.stopped) break;
    // 쉬는 동안 체크·반복 설정이 바뀌었을 수 있어 다시 찾음
    i = ctl.jump != null ? ctl.jump : nextOn(i, audioOpts().loop);
  }
  if (ui.playing === ctl) {
    ui.playing = null;
    ui.now = ctl.stopped ? '' : '다 들었어요.';
    mediaSession(false);
    renderPanel();
  }
}

function togglePause() {
  const ctl = ui.playing;
  if (!ctl) return;
  ctl.paused = !ctl.paused;
  if (ctl.hold) ctl.hold(ctl.paused);
  try {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = ctl.paused ? 'paused' : 'playing';
  } catch {
    /* noop */
  }
  showNow(ctl);
}

/** 다음 항목으로 (끝이면 처음으로) · 이전: 지금 항목을 읽기 시작한 뒤면 지금 항목을 처음부터, 아니면 앞 항목 */
function jump(dir) {
  const ctl = ui.playing;
  if (!ctl) return;
  const again = ctl.stepNo > 0 || ctl.part === 'gap';
  const to = dir > 0 ? nextOn(ctl.cur, true) : again ? ctl.cur : prevOn(ctl.cur);
  if (to < 0) return;
  ctl.jump = to;
  ctl.paused = false;
  if (ctl.wake) ctl.wake();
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
  mediaSession(false);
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

/** MP4 만들기 — video 면 화면(한자·병음·뜻)이 있는 영상, 아니면 소리만 */
async function exportFile(video = false) {
  if (ui.exporting) return cancelExport();
  const list = listOf(data.active);
  const chosen = checkedOf(list);
  if (!chosen.length) return;
  if (video && !window.VocabVideo) return setStatus('이 브라우저에서는 영상을 만들 수 없어요.');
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
  ui.exportingVideo = video;
  ui.msg = '';
  renderPanel();
  const t0 = Date.now();
  try {
    if (data.withMeaning) {
      setStatus('뜻 확인 중…');
      await fillMissingMeanings(chosen);
    }
    const items = chosen.map((x) => ({ t: x.t, py: x.py, ko: x.ko, kind: x.kind }));
    const o = audioOpts();
    const { pcm, sampleRate, seconds, timeline } = await VA.render(items, {
      relay: RELAY(),
      withMeaning: data.withMeaning,
      gap: o.gap,
      twice: o.twice,
      rate: o.rate,
      signal: abort.signal,
      onProgress: (p) => setStatus(`음성 받는 중 ${p.done} / ${p.total}`),
    });
    const progress = (p) =>
      setStatus(
        p.phase === 'record'
          ? `${video ? '녹화' : '녹음'} 중 ${fmtTime(p.done)} / ${fmtTime(p.total)} (이 기기에서는 재생 시간만큼 걸려요${video ? '. 화면을 켜 둔 채 기다려 주세요' : ''})`
          : p.phase === 'encode-video'
            ? `영상 만드는 중 ${Math.round((p.done / p.total) * 100)}%`
            : `${video ? '소리 ' : ''}MP4 만드는 중 ${Math.round((p.done / p.total) * 100)}%`,
      );
    const out = video
      ? await window.VocabVideo.encodeVideo({
          pcm,
          sampleRate,
          timeline,
          items,
          listName: list.name,
          withMeaning: data.withMeaning,
          ctx,
          signal: abort.signal,
          onProgress: progress,
        })
      : await VA.encode(pcm, sampleRate, { ctx, signal: abort.signal, onProgress: progress });
    ui.file = new File([out.blob], `병음_${fileStamp()}.${out.ext}`, { type: out.blob.type });
    ui.url = URL.createObjectURL(ui.file);
    ui.seconds = seconds;
    ui.method = out.method;
    ui.fileItems = items.length;
    console.log(JSON.stringify({ event: 'vocab-export', video, items: items.length, seconds: Math.round(seconds), method: out.method, ms: Date.now() - t0 }));
  } catch (err) {
    clearFile();
    setStatus(
      err && err.name === 'AbortError' ? '취소했어요.' : `${video ? '영상' : 'MP4'}을 만들지 못했어요. 잠시 뒤 다시 해 보세요. (${esc((err && err.message) || err)})`,
    );
  } finally {
    ui.exporting = null;
    ui.exportingVideo = false;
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
      <p><b>${esc(ui.file.name)}</b> · 항목 ${ui.fileItems || 0}개 · ${fmtTime(ui.seconds || 0)} · ${kb >= 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB'}${
        ui.method === 'wav'
          ? '<br><span class="legend">이 브라우저에서는 MP4를 만들 수 없어 WAV 음성 파일로 만들었어요.</span>'
          : /\.webm$/.test(ui.file.name)
            ? '<br><span class="legend">이 브라우저에서는 MP4 영상을 만들 수 없어 WebM 영상으로 만들었어요.</span>'
            : ''
      }</p>
      ${
        /^video\//.test(ui.file.type)
          ? `<video class="vk-video" controls playsinline preload="metadata" src="${ui.url}"></video>`
          : `<audio controls src="${ui.url}" preload="metadata"></audio>`
      }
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

/* ---------------- 백업·불러오기 ---------------- */
async function saveBackup() {
  const file = new File([VS.makeBackup(data)], `병음사전_단어장_${fileStamp()}.json`, { type: 'application/json' });
  const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  // 휴대폰은 공유 창(파일에 저장·메신저로 보내기), 컴퓨터는 바로 내려받기
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return setStatus('백업 파일을 저장했어요.');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  setStatus(`백업 파일을 내려받았어요: ${esc(file.name)}`);
}

async function readImport(file) {
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('파일이 너무 커요 (2MB까지)');
    const parsed = VS.parseBackup(await file.text());
    ui.pendingImport = parsed;
    const when = parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString('ko-KR') : '';
    setStatus(`
      <div class="vk-done">
        <p><b>백업 파일</b> · 단어장 ${parsed.lists.length}개 · 항목 ${parsed.count}개${when ? ` · ${esc(when)} 저장` : ''}</p>
        <p class="legend">합치기: 같은 이름 단어장에는 없는 항목만 더하고, 새 이름은 새 단어장으로 만들어요.</p>
        <div class="vk-tools">
          <button type="button" class="vk-btn primary" data-vk="import-merge">합치기</button>
          <button type="button" class="vk-btn" data-vk="import-replace">모두 바꾸기</button>
          <button type="button" class="vk-btn" data-vk="import-cancel">취소</button>
        </div>
      </div>`);
  } catch (err) {
    ui.pendingImport = null;
    setStatus(esc((err && err.message) || '백업 파일을 읽지 못했어요'));
  }
}

function applyImport(mode) {
  const inc = ui.pendingImport;
  if (!inc) return;
  const total = data.lists.reduce((n, l) => n + l.items.length, 0);
  if (mode === 'replace' && total && !confirm(`지금 단어장 ${data.lists.length}개(항목 ${total}개)를 모두 지우고 백업으로 바꿀까요? 되돌릴 수 없어요.`)) return;
  stopAll();
  cancelExport();
  clearFile();
  const r = VS.mergeLists(data.lists, inc.lists, mode);
  data.lists = r.lists.length ? r.lists : [{ name: '단어장1', items: [] }];
  data.active = Math.min(data.active, data.lists.length - 1);
  ui.pendingImport = null;
  save();
  renderPanel();
  setStatus(
    mode === 'replace'
      ? `백업으로 바꿨어요: 단어장 ${data.lists.length}개`
      : `합쳤어요: 항목 ${r.added}개를 더했어요${r.skipped ? ` · 한도가 넘쳐 ${r.skipped}개는 건너뛰었어요` : ''}`,
  );
}

/* ---------------- 카드로 외우기 (간격 반복) ---------------- */
// 체크한 항목을 카드로 하나씩: 앞면(한자·뜻·소리 중 고름) → 답 보기 → 알아요/몰라요.
// 알아요 → 1·3·7·14·30일 뒤 다시, 몰라요 → 이번에 3장 뒤 다시 + 다음에도 맨 먼저 (lib/vocab-store.js 의 grade)
const FRONTS = { hanzi: '한자', meaning: '뜻', sound: '소리' };

const cardFront = () => (FRONTS[data.cardFront] ? data.cardFront : 'hanzi');
const meaningOf = (x) => (x.kind === 'sentence' ? x.ko || '' : VA.shortMeaning(x.ko) || x.ko || '');
const curCard = () => {
  const c = ui.cards;
  return c && c.queue.length ? listOf(c.list).items[c.queue[0]] : null;
};

function sayCard(x) {
  if (x && window.speak) window.speak(x.t);
}

function startCards(all = false) {
  stopAll();
  cancelExport();
  const items = listOf(data.active).items;
  const on = items.map((x, i) => (isOn(x) ? i : -1)).filter((i) => i >= 0);
  const sub = on.map((i) => items[i]);
  const dueOnly = !all && sub.some((x) => VS.isDue(x));
  const queue = VS.deckOrder(sub, { onlyDue: dueOnly }).map((k) => on[k]);
  if (!queue.length) return;
  ui.cards = { list: data.active, queue, total: queue.length, known: 0, again: 0, flipped: false, dueOnly };
  renderPanel();
  if (cardFront() === 'sound') sayCard(curCard());
  // 뜻이 비어 있는 항목은 사전·번역에서 채워 둠 (카드 뒷면·뜻 앞면에 씀)
  if (sub.some((x) => !x.ko))
    fillMissingMeanings(sub).then(() => {
      if (ui.cards) renderPanel();
    });
}

function flipCard() {
  const c = ui.cards;
  if (!c || c.flipped || !curCard()) return;
  c.flipped = true;
  renderPanel();
  if (cardFront() !== 'sound' && data.cardSound !== false) sayCard(curCard());
  const g = $('[data-fc="know"]');
  if (g) g.focus();
}

function gradeCard(known) {
  const c = ui.cards;
  const x = curCard();
  if (!c || !c.flipped || !x) return;
  Object.assign(x, VS.grade(x, known));
  save();
  const i = c.queue.shift();
  if (known) c.known++;
  else {
    c.again++;
    c.queue.splice(Math.min(3, c.queue.length), 0, i); // 이번 공부에서 3장 뒤에 다시
  }
  c.flipped = false;
  renderPanel();
  if (cardFront() === 'sound') sayCard(curCard());
  const f = $('[data-fc="flip"]') || $('[data-fc="restart"]');
  if (f) f.focus();
}

function quitCards() {
  ui.cards = null;
  renderPanel();
}

function renderCards() {
  const c = ui.cards;
  const list = listOf(c.list);
  const x = curCard();
  const front = cardFront();
  const chips = `
    <div class="fc-opts" role="group" aria-label="카드 앞면">
      <span class="fc-opt-label">앞면</span>
      ${Object.entries(FRONTS)
        .map(([k, label]) => `<button type="button" class="fc-chip" data-fc-front="${k}" aria-pressed="${front === k}">${label}</button>`)
        .join('')}
      <button type="button" class="fc-chip" data-fc="sound" aria-pressed="${data.cardSound !== false}" title="답을 볼 때 중국어를 읽어 줘요">🔊 답 볼 때 읽기</button>
    </div>`;
  if (!x) {
    $('#vocab-body').innerHTML = `
      <div class="fc">
        <div class="fc-done">
          <p class="fc-done-big">다 봤어요!</p>
          <p>${c.total}장 중 알아요 <b>${c.known}</b>장 · 몰라요 <b>${c.again}</b>번</p>
          <p class="legend">알아요를 누른 카드는 1일 → 3일 → 7일 → 14일 → 30일 간격으로 다시 나와요. 몰라요를 누른 카드는 다음에 맨 먼저 나와요.</p>
          <div class="vk-tools">
            <button type="button" class="vk-btn primary" data-fc="restart">체크한 카드 전부 다시</button>
            <button type="button" class="vk-btn" data-fc="quit">단어장으로</button>
          </div>
        </div>
      </div>`;
    return;
  }
  const ko = meaningOf(x);
  const nextKnow = VS.INTERVALS[VS.grade(x, true).box];
  const faceHTML =
    front === 'hanzi'
      ? `<span class="fc-zh${[...x.t].length > 4 ? ' long' : ''}" lang="zh-Hans">${esc(x.t)}</span>`
      : front === 'meaning'
        ? `<span class="fc-ko">${esc(ko || '(뜻 없음)')}</span>`
        : `<button type="button" class="fc-listen" data-fc="say" aria-label="다시 듣기">🔊<span>다시 듣기</span></button>`;
  const backHTML = c.flipped
    ? `<div class="fc-back">
        ${front !== 'hanzi' ? `<span class="fc-zh${[...x.t].length > 4 ? ' long' : ''} sub" lang="zh-Hans">${esc(x.t)}</span>` : ''}
        <span class="fc-py">${toneHTML(x.py)}</span>
        ${front !== 'meaning' ? `<span class="fc-ko sub">${esc(ko || '(뜻 없음)')}</span>` : ''}
        ${x.memo ? `<span class="fc-memo">✎ ${esc(x.memo)}</span>` : ''}
        <span class="fc-acts">
          <button type="button" class="vk-btn" data-fc="say">🔊 듣기</button>
          <button type="button" class="vk-btn" data-fc="shadow">🎙 따라 말하기</button>
          <button type="button" class="vk-btn" data-fc="memo">✎ 메모·예문</button>
        </span>
      </div>`
    : '';
  $('#vocab-body').innerHTML = `
    <div class="fc">
      <div class="fc-top">
        <span class="fc-prog">${esc(list.name)} · 남은 카드 <b>${c.queue.length}</b>장 · 알아요 ${c.known} · 몰라요 ${c.again}</span>
        <button type="button" class="vk-link" data-fc="quit">✕ 그만하기</button>
      </div>
      ${chips}
      <div class="fc-card${c.flipped ? ' flipped' : ''}" data-fc-card>
        <span class="fc-state">${esc(VS.dueLabel(x))}</span>
        ${faceHTML}
        ${backHTML}
      </div>
      ${
        c.flipped
          ? `<div class="fc-grade">
        <button type="button" class="vk-btn fc-again" data-fc="again">몰라요<small>조금 뒤 다시</small></button>
        <button type="button" class="vk-btn primary fc-know" data-fc="know">알아요<small>${nextKnow}일 뒤 다시</small></button>
      </div>`
          : `<button type="button" class="vk-btn primary fc-flip" data-fc="flip">답 보기</button>`
      }
      <p class="legend fc-keys">키보드: Space 답 보기 · ← 몰라요 · → 알아요</p>
    </div>`;
}

function onCardsClick(b) {
  if (b.dataset.fcFront) {
    data.cardFront = b.dataset.fcFront;
    save();
    renderPanel();
    if (data.cardFront === 'sound' && !ui.cards.flipped) sayCard(curCard());
    return;
  }
  const a = b.dataset.fc;
  if (a === 'flip') return flipCard();
  if (a === 'know' || a === 'again') return gradeCard(a === 'know');
  if (a === 'say') return sayCard(curCard());
  if (a === 'shadow') {
    const x = curCard();
    return x && window.Shadow && window.Shadow.open(x.t, x.py);
  }
  if (a === 'sound') {
    data.cardSound = data.cardSound === false;
    save();
    return renderPanel();
  }
  if (a === 'memo') {
    const c = ui.cards;
    return c && editMemo(c.queue[0], c.list);
  }
  if (a === 'restart') return startCards(true);
  if (a === 'quit') return quitCards();
}

/** 메모·예문 (항목마다 한 줄, 백업 파일에도 들어감) */
function editMemo(i, listIdx = data.active) {
  const x = listOf(listIdx).items[i];
  if (!x) return;
  const v = prompt(`'${x.t}' 메모·예문 (${VS.LIMITS.memo}자까지, 비우면 지워요)`, x.memo || '');
  if (v == null) return;
  const memo = [...v.trim()].slice(0, VS.LIMITS.memo).join('');
  if (memo) x.memo = memo;
  else delete x.memo;
  save();
  renderPanel();
}

/* ---------------- 이벤트 ---------------- */
function onPanelClick(e) {
  const b = e.target.closest('button, input');
  if (ui.cards) {
    if (b) return onCardsClick(b);
    if (e.target.closest('[data-fc-card]')) flipCard(); // 카드를 눌러도 답 보기
    return;
  }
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
  if (b.dataset.vkMemo != null) return editMemo(Number(b.dataset.vkMemo));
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
  if (b.dataset.vkOpt) return changeAudioOpt(b.dataset.vkOpt);
  const act = b.dataset.vk;
  if (act === 'play') return playAll();
  if (act === 'cards') return startCards();
  if (act === 'prev') return jump(-1);
  if (act === 'next') return jump(1);
  if (act === 'stop') return stopAll();
  if (act === 'export') return exportFile(false);
  if (act === 'export-video') return exportFile(true);
  if (act === 'share') return shareFile();
  if (act === 'backup') return saveBackup();
  if (act === 'restore') return $('#vocab-import').click();
  if (act === 'import-merge' || act === 'import-replace') return applyImport(act === 'import-replace' ? 'replace' : 'merge');
  if (act === 'import-cancel') {
    ui.pendingImport = null;
    return setStatus('');
  }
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
  if (!VA || !VS || !svc) return;
  $('#vocab-open').addEventListener('click', openPanel);
  $('#vocab-close').addEventListener('click', closePanel);
  $('#vocab-scrim').addEventListener('click', closePanel);
  $('#vocab').addEventListener('click', onPanelClick);
  $('#vocab-import').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = ''; // 같은 파일을 다시 골라도 동작하게
    readImport(f);
  });
  $('#vocab').addEventListener('change', (e) => {
    if (e.target.dataset.vkCheck != null) {
      const x = listOf(data.active).items[Number(e.target.dataset.vkCheck)];
      if (x) x.on = e.target.checked;
      save();
      return renderPanel();
    }
  });
  document.addEventListener('click', (e) => {
    if ($('#vocab-pop') && !e.target.closest('#vocab-pop, [data-act="vocab"]')) closePop();
  });
  document.addEventListener('keydown', (e) => {
    if (ui.cards && !$('#vocab').hidden && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const c = ui.cards;
      if ((e.key === ' ' || e.key === 'Enter') && !c.flipped && !e.target.closest('button')) {
        e.preventDefault();
        return flipCard();
      }
      if (c.flipped && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        return gradeCard(e.key === 'ArrowRight');
      }
    }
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
      ui.cards = null;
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
