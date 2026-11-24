'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const VA = require('../docs/lib/vocab-audio.js');

/** MP4 상자 목록 [{ type, start, size }] (자식까지 재귀) */
function boxes(bytes, start = 0, end = bytes.length, out = []) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);
  let p = start;
  while (p + 8 <= end) {
    const size = dv.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    assert.ok(size >= 8 && p + size <= end, `box ${type} at ${p} has a valid size`);
    out.push({ type, start: p, size });
    if (containers.has(type)) boxes(bytes, p + 8, p + size, out);
    p += size;
  }
  assert.equal(p, end, 'boxes exactly fill their parent');
  return out;
}

test('splitText keeps short text and splits long text at punctuation within the limit', () => {
  assert.deepEqual(VA.splitText('  我喜欢 你  '), ['我喜欢 你']);
  assert.deepEqual(VA.splitText(''), []);
  const long = '今天天气很好，我们去公园散步吧。'.repeat(10);
  const parts = VA.splitText(long, 40);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok([...p].length <= 40, p);
  assert.equal(parts.join(''), long);
  const noPunct = '中'.repeat(95);
  assert.deepEqual(VA.splitText(noPunct, 40).map((p) => p.length), [40, 40, 15]);
});

test('shortMeaning drops brackets and keeps the first three meanings', () => {
  assert.equal(VA.shortMeaning('좋아하다(동사), 마음에 들다; 호감을 갖다, 사랑하다'), '좋아하다, 마음에 들다, 호감을 갖다');
  assert.equal(VA.shortMeaning(''), '');
  assert.ok([...VA.shortMeaning('가'.repeat(80))].length <= 40);
});

test('plan reads Chinese, then the Korean meaning, with a 2-second gap between items', () => {
  const steps = VA.plan([{ t: '喜欢', ko: '좋아하다' }, { t: '朋友', ko: '친구' }, { t: '东西', ko: '' }]);
  assert.deepEqual(
    steps.map((s) => [s.item, s.tl, s.text, s.gapAfter]),
    [
      [0, 'zh-CN', '喜欢', 0.6],
      [0, 'ko', '좋아하다', 2],
      [1, 'zh-CN', '朋友', 0.6],
      [1, 'ko', '친구', 2],
      [2, 'zh-CN', '东西', 0],
    ],
  );
  assert.deepEqual(VA.plan([{ t: '你好', ko: '안녕' }], { withMeaning: false }).map((s) => s.tl), ['zh-CN']);
});

test('muxAacMp4 writes a well-formed MP4 whose stco points at the AAC data', () => {
  const frames = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6, 7, 8, 9])];
  const mp4 = VA.muxAacMp4(frames, { sampleRate: 44100, channels: 1 });
  const list = boxes(mp4);
  assert.deepEqual(list.filter((b) => ['ftyp', 'moov', 'mdat'].includes(b.type)).map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  for (const t of ['mvhd', 'trak', 'tkhd', 'mdia', 'mdhd', 'hdlr', 'minf', 'smhd', 'dinf', 'stbl', 'stsd', 'stts', 'stsc', 'stsz', 'stco']) {
    assert.ok(list.some((b) => b.type === t), `has ${t}`);
  }
  const dv = new DataView(mp4.buffer);
  const stco = list.find((b) => b.type === 'stco');
  const mdat = list.find((b) => b.type === 'mdat');
  assert.equal(dv.getUint32(stco.start + 16), mdat.start + 8, 'chunk offset = mdat payload');
  assert.deepEqual([...mp4.subarray(mdat.start + 8, mdat.start + mdat.size)], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const stsz = list.find((b) => b.type === 'stsz');
  assert.equal(dv.getUint32(stsz.start + 16), 3, 'sample count');
  assert.deepEqual([0, 1, 2].map((i) => dv.getUint32(stsz.start + 20 + i * 4)), [3, 2, 4]);
  const mdhd = list.find((b) => b.type === 'mdhd');
  assert.equal(dv.getUint32(mdhd.start + 20), 44100, 'timescale');
  assert.equal(dv.getUint32(mdhd.start + 24), 3 * 1024, 'duration in samples');
  const hdlr = list.find((b) => b.type === 'hdlr');
  assert.equal(String.fromCharCode(...mp4.subarray(hdlr.start + 16, hdlr.start + 20)), 'soun');
  // AAC-LC 44.1kHz mono 설정값 (0x12 0x08) 이 esds 안에 들어 있어야 함
  const hex = Buffer.from(mp4).toString('hex');
  assert.ok(hex.includes('05021208'), 'esds carries AudioSpecificConfig 1208');
});

test('audioSpecificConfig matches the standard AAC-LC values', () => {
  assert.deepEqual([...VA.audioSpecificConfig(44100, 1)], [0x12, 0x08]);
  assert.deepEqual([...VA.audioSpecificConfig(48000, 2)], [0x11, 0x90]);
});

test('encodeWav writes a 16-bit mono WAV header', async () => {
  const blob = VA.encodeWav(new Float32Array([0, 1, -1, 0.5]), 44100);
  const buf = new Uint8Array(await blob.arrayBuffer());
  assert.equal(buf.length, 44 + 8);
  assert.equal(Buffer.from(buf.subarray(0, 4)).toString(), 'RIFF');
  assert.equal(Buffer.from(buf.subarray(8, 12)).toString(), 'WAVE');
  const dv = new DataView(buf.buffer);
  assert.equal(dv.getUint32(24, true), 44100);
  assert.equal(dv.getInt16(46, true), 0x7fff);
  assert.equal(dv.getInt16(48, true), -0x7fff);
});

test('trimSilence cuts leading and trailing silence but keeps a 20ms margin', () => {
  const sr = 1000;
  const s = new Float32Array(1000);
  for (let i = 300; i < 600; i++) s[i] = 0.5;
  const t = VA.trimSilence(s, sr);
  assert.equal(t.length, 300 + 2 * 20);
  assert.equal(VA.trimSilence(new Float32Array(50), sr).length, 0);
});
