'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../docs/lib/pitch.js');

const SR = 44100;
/** 기본음 + 배음 몇 개 (목소리처럼) */
function voice(freqAt, seconds, sr = SR) {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * freqAt(i / sr)) / sr;
    out[i] = 0.5 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase);
  }
  return out;
}
const median = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];

test('pitchTrack finds a steady 200 Hz voice', () => {
  const { hz, hop } = P.pitchTrack(voice(() => 200, 0.6), SR);
  assert.equal(hop, 0.01);
  const voiced = hz.filter(Boolean);
  assert.ok(voiced.length > hz.length * 0.8, 'mostly voiced');
  assert.ok(Math.abs(median(voiced) - 200) < 3, `median ${median(voiced)}`);
});

test('pitchTrack marks silence as 0', () => {
  const x = new Float32Array(SR * 0.6);
  x.set(voice(() => 180, 0.3), SR * 0.15);
  const { hz } = P.pitchTrack(x, SR);
  assert.equal(hz[0], 0);
  assert.equal(hz[hz.length - 1], 0);
  assert.ok(hz.some((v) => Math.abs(v - 180) < 4));
});

test('contour follows a rising (2nd-tone-like) glide and is centred on the speaker median', () => {
  const rise = voice((t) => 150 + (t / 0.5) * 100, 0.5); // 150 → 250 Hz
  const { st, ref } = P.contour(P.pitchTrack(rise, SR).hz);
  assert.ok(ref > 170 && ref < 230, `ref ${ref}`);
  const vals = st.filter((v) => v != null);
  assert.ok(vals[vals.length - 1] - vals[0] > 6, 'rises by more than 6 semitones');
  assert.ok(Math.abs(median(vals)) < 0.5, 'centred near 0');
});

test('contour drops isolated blips, bridges short gaps and handles empty input', () => {
  const far = [0, 210, 0, 0, 0, 0, 0, 0, 0, 200, 201, 199, 202, 0];
  assert.equal(P.contour(far).st.length, 4, 'a lone one-frame blip far from the voice is removed and edges trimmed');
  const gap = P.contour([200, 0, 0, 220]).st;
  assert.equal(gap.length, 4);
  assert.ok(gap.every((v) => v != null), 'a 20 ms gap inside a syllable is bridged');
  assert.ok(gap[0] < gap[3]);
  assert.deepEqual(P.contour([0, 0, 0]), { st: [], ref: 0 });
});
