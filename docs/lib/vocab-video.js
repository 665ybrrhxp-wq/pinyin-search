/**
 * 단어장 영상(MP4) — 단어장 소리(lib/vocab-audio.js 의 render)에 맞춰 화면을 그린 세로 영상(720×1280, 휴대폰용)
 *  - 화면: 단어장 이름·순서, 큰 한자, 성조 색 병음, 한국어 뜻(뜻을 읽기 시작할 때 나타남), 진행 막대
 *  - 빠른 길: WebCodecs(H.264 화면 + AAC 소리) → MP4 (재생하지 않고 바로 만듦)
 *  - 대안: 캔버스 화면 + 소리를 MediaRecorder 로 실제 길이만큼 녹화 (WebCodecs 가 없는 브라우저)
 * 브라우저(전역 VocabVideo)와 Node(require, 시각표 계산 시험용) 양쪽에서 불러올 수 있음.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vocab-audio.js'));
  else root.VocabVideo = factory(root.VocabAudio);
})(typeof self !== 'undefined' ? self : this, function (VA) {
  'use strict';

  const W = 720;
  const H = 1280;
  const FPS = 4; // 화면은 단어가 바뀔 때만 달라지므로 초당 4장이면 충분
  const C = {
    bg: '#2b2622',
    surface: '#3a332d',
    ink: '#f5f0e6',
    sub: '#cbbfae',
    gold: '#e2c98f',
    tone: ['', '#fca5a5', '#fcd34d', '#86efac', '#93c5fd', '#d4d4d8'],
  };
  const ZH = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const KO = '"Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

  /* ---------------- 시각표 → 장면 ---------------- */

  /**
   * t 초에 보여 줄 장면: { idx(항목 번호), showMeaning }
   * 뜻은 그 항목의 한국어 조각이 시작될 때부터(뜻을 안 읽으면 중국어를 다 읽은 뒤부터) 보여 줌
   */
  function sceneAt(timeline, t) {
    let idx = timeline.length ? timeline[0].item : 0;
    for (const s of timeline) if (s.start <= t) idx = s.item;
    const mine = timeline.filter((s) => s.item === idx);
    const ko = mine.find((s) => s.part === 'ko');
    const zhEnd = Math.max(0, ...mine.filter((s) => s.part === 'zh').map((s) => s.end));
    return { idx, showMeaning: ko ? t >= ko.start : t >= zhEnd };
  }

  /* ---------------- 그리기 (브라우저) ---------------- */

  const toneOf = (syl) => {
    const s = syl.normalize('NFC');
    for (const [t, re] of [
      [1, /[āēīōūǖ]/],
      [2, /[áéíóúǘ]/],
      [3, /[ǎěǐǒǔǚ]/],
      [4, /[àèìòùǜ]/],
    ])
      if (re.test(s)) return t;
    return 5;
  };

  /** 낱말(또는 글자) 목록을 폭에 맞춰 줄로 나눔 */
  function wrapTokens(g, tokens, maxW, sep) {
    const lines = [];
    let cur = [];
    let w = 0;
    const sepW = sep ? g.measureText(sep).width : 0;
    for (const tok of tokens) {
      const tw = g.measureText(tok).width;
      const add = cur.length ? sepW + tw : tw;
      if (cur.length && w + add > maxW) {
        lines.push(cur);
        cur = [tok];
        w = tw;
      } else {
        cur.push(tok);
        w += add;
      }
    }
    if (cur.length) lines.push(cur);
    return lines;
  }

  // 글자 영역: 위(단어장 이름·순서) 아래(진행 막대) 사이
  const AREA_TOP = 220;
  const AREA_BOTTOM = H - 170;
  const SCALES = [1, 0.85, 0.72, 0.62, 0.53, 0.45, 0.38, 0.32];

  /** 한자·병음·뜻 세 덩어리의 줄 나눔·크기 — 영역에 다 들어가는 가장 큰 크기를 고름 */
  function layout(g, item, ko) {
    const chars = [...item.t];
    const syls = String(item.py || '').split(/\s+/).filter(Boolean);
    const words = ko ? ko.split(/\s+/).filter(Boolean) : [];
    const zBase = chars.length <= 2 ? 220 : chars.length <= 4 ? 160 : chars.length <= 8 ? 100 : 72;
    const pBase = chars.length <= 4 ? 56 : 40;
    const kBase = [...ko].length > 40 ? 38 : 48;
    const room = AREA_BOTTOM - AREA_TOP;
    const make = (k) => {
      const z = Math.max(26, Math.round(zBase * k));
      const p = Math.max(20, Math.round(pBase * k));
      const m = Math.max(22, Math.round(kBase * k));
      g.font = `500 ${z}px ${ZH}`;
      const zLines = wrapTokens(g, chars, W - 100, '');
      g.font = `500 ${p}px ${ZH}`;
      const pLines = wrapTokens(g, syls, W - 100, ' ');
      g.font = `700 ${m}px ${KO}`;
      const kLines = words.length ? wrapTokens(g, words, W - 110, ' ') : [];
      const gapP = pLines.length ? p * 0.6 : 0;
      const gapK = kLines.length ? 30 : 0;
      const height = zLines.length * z * 1.25 + gapP + pLines.length * p * 1.3 + gapK + kLines.length * m * 1.35;
      return { z, p, m, zLines, pLines, kLines, gapP, gapK, height };
    };
    for (const k of SCALES) {
      const L = make(k);
      if (L.height <= room) return L;
    }
    // 가장 작게 해도 넘치면(아주 긴 문장) 병음 → 뜻 순서로 줄을 줄이고 끝에 … (한자는 끝까지 보여 줌)
    const L = make(SCALES[SCALES.length - 1]);
    const cut = (lines, size, lh) => {
      while (L.height > room && lines.length > 1) {
        lines.pop();
        L.height -= size * lh;
        lines.cut = true;
      }
    };
    cut(L.pLines, L.p, 1.3);
    cut(L.kLines, L.m, 1.35);
    return L;
  }

  /** 줄 끝에 … 붙이기 (폭을 넘으면 앞 낱말을 뺌) */
  function withEllipsis(g, line, maxW, sep) {
    const out = line.slice();
    const width = () => g.measureText(out.join(sep) + '…').width;
    while (out.length > 1 && width() > maxW) out.pop();
    out[out.length - 1] += '…';
    return out;
  }

  function drawScene(g, { item, idx, total, listName, showMeaning, withMeaning }) {
    g.fillStyle = C.bg;
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    // 위: 단어장 이름 · 순서
    g.fillStyle = C.gold;
    g.font = `700 36px ${KO}`;
    g.fillText(String(listName || '').slice(0, 20), W / 2, 130);
    g.fillStyle = C.sub;
    g.font = `500 30px ${KO}`;
    g.fillText(`${idx + 1} / ${total}`, W / 2, 180);

    const ko = item.kind === 'sentence' ? item.ko || '' : VA.shortMeaning(item.ko) || item.ko || '';
    const L = layout(g, item, ko);
    // 뜻이 나타나도 한자 자리가 움직이지 않게, 뜻 자리까지 넣어 가운데 맞춤
    let y = AREA_TOP + Math.max(0, (AREA_BOTTOM - AREA_TOP - L.height) / 2);
    g.textBaseline = 'top';

    // 한자
    g.fillStyle = C.ink;
    g.font = `500 ${L.z}px ${ZH}`;
    for (const line of L.zLines) {
      g.fillText(line.join(''), W / 2, y + L.z * 0.125);
      y += L.z * 1.25;
    }

    // 병음 (음절마다 성조 색)
    y += L.gapP;
    g.font = `500 ${L.p}px ${ZH}`;
    const space = g.measureText(' ').width;
    g.textAlign = 'left';
    L.pLines.forEach((line, i) => {
      const toks = L.pLines.cut && i === L.pLines.length - 1 ? withEllipsis(g, line, W - 100, ' ') : line;
      const lw = toks.reduce((t, s2, k) => t + g.measureText(s2).width + (k ? space : 0), 0);
      let x = (W - lw) / 2;
      for (const s2 of toks) {
        g.fillStyle = C.tone[toneOf(s2.replace(/…$/, ''))];
        g.fillText(s2, x, y + L.p * 0.15);
        x += g.measureText(s2).width + space;
      }
      y += L.p * 1.3;
    });
    g.textAlign = 'center';

    // 한국어 뜻 (읽기 시작하면 나타남, 그 전에는 자리 표시)
    if (L.kLines.length) {
      y += L.gapK;
      if (showMeaning || !withMeaning) {
        g.fillStyle = C.ink;
        g.font = `700 ${L.m}px ${KO}`;
        L.kLines.forEach((line, i) => {
          const toks = L.kLines.cut && i === L.kLines.length - 1 ? withEllipsis(g, line, W - 110, ' ') : line;
          g.fillText(toks.join(' '), W / 2, y + L.m * 0.17);
          y += L.m * 1.35;
        });
      } else {
        g.fillStyle = C.surface;
        g.fillRect(W / 2 - 90, y + L.m * 0.5, 180, 10);
      }
    }
    g.textBaseline = 'alphabetic';

    // 아래: 진행 막대 · 앱 이름
    g.fillStyle = C.surface;
    g.fillRect(60, H - 130, W - 120, 8);
    g.fillStyle = C.gold;
    g.fillRect(60, H - 130, ((W - 120) * (idx + 1)) / Math.max(1, total), 8);
    g.fillStyle = C.sub;
    g.font = `500 26px ${KO}`;
    g.fillText('병음 사전 · TSC', W / 2, H - 70);
  }

  /** 캔버스에 쓸 글꼴을 미리 받아 둠 (못 받으면 기기 글꼴로) */
  async function loadFonts(items, listName) {
    if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return;
    const zh = items.map((x) => x.t + (x.py || '')).join('');
    const ko = items.map((x) => x.ko || '').join('') + String(listName || '') + '병음 사전 · TSC 0123456789/';
    try {
      await Promise.race([
        Promise.all([
          document.fonts.load(`500 100px ${ZH}`, zh),
          document.fonts.load(`700 48px ${KO}`, ko),
          document.fonts.load(`500 30px ${KO}`, ko),
        ]),
        new Promise((r) => setTimeout(r, 6000)),
      ]);
    } catch {
      /* 기기 글꼴로 */
    }
  }

  function makeCanvas() {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    return cv;
  }

  /* ---------------- 빠른 길: WebCodecs ---------------- */

  const AVC_CODECS = ['avc1.42001f', 'avc1.4d001f', 'avc1.420028', 'avc1.4d0028', 'avc1.640028'];

  async function videoConfig() {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    for (const codec of AVC_CODECS) {
      const cfg = { codec, width: W, height: H, bitrate: 1_000_000, framerate: FPS, avc: { format: 'avc' } };
      try {
        const r = await VideoEncoder.isConfigSupported(cfg);
        if (r && r.supported) return cfg;
      } catch {
        /* 다음 후보 */
      }
    }
    return null;
  }

  async function encodeFast({ pcm, sampleRate, timeline, items, listName, withMeaning, config, onProgress, signal }) {
    const seconds = pcm.length / sampleRate;
    const audio = await VA.encodeAacFrames(pcm, sampleRate, (p) => onProgress && onProgress({ ...p, phase: 'encode-audio' }));
    const cv = makeCanvas();
    const g = cv.getContext('2d');
    const chunks = [];
    let avcC = null;
    let failure = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        const b = new Uint8Array(chunk.byteLength);
        chunk.copyTo(b);
        chunks.push({ data: b, key: chunk.type === 'key' });
        const d = meta && meta.decoderConfig && meta.decoderConfig.description;
        if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      },
      error: (e) => (failure = e),
    });
    enc.configure(config);
    const total = Math.max(1, Math.ceil(seconds * FPS));
    const step = Math.round(1e6 / FPS);
    let lastKey = '';
    let sinceKey = 0;
    for (let f = 0; f < total; f++) {
      if (signal && signal.aborted) {
        enc.close();
        throw new DOMException('취소했어요', 'AbortError');
      }
      if (failure) throw failure;
      const sc = sceneAt(timeline, f / FPS);
      const key = `${sc.idx}:${sc.showMeaning}`;
      if (key !== lastKey) drawScene(g, { item: items[sc.idx], idx: sc.idx, total: items.length, listName, showMeaning: sc.showMeaning, withMeaning });
      const frame = new VideoFrame(cv, { timestamp: f * step, duration: step });
      // 장면이 바뀔 때·10초마다 처음부터 그리는 프레임(키프레임) → 앞뒤로 넘기기 좋게
      const keyFrame = key !== lastKey || sinceKey >= FPS * 10;
      enc.encode(frame, { keyFrame });
      frame.close();
      sinceKey = keyFrame ? 1 : sinceKey + 1;
      lastKey = key;
      if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
      if (onProgress && f % FPS === 0) onProgress({ done: f, total, phase: 'encode-video' });
    }
    await enc.flush();
    enc.close();
    if (failure) throw failure;
    if (!avcC || !chunks.length) throw new Error('영상을 만들지 못했어요');
    const frames = chunks.map((c) => ({ data: c.data, key: c.key, duration: Math.round(1000 / FPS) }));
    frames[0].key = true;
    const bytes = VA.muxMp4({ audio: { frames: audio.frames, asc: audio.asc, sampleRate, channels: 1 }, video: { frames, width: W, height: H, avcC } });
    return { blob: new Blob([bytes], { type: 'video/mp4' }), ext: 'mp4', method: 'webcodecs' };
  }

  /* ---------------- 대안: 실제 길이만큼 녹화 ---------------- */

  function recorderVideoMime() {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
    return (
      ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(
        (m) => MediaRecorder.isTypeSupported(m),
      ) || ''
    );
  }

  function recordRealtime({ pcm, sampleRate, timeline, items, listName, withMeaning, ctx, onProgress, signal }) {
    return new Promise((resolve, reject) => {
      const abortErr = () => new DOMException('취소했어요', 'AbortError');
      if (signal && signal.aborted) return reject(abortErr()); // 글꼴·코덱을 확인하는 사이 취소함
      const mime = recorderVideoMime();
      if (!mime || !ctx) return reject(new Error('이 브라우저에서는 영상을 만들 수 없어요'));
      const cv = makeCanvas();
      const g = cv.getContext('2d');
      let lastKey = '';
      const paint = (t) => {
        const sc = sceneAt(timeline, t);
        const key = `${sc.idx}:${sc.showMeaning}`;
        if (key === lastKey) return;
        lastKey = key;
        drawScene(g, { item: items[sc.idx], idx: sc.idx, total: items.length, listName, showMeaning: sc.showMeaning, withMeaning });
      };
      paint(0);
      const vStream = cv.captureStream(FPS);
      const buf = ctx.createBuffer(1, pcm.length, sampleRate);
      buf.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      const stream = new MediaStream([...vStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      const parts = [];
      const seconds = pcm.length / sampleRate;
      let rec;
      let timer = 0;
      let settled = false;
      // 끝낼 때 한 번만: 타이머·소리·화면 트랙 정리
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        try {
          src.stop();
        } catch {
          /* 아직 시작 전 */
        }
        stream.getTracks().forEach((t) => t.stop());
        if (signal) signal.removeEventListener('abort', onAbort);
        fn(value);
      };
      const onAbort = () => (rec && rec.state !== 'inactive' ? rec.stop() : finish(reject, abortErr()));
      try {
        rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_200_000 });
      } catch (err) {
        return finish(reject, err);
      }
      rec.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
      rec.onstop = () => {
        if (signal && signal.aborted) return finish(reject, abortErr());
        const type = mime.split(';')[0];
        finish(resolve, { blob: new Blob(parts, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm', method: 'recorder' });
      };
      rec.onerror = (e) => finish(reject, e.error || new Error('녹화하지 못했어요'));
      src.onended = () => setTimeout(() => rec.state !== 'inactive' && rec.stop(), 300);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      ctx.resume().then(() => {
        if (settled) return;
        if (signal && signal.aborted) return finish(reject, abortErr());
        rec.start(1000);
        src.start();
        const t0 = ctx.currentTime;
        timer = setInterval(() => {
          const t = ctx.currentTime - t0;
          paint(t);
          if (onProgress) onProgress({ done: t, total: seconds, phase: 'record' });
        }, 100);
      }, (err) => finish(reject, err));
    });
  }

  /**
   * 영상 만들기 → { blob, ext, method }
   * pcm·timeline: VocabAudio.render 결과, items: 읽은 항목들, ctx: (대안용) 버튼을 누를 때 만든 AudioContext
   */
  async function encodeVideo({ pcm, sampleRate, timeline, items, listName, withMeaning = true, ctx, onProgress, signal }) {
    await loadFonts(items, listName);
    const config = await videoConfig();
    if (config && (await VA.aacSupported(sampleRate))) {
      try {
        return await encodeFast({ pcm, sampleRate, timeline, items, listName, withMeaning, config, onProgress, signal });
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        console.warn('WebCodecs 영상 만들기 실패, 녹화로 시도:', err);
      }
    }
    return recordRealtime({ pcm, sampleRate, timeline, items, listName, withMeaning, ctx, onProgress, signal });
  }

  async function supported() {
    if (typeof document === 'undefined') return false;
    return !!((await videoConfig()) || recorderVideoMime());
  }

  return { W, H, FPS, sceneAt, layout, drawScene, encodeVideo, supported };
});
