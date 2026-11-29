/**
 * 단어장 소리 파일 만들기 — 브라우저(전역 VocabAudio)와 Node(require, 시험용) 양쪽에서 동작
 *
 *  단어장 항목들을 [중국어 → (0.6초) → 한국어 뜻 → (2초)] 순서로 이어 붙여 하나의 MP4(AAC 소리) 파일로 만든다.
 *  - 음성: 중계 서버 GET /tts (Google 번역 음성 MP3 를 CORS 와 함께 받아 옴)
 *  - 이어 붙이기: Web Audio 로 MP3 를 풀어(decodeAudioData) 한 줄의 소리(PCM)로 합침
 *  - MP4 만들기: WebCodecs AudioEncoder(AAC) + 아래의 작은 MP4 작성기 (빠름, 재생 없이 바로 만듦)
 *      → 안 되면 MediaRecorder('audio/mp4') 로 실제 길이만큼 녹음 → 그것도 안 되면 WAV 파일
 *  사진·글자는 이 기기 밖으로 보내지 않고, 음성으로 바꿀 글자만 중계 서버로 보낸다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VocabAudio = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SAMPLE_RATE = 44100;
  const AAC_FRAME = 1024; // AAC-LC 한 덩어리의 샘플 수
  const TTS_MAX = 100; // 한 번에 음성으로 바꿀 최대 글자 수 (서버 한도 200 보다 넉넉히 작게)

  /* ---------------- 글자 나누기 ---------------- */

  /** 긴 글을 문장부호 기준으로 max 글자 이하 조각으로 나눔 (부호가 없으면 그냥 자름) */
  function splitText(text, max = TTS_MAX) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    if ([...s].length <= max) return [s];
    const parts = s.match(/[^。！？!?；;，,、.]+[。！？!?；;，,、.]*/g) || [s];
    const out = [];
    let cur = '';
    for (const p of parts) {
      if ([...cur + p].length <= max) {
        cur += p;
        continue;
      }
      if (cur) out.push(cur.trim());
      cur = '';
      const chars = [...p];
      for (let i = 0; i < chars.length; i += max) {
        const piece = chars.slice(i, i + max).join('');
        if ([...piece].length === max) out.push(piece.trim());
        else cur = piece;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }

  /** 한국어 뜻을 읽기 좋게 줄임: 괄호 설명을 빼고, 앞의 뜻 3개·40자까지 */
  function shortMeaning(ko) {
    let s = String(ko || '')
      .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const parts = s.split(/\s*[,;·/]\s*/).filter(Boolean).slice(0, 3);
    s = parts.join(', ');
    if ([...s].length > 40) s = [...s].slice(0, 40).join('');
    return s;
  }

  /** 단어장 항목 → 읽을 조각 목록 [{ tl, text, gapAfter(초) }] */
  function plan(items, { gap = 2, innerGap = 0.6, withMeaning = true } = {}) {
    const steps = [];
    items.forEach((it, idx) => {
      const last = idx === items.length - 1;
      const zh = splitText(it.t);
      const ko = withMeaning ? splitText(shortMeaning(it.ko), TTS_MAX) : [];
      zh.forEach((text, i) => steps.push({ item: idx, tl: 'zh-CN', text, gapAfter: i < zh.length - 1 ? 0.25 : ko.length ? innerGap : last ? 0 : gap }));
      ko.forEach((text, i) => steps.push({ item: idx, tl: 'ko', text, gapAfter: i < ko.length - 1 ? 0.25 : last ? 0 : gap }));
    });
    return steps;
  }

  /* ---------------- 소리 받기·합치기 (브라우저) ---------------- */

  async function fetchClip(relay, tl, text, signal) {
    const res = await fetch(`${relay}/tts?${new URLSearchParams({ tl, q: text })}`, { signal });
    if (!res.ok) {
      let code = '';
      try {
        code = (await res.json()).code || '';
      } catch {
        /* noop */
      }
      throw new Error(`음성을 받지 못했어요 (${res.status}${code ? ' ' + code : ''})`);
    }
    return res.arrayBuffer();
  }

  function decodeMp3(buf) {
    const Ctx = self.OfflineAudioContext || self.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 1, SAMPLE_RATE);
    return new Promise((resolve, reject) => {
      // Safari 옛 버전은 콜백 방식만 지원
      const p = ctx.decodeAudioData(buf, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
  }

  /** 여러 채널이면 섞어서 한 채널로 */
  function mono(audioBuffer) {
    if (audioBuffer.numberOfChannels === 1) return audioBuffer.getChannelData(0);
    const out = new Float32Array(audioBuffer.length);
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const d = audioBuffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) out[i] += d[i] / audioBuffer.numberOfChannels;
    }
    return out;
  }

  /** 음성 앞뒤의 무음을 잘라 냄 (간격을 정확히 맞추려고). 소리 시작·끝에 20ms 여유를 남김 */
  function trimSilence(samples, sampleRate = SAMPLE_RATE, threshold = 0.004) {
    const margin = Math.round(0.02 * sampleRate);
    let a = 0;
    let b = samples.length - 1;
    while (a < samples.length && Math.abs(samples[a]) < threshold) a++;
    while (b > a && Math.abs(samples[b]) < threshold) b--;
    if (a >= b) return samples.subarray(0, 0);
    return samples.subarray(Math.max(0, a - margin), Math.min(samples.length, b + 1 + margin));
  }

  /**
   * 단어장 → 한 줄의 소리(Float32Array, 44.1kHz 모노)
   * onProgress({ done, total, phase })
   */
  async function render(items, { relay, gap = 2, innerGap = 0.6, withMeaning = true, onProgress, signal, concurrency = 4 } = {}) {
    const steps = plan(items, { gap, innerGap, withMeaning });
    if (!steps.length) throw new Error('단어장이 비어 있어요');
    const clips = new Array(steps.length);
    let done = 0;
    let next = 0;
    const worker = async () => {
      while (next < steps.length) {
        const i = next++;
        if (signal && signal.aborted) throw new DOMException('취소했어요', 'AbortError');
        const buf = await fetchClip(relay, steps[i].tl, steps[i].text, signal);
        clips[i] = trimSilence(mono(await decodeMp3(buf)));
        done++;
        if (onProgress) onProgress({ done, total: steps.length, phase: 'fetch' });
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, steps.length) }, worker));
    const lead = Math.round(0.3 * SAMPLE_RATE); // 맨 앞 짧은 여유
    let total = lead;
    steps.forEach((s, i) => (total += clips[i].length + Math.round(s.gapAfter * SAMPLE_RATE)));
    const pcm = new Float32Array(total + Math.round(0.5 * SAMPLE_RATE));
    let pos = lead;
    const marks = []; // 항목별 시작 시각(초) — 화면에서 지금 읽는 단어 표시용
    steps.forEach((s, i) => {
      if (!marks[s.item]) marks[s.item] = pos / SAMPLE_RATE;
      pcm.set(clips[i], pos);
      pos += clips[i].length + Math.round(s.gapAfter * SAMPLE_RATE);
    });
    return { pcm, sampleRate: SAMPLE_RATE, seconds: pcm.length / SAMPLE_RATE, marks };
  }

  /* ---------------- MP4 (AAC) 작성기 ---------------- */

  const enc = new TextEncoder();
  function concat(parts) {
    const len = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  const u8 = (...a) => new Uint8Array(a);
  function u16(n) {
    return u8((n >>> 8) & 255, n & 255);
  }
  function u24(n) {
    return u8((n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  }
  function u32(n) {
    return u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  }
  const zeros = (n) => new Uint8Array(n);
  function box(type, ...parts) {
    const body = concat(parts);
    return concat([u32(8 + body.length), enc.encode(type), body]);
  }
  function fullBox(type, version, flags, ...parts) {
    return box(type, u8(version), u24(flags), ...parts);
  }
  const MATRIX = concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

  /** AAC-LC AudioSpecificConfig 2바이트 (인코더가 설명을 안 줄 때) */
  function audioSpecificConfig(sampleRate, channels) {
    const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    const idx = Math.max(0, rates.indexOf(sampleRate));
    const v = (2 << 11) | (idx << 7) | (channels << 3);
    return u8((v >>> 8) & 255, v & 255);
  }

  function esds(asc, bitrate) {
    const dsi = concat([u8(0x05, asc.length), asc]);
    const dcdBody = concat([u8(0x40, 0x15), u24(0), u32(bitrate), u32(bitrate), dsi]);
    const dcd = concat([u8(0x04, dcdBody.length), dcdBody]);
    const sl = u8(0x06, 0x01, 0x02);
    const esBody = concat([u16(1), u8(0), dcd, sl]);
    return fullBox('esds', 0, 0, u8(0x03, esBody.length), esBody);
  }

  /**
   * AAC 덩어리들(raw, ADTS 머리 없음) → MP4 파일 바이트
   * frames: Uint8Array[] (덩어리마다 1024 샘플), asc: AudioSpecificConfig
   */
  function muxAacMp4(frames, { sampleRate = SAMPLE_RATE, channels = 1, asc, bitrate = 96000 } = {}) {
    asc = asc && asc.length ? asc : audioSpecificConfig(sampleRate, channels);
    const n = frames.length;
    const samples = n * AAC_FRAME;
    const ms = Math.round((samples / sampleRate) * 1000);
    const ftyp = box('ftyp', enc.encode('mp42'), u32(0), enc.encode('mp42'), enc.encode('isom'), enc.encode('M4A '));

    const moovFor = (dataOffset) => {
      const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(ms), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2));
      const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(ms), zeros(8), u16(0), u16(0), u16(0x100), u16(0), MATRIX, u32(0), u32(0));
      const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(sampleRate), u32(samples), u16(0x55c4), u16(0));
      const hdlr = fullBox('hdlr', 0, 0, u32(0), enc.encode('soun'), zeros(12), enc.encode('SoundHandler\0'));
      const smhd = fullBox('smhd', 0, 0, u16(0), u16(0));
      const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
      const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(channels), u16(16), u16(0), u16(0), u32(sampleRate * 65536), esds(asc, bitrate));
      const stsd = fullBox('stsd', 0, 0, u32(1), mp4a);
      const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(AAC_FRAME));
      const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
      const stsz = fullBox('stsz', 0, 0, u32(0), u32(n), ...frames.map((f) => u32(f.length)));
      const stco = fullBox('stco', 0, 0, u32(1), u32(dataOffset));
      const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
      const minf = box('minf', smhd, dinf, stbl);
      const mdia = box('mdia', mdhd, hdlr, minf);
      const trak = box('trak', tkhd, mdia);
      return box('moov', mvhd, trak);
    };
    const moovSize = moovFor(0).length;
    const moov = moovFor(ftyp.length + moovSize + 8);
    const mdat = box('mdat', ...frames);
    return concat([ftyp, moov, mdat]);
  }

  /** ADTS 머리가 붙어 나오면 떼어 냄 */
  function stripAdts(b) {
    if (b.length > 7 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return b.subarray(b[1] & 1 ? 7 : 9);
    return b;
  }

  async function aacSupported(sampleRate = SAMPLE_RATE) {
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
    try {
      const r = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: 1, bitrate: 96000 });
      return !!r.supported;
    } catch {
      return false;
    }
  }

  /** WebCodecs 로 AAC 인코딩 → MP4 */
  async function encodeWebCodecs(pcm, sampleRate, onProgress) {
    const frames = [];
    let asc = null;
    let failure = null;
    const encoder = new AudioEncoder({
      output: (chunk, meta) => {
        const b = new Uint8Array(chunk.byteLength);
        chunk.copyTo(b);
        frames.push(stripAdts(b).slice());
        const d = meta && meta.decoderConfig && meta.decoderConfig.description;
        if (d && !asc) asc = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      },
      error: (e) => (failure = e),
    });
    encoder.configure({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: 1, bitrate: 96000 });
    const STEP = 4096;
    for (let i = 0; i < pcm.length; i += STEP) {
      if (failure) throw failure;
      const slice = pcm.subarray(i, Math.min(i + STEP, pcm.length));
      encoder.encode(
        new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: slice.length, numberOfChannels: 1, timestamp: Math.round((i / sampleRate) * 1e6), data: slice }),
      );
      if (encoder.encodeQueueSize > 32) await new Promise((r) => setTimeout(r, 0));
      if (onProgress && i % (STEP * 64) === 0) onProgress({ done: i, total: pcm.length, phase: 'encode' });
    }
    await encoder.flush();
    encoder.close();
    if (failure) throw failure;
    if (!frames.length) throw new Error('음성 파일을 만들지 못했어요');
    return new Blob([muxAacMp4(frames, { sampleRate, channels: 1, asc })], { type: 'audio/mp4' });
  }

  /** MediaRecorder 로 실제 길이만큼 재생하며 녹음 (소리는 스피커로 내보내지 않음) */
  function recordRealtime(pcm, sampleRate, { ctx, mimeType, onProgress, signal }) {
    return new Promise((resolve, reject) => {
      const buf = ctx.createBuffer(1, pcm.length, sampleRate);
      buf.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      const rec = new MediaRecorder(dest.stream, { mimeType });
      const parts = [];
      rec.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
      rec.onstop = () => {
        clearInterval(timer);
        if (signal && signal.aborted) reject(new DOMException('취소했어요', 'AbortError'));
        else resolve(new Blob(parts, { type: mimeType.split(';')[0] }));
      };
      rec.onerror = (e) => reject(e.error || new Error('녹음하지 못했어요'));
      const t0 = ctx.currentTime;
      const seconds = pcm.length / sampleRate;
      const timer = setInterval(() => onProgress && onProgress({ done: ctx.currentTime - t0, total: seconds, phase: 'record' }), 500);
      src.onended = () => setTimeout(() => rec.state !== 'inactive' && rec.stop(), 200);
      if (signal) signal.addEventListener('abort', () => { try { src.stop(); } catch { /* noop */ } if (rec.state !== 'inactive') rec.stop(); }, { once: true });
      ctx.resume().then(() => {
        rec.start(1000);
        src.start();
      }, reject);
    });
  }

  /** 16비트 WAV (마지막 대안) */
  function encodeWav(pcm, sampleRate) {
    const data = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (o, s) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF');
    data.setUint32(4, 36 + pcm.length * 2, true);
    w(8, 'WAVE');
    w(12, 'fmt ');
    data.setUint32(16, 16, true);
    data.setUint16(20, 1, true);
    data.setUint16(22, 1, true);
    data.setUint32(24, sampleRate, true);
    data.setUint32(28, sampleRate * 2, true);
    data.setUint16(32, 2, true);
    data.setUint16(34, 16, true);
    w(36, 'data');
    data.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return new Blob([data.buffer], { type: 'audio/wav' });
  }

  function recorderMime() {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return null;
    return ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || null;
  }

  /**
   * 소리 → 파일. { blob, ext, method }
   *  ctx: 사용자가 버튼을 누른 순간 만든 AudioContext (녹음 대안이 iOS 에서 막히지 않게)
   */
  async function encode(pcm, sampleRate, { ctx, onProgress, signal } = {}) {
    if (await aacSupported(sampleRate)) {
      try {
        return { blob: await encodeWebCodecs(pcm, sampleRate, onProgress), ext: 'mp4', method: 'webcodecs' };
      } catch (err) {
        console.warn('AAC 인코딩 실패, 다른 방법 시도:', err);
      }
    }
    const mimeType = recorderMime();
    if (mimeType && ctx) {
      return { blob: await recordRealtime(pcm, sampleRate, { ctx, mimeType, onProgress, signal }), ext: 'mp4', method: 'recorder' };
    }
    return { blob: encodeWav(pcm, sampleRate), ext: 'wav', method: 'wav' };
  }

  return { SAMPLE_RATE, splitText, shortMeaning, plan, trimSilence, render, encode, muxAacMp4, audioSpecificConfig, encodeWav, aacSupported, recorderMime };
});
