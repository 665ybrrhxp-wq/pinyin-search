/**
 * 따라 말하기 — 원어민 음성을 듣고 내 목소리를 녹음해 번갈아 들어 보고, 음 높이(성조) 흐름을 겹쳐 봄
 *  - 원어민 음성: 중계 서버 /tts (Google 번역 음성)를 받아 재생·분석
 *  - 녹음: 이 기기의 마이크(MediaRecorder). 녹음은 이 기기 안에서만 쓰고 어디로도 보내지 않으며, 창을 닫으면 지움
 *  - 높낮이 그래프는 참고용 (점수를 매기지 않음) — lib/pitch.js
 * 전역 Shadow.open(text, py) 로 엶. app.js·lib/vocab-audio.js·lib/pitch.js 다음에 불러옴.
 */
(function () {
'use strict';

const RELAY = () => String(window.PINYIN_AI_RELAY || 'https://pinyin-ocr-relay.pinyin-ocr-relay.workers.dev').replace(/\/+$/, '');
const P = window.Pitch;
const VA = window.VocabAudio;
const MAX_CHARS = 100; // 한 번에 따라 할 최대 글자 수 (음성 서버 한도 안)
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const st = { text: '', py: '', cut: false, native: null, mine: null, rec: null, stream: null, pending: false, timer: 0, msg: '', loadId: 0 };
const player = new Audio();
player.preload = 'auto';

/* ---------------- 소리 풀기·분석 ---------------- */
async function analyze(buf) {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new C(1, 1, 22050);
  const ab = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(buf, resolve, reject);
    if (p && p.then) p.then(resolve, reject);
  });
  const x = ab.getChannelData(0);
  return { hz: P.pitchTrack(x, ab.sampleRate).hz, seconds: ab.duration };
}

async function loadNative() {
  const id = ++st.loadId;
  st.native = null;
  try {
    const res = await fetch(`${RELAY()}/tts?${new URLSearchParams({ tl: 'zh-CN', q: st.text })}`);
    if (!res.ok) throw new Error(String(res.status));
    const buf = await res.arrayBuffer();
    if (id !== st.loadId) return;
    const url = URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' }));
    const a = await analyze(buf.slice(0));
    if (id !== st.loadId) return URL.revokeObjectURL(url);
    st.native = { url, ...a };
  } catch {
    if (id !== st.loadId) return;
    st.native = { url: null, hz: [], seconds: 0, failed: true };
  }
  render();
}

/* ---------------- 재생 ---------------- */
function play(urls) {
  player.pause();
  const list = urls.filter(Boolean);
  let i = 0;
  const next = () => {
    if (i >= list.length) {
      player.onended = null;
      return;
    }
    player.src = list[i++];
    player.onended = () => setTimeout(next, 400);
    player.play().catch(() => (player.onended = null));
  };
  next();
}

/* ---------------- 녹음 ---------------- */
const recMime = () =>
  window.MediaRecorder && MediaRecorder.isTypeSupported
    ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m)) || ''
    : '';

function releaseMic() {
  if (st.stream) st.stream.getTracks().forEach((t) => t.stop());
  st.stream = null;
}

async function startRec() {
  if (st.rec) return stopRec();
  if (st.pending) return; // 마이크 허락을 기다리는 중 (여러 번 눌러도 한 번만)
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    st.msg = '이 브라우저에서는 녹음할 수 없어요.';
    return render();
  }
  player.pause();
  const token = st.loadId; // 창을 닫거나 다른 글을 열면 바뀜
  st.pending = true;
  st.msg = '마이크를 준비하는 중…';
  render();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    st.pending = false;
    if (token !== st.loadId) return;
    st.msg =
      err && err.name === 'NotAllowedError'
        ? '마이크를 쓸 수 없어요. 브라우저(또는 휴대폰 설정)에서 이 사이트의 마이크를 허용해 주세요.'
        : '마이크를 찾지 못했어요.';
    return render();
  }
  st.pending = false;
  // 기다리는 사이 창을 닫았거나 다른 글로 바뀌었으면 마이크를 바로 끔
  if (token !== st.loadId || $('#shadow').hidden) return stream.getTracks().forEach((t) => t.stop());
  st.stream = stream;
  const mime = recMime();
  let rec;
  try {
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch {
    releaseMic();
    st.msg = '이 브라우저에서는 녹음할 수 없어요.';
    return render();
  }
  const chunks = [];
  rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
  rec.onstop = async () => {
    clearTimeout(st.timer);
    releaseMic();
    st.rec = null;
    const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
    if (st.mine && st.mine.url) URL.revokeObjectURL(st.mine.url);
    st.mine = { url: URL.createObjectURL(blob), hz: [], seconds: 0 };
    st.msg = '';
    render();
    try {
      Object.assign(st.mine, await analyze(await blob.arrayBuffer()));
    } catch {
      st.mine.failed = true;
    }
    render();
  };
  st.rec = rec;
  st.msg = '';
  try {
    rec.start();
  } catch {
    st.rec = null;
    releaseMic();
    st.msg = '녹음을 시작하지 못했어요.';
    return render();
  }
  // 원어민 길이의 두 배 + 2초가 지나면 저절로 멈춤 (최대 20초)
  const limit = Math.min(20, Math.max(4, (st.native && st.native.seconds ? st.native.seconds * 2 : 4) + 2));
  st.timer = setTimeout(stopRec, limit * 1000);
  render();
}

function stopRec() {
  if (st.rec && st.rec.state !== 'inactive') st.rec.stop();
}

/* ---------------- 그래프 ---------------- */
function draw() {
  const cv = $('#sh-graph');
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const col = (v, d) => css.getPropertyValue(v).trim() || d;
  g.clearRect(0, 0, w, h);
  const RANGE = 12; // 위아래 반음 (4성은 한 옥타브 가까이 떨어짐)
  const y = (s) => h / 2 - (Math.max(-RANGE, Math.min(RANGE, s)) / RANGE) * (h / 2 - 8);
  g.strokeStyle = col('--line', '#ddd');
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();
  g.setLineDash([]);
  const line = (hz, color, width, dash) => {
    const { st: c } = P.contour(hz || []);
    if (c.length < 2) return false;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineJoin = g.lineCap = 'round';
    g.setLineDash(dash);
    g.beginPath();
    let pen = false;
    c.forEach((s, i) => {
      const px = 6 + (i / (c.length - 1)) * (w - 12);
      if (s == null) {
        pen = false;
        return;
      }
      if (pen) g.lineTo(px, y(s));
      else g.moveTo(px, y(s));
      pen = true;
    });
    g.stroke();
    g.setLineDash([]);
    return true;
  };
  line(st.native && st.native.hz, col('--accent', '#7a5a1f'), 4, []);
  line(st.mine && st.mine.hz, col('--t4', '#1d4ed8'), 2.5, [7, 5]);
}

/* ---------------- 화면 ---------------- */
function render() {
  const body = $('#shadow-body');
  if (!body || $('#shadow').hidden) return;
  const n = st.native;
  const m = st.mine;
  const recording = !!st.rec;
  body.innerHTML = `
    <p class="sh-text" lang="zh-Hans">${esc(st.text)}</p>
    ${st.py ? `<p class="sh-py">${esc(st.py)}</p>` : ''}
    ${st.cut ? `<p class="legend">길어서 앞의 ${MAX_CHARS}자만 따라 해요.</p>` : ''}
    <div class="sh-btns">
      <button type="button" class="vk-btn" data-sh="native" ${n && n.url && !recording ? '' : 'disabled'}>🔊 원어민</button>
      <button type="button" class="vk-btn sh-rec${recording ? ' on' : ''}" data-sh="rec" ${st.pending ? 'disabled' : ''}>${recording ? '■ 녹음 멈추기' : m ? '● 다시 녹음' : '● 녹음'}</button>
      <button type="button" class="vk-btn" data-sh="mine" ${m && !recording ? '' : 'disabled'}>▶ 내 목소리</button>
      <button type="button" class="vk-btn" data-sh="both" ${n && n.url && m && !recording ? '' : 'disabled'}>⇄ 번갈아 듣기</button>
    </div>
    <p class="sh-status" aria-live="polite">${
      st.msg
        ? esc(st.msg)
        : recording
          ? '녹음 중… 다 말했으면 멈추기를 눌러 주세요.'
          : !n
            ? '원어민 음성을 받는 중…'
            : n.failed
              ? '원어민 음성을 받지 못했어요. 인터넷 연결을 확인해 주세요.'
              : m
                ? m.failed
                  ? '녹음은 들을 수 있지만 높낮이를 읽지 못했어요.'
                  : '두 선의 오르내림 모양을 비교해 보세요.'
                : '원어민 음성을 듣고 ● 녹음을 눌러 따라 말해 보세요.'
    }</p>
    <figure class="sh-fig">
      <canvas id="sh-graph" class="sh-graph" role="img" aria-label="음 높이 흐름 그래프: 진한 선은 원어민, 점선은 내 목소리"></canvas>
      <figcaption class="sh-legend"><span class="sh-key native"></span>원어민 <span class="sh-key mine"></span>내 목소리 · 가운데 점선은 각자의 보통 높이</figcaption>
    </figure>
    <p class="legend">음 높이(성조) 흐름은 참고용이에요. 녹음은 이 기기 안에서만 쓰고 어디로도 보내지 않으며, 이 창을 닫으면 지워져요.</p>`;
  draw();
}

function onClick(e) {
  const b = e.target.closest('button[data-sh]');
  if (!b) return;
  const a = b.dataset.sh;
  if (a === 'native') return st.native && play([st.native.url]);
  if (a === 'mine') return st.mine && play([st.mine.url]);
  if (a === 'both') return play([st.native && st.native.url, st.mine && st.mine.url]);
  if (a === 'rec') return st.rec ? stopRec() : startRec();
}

function open(text, py) {
  const parts = VA ? VA.splitText(text, MAX_CHARS) : [String(text || '').slice(0, MAX_CHARS)];
  const t = parts[0] || '';
  if (!t) return;
  close(true);
  st.text = t;
  st.cut = parts.length > 1;
  st.py = st.cut ? '' : String(py || '');
  st.msg = '';
  $('#shadow').hidden = false;
  $('#shadow-scrim').hidden = false;
  render();
  $('#shadow-close').focus();
  loadNative();
}

/** 닫기: 녹음·재생을 멈추고 마이크를 놓고 녹음을 지움 */
function close(keepOpen = false) {
  st.loadId++;
  st.pending = false;
  if (st.rec) {
    st.rec.onstop = null;
    try {
      st.rec.stop();
    } catch {
      /* noop */
    }
    st.rec = null;
  }
  clearTimeout(st.timer);
  releaseMic();
  player.pause();
  player.removeAttribute('src');
  for (const k of ['native', 'mine']) if (st[k] && st[k].url) URL.revokeObjectURL(st[k].url);
  st.native = null;
  st.mine = null;
  if (keepOpen === true) return;
  $('#shadow').hidden = true;
  $('#shadow-scrim').hidden = true;
}

function init() {
  if (!P || !$('#shadow')) return;
  $('#shadow').addEventListener('click', onClick);
  $('#shadow-close').addEventListener('click', () => close());
  $('#shadow-scrim').addEventListener('click', () => close());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#shadow').hidden) {
      e.stopImmediatePropagation();
      close();
    }
  }, true);
  window.addEventListener('resize', () => !$('#shadow').hidden && draw());
}

window.Shadow = { open, close };
init();
})();
