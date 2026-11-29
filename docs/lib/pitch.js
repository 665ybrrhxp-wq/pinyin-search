/**
 * 음 높이(성조) 흐름 찾기 — 브라우저(전역 Pitch)와 Node(require, 시험용) 양쪽에서 동작
 *  - pitchTrack(samples, sampleRate): 10ms 마다 기본 주파수(Hz, 소리가 없거나 무성음이면 0) — YIN 방식
 *  - contour(hz): 말하는 사람의 보통 높이(중앙값)를 0 으로 한 반음 단위 흐름. 앞뒤 무음은 잘라 냄
 * 따라 말하기 화면에서 원어민·내 목소리의 높낮이 모양을 겹쳐 보는 참고용이며, 점수를 매기지 않는다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pitch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TARGET_SR = 16000;

  /** 16kHz 로 줄임 (구간 평균 — 말소리 높이를 찾기에는 충분) */
  function downsample(x, sr, target = TARGET_SR) {
    if (sr <= target * 1.05) return { x, sr };
    const ratio = sr / target;
    const n = Math.floor(x.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio);
      const b = Math.min(x.length, Math.floor((i + 1) * ratio));
      let s = 0;
      for (let k = a; k < b; k++) s += x[k];
      out[i] = s / Math.max(1, b - a);
    }
    return { x: out, sr: sr / ratio };
  }

  /**
   * YIN: 한 구간(32ms)을 조금씩 밀어 가며 자기 자신과 가장 비슷해지는 간격(주기)을 찾음
   * 반환 { hz: number[], hop(초) }
   */
  // 창이 길면 4성처럼 빨리 내려가는 높이를 놓쳐서 20ms, 기준은 조금 너그럽게 (튀는 값은 contour 에서 다듬음)
  function pitchTrack(samples, sampleRate, { min = 75, max = 500, hop = 0.01, win = 0.02, threshold = 0.25, fallback = 0.45 } = {}) {
    const { x, sr } = downsample(samples, sampleRate);
    const W = Math.round(win * sr);
    const H = Math.max(1, Math.round(hop * sr));
    const minLag = Math.max(2, Math.floor(sr / max));
    const maxLag = Math.ceil(sr / min);
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    const gate = Math.max(0.005, peak * 0.06); // 이보다 작은 소리는 쉼으로 봄
    const d = new Float64Array(maxLag + 1);
    const cm = new Float64Array(maxLag + 1);
    const hz = [];
    for (let start = 0; start + W + maxLag <= x.length; start += H) {
      let e = 0;
      for (let i = 0; i < W; i++) e += x[start + i] * x[start + i];
      if (Math.sqrt(e / W) < gate) {
        hz.push(0);
        continue;
      }
      for (let tau = 1; tau <= maxLag; tau++) {
        let s = 0;
        for (let i = 0; i < W; i++) {
          const v = x[start + i] - x[start + i + tau];
          s += v * v;
        }
        d[tau] = s;
      }
      // 누적 평균으로 나눈 차이 — 처음으로 threshold 아래로 내려간 골짜기의 바닥이 주기
      let run = 0;
      cm[0] = 1;
      for (let tau = 1; tau <= maxLag; tau++) {
        run += d[tau];
        cm[tau] = run ? (d[tau] * tau) / run : 1;
      }
      let best = -1;
      let low = minLag;
      for (let tau = minLag; tau <= maxLag; tau++) {
        if (cm[tau] < cm[low]) low = tau;
        if (cm[tau] < threshold) {
          while (tau + 1 <= maxLag && cm[tau + 1] < cm[tau]) tau++;
          best = tau;
          break;
        }
      }
      // 기준 아래로 내려간 곳이 없으면 가장 낮은 골짜기 (너무 높으면 무성음으로)
      if (best < 0 && cm[low] < fallback) best = low;
      if (best < 0) {
        hz.push(0);
        continue;
      }
      // 골짜기 바닥을 포물선으로 다듬음
      let t = best;
      if (best > 1 && best < maxLag) {
        const a = cm[best - 1];
        const b = cm[best];
        const c = cm[best + 1];
        const den = a - 2 * b + c;
        if (den > 0) t = best + (a - c) / (2 * den);
      }
      hz.push(sr / t);
    }
    return { hz, hop };
  }

  /**
   * 높낮이 흐름(반음) — 짧은 끊김(60ms 이하)은 이어 붙이고, 3칸보다 짧은 유성음 조각은 지우고,
   * 5칸 중앙값으로 튀는 값을 누름. 반환 { st: (number|null)[], ref(Hz) }
   */
  function contour(hz, { bridge = 6 } = {}) {
    const v = hz.slice();
    // 짧은 끊김 잇기 (로그 눈금에서 곧게)
    for (let i = 0; i < v.length; i++) {
      if (v[i] || !i || !v[i - 1]) continue;
      let j = i;
      while (j < v.length && !v[j]) j++;
      if (j < v.length && j - i <= bridge) {
        const a = Math.log(v[i - 1]);
        const b = Math.log(v[j]);
        for (let k = i; k < j; k++) v[k] = Math.exp(a + ((b - a) * (k - i + 1)) / (j - i + 1));
      }
      i = j;
    }
    // 짧은 조각 지우기
    for (let i = 0; i < v.length; ) {
      if (!v[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < v.length && v[j]) j++;
      if (j - i < 3) for (let k = i; k < j; k++) v[k] = 0;
      i = j;
    }
    const sm = v.map((x, i) => {
      if (!x) return 0;
      const w = v
        .slice(Math.max(0, i - 2), i + 3)
        .filter(Boolean)
        .sort((p, q) => p - q);
      return w[w.length >> 1];
    });
    const voiced = sm.filter(Boolean).sort((p, q) => p - q);
    if (voiced.length < 3) return { st: [], ref: 0 };
    const ref = voiced[voiced.length >> 1];
    let a = sm.findIndex(Boolean);
    let b = sm.length - 1;
    while (b > a && !sm[b]) b--;
    const st = sm.slice(a, b + 1).map((x) => (x ? 12 * Math.log2(x / ref) : null));
    return { st, ref };
  }

  return { downsample, pitchTrack, contour };
});
