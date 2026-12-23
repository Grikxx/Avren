// Lightweight pure-TS client-side audio feature analyzer (zero WASM bloat).
// Extracts RMS loudness (dBFS approx), normalized energy, estimated BPM,
// and safe dead-air intro/outro trim cues from an AudioBuffer or Blob.
export type ExtractedFeatures = {
  loudness: number; // approx dBFS
  energy: number;   // 0..1
  bpm?: number;
  introEnd: number;
  outroStart: number;
};

export function analyzePcm(
  samples: Float32Array,
  sampleRate: number,
  duration: number,
): ExtractedFeatures {
  if (!samples.length || sampleRate <= 0) {
    return { loudness: -14, energy: 0.5, introEnd: 0, outroStart: duration };
  }
  // 1. RMS loudness & energy (sample up to first 90s for fast analysis)
  const maxSamples = Math.min(samples.length, sampleRate * 90);
  let sumSq = 0;
  for (let i = 0; i < maxSamples; i++) {
    const s = samples[i]!;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / maxSamples);
  const loudness = rms > 1e-6 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
  const energy = Math.max(0, Math.min(1, (rms - 0.02) / 0.25));

  // 2. Dead-air intro/outro trim points (threshold = -45 dBFS)
  const silence = 0.0056;
  const step = Math.max(1, Math.floor(sampleRate * 0.05));
  let introEnd = 0;
  for (let i = 0; i < samples.length; i += step) {
    if (Math.abs(samples[i]!) > silence) {
      introEnd = Math.max(0, i / sampleRate - 0.15);
      break;
    }
  }
  let outroStart = duration;
  for (let i = samples.length - 1; i >= 0; i -= step) {
    if (Math.abs(samples[i]!) > silence) {
      outroStart = Math.min(duration, i / sampleRate + 0.35);
      break;
    }
  }

  // 3. Fast onset-envelope autocorrelation BPM estimator (70–180 BPM)
  const hop = Math.max(1, Math.floor(sampleRate * 0.02)); // 50 Hz envelope
  const envLen = Math.floor(maxSamples / hop);
  let bpm: number | undefined;
  if (envLen >= 250) {
    const env = new Float32Array(envLen);
    let prev = 0;
    for (let i = 0; i < envLen; i++) {
      let frame = 0;
      const start = i * hop;
      const end = Math.min(maxSamples, start + hop);
      for (let j = start; j < end; j++) frame += Math.abs(samples[j]!);
      frame /= Math.max(1, end - start);
      env[i] = Math.max(0, frame - prev);
      prev = frame;
    }
    const envRate = sampleRate / hop;
    const minLag = Math.max(1, Math.floor((envRate * 60) / 180));
    const maxLag = Math.min(envLen - 1, Math.ceil((envRate * 60) / 70));
    let bestLag = 0;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < envLen - lag; i++) corr += env[i]! * env[i + lag]!;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestLag > 0 && bestCorr > 0) {
      bpm = Math.round(((envRate * 60) / bestLag) * 10) / 10;
    }
  }

  return { loudness, energy, bpm, introEnd, outroStart };
}

export function replayGainMultiplier(loudnessDb?: number, targetDb = -14): number {
  if (loudnessDb == null || !Number.isFinite(loudnessDb)) return 1;
  const delta = targetDb - loudnessDb;
  return Math.max(0.35, Math.min(1.8, Math.pow(10, delta / 20)));
}
