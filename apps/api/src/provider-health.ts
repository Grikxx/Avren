export type ProviderId = "saavn" | "piped" | "youtube" | "innertube" | "musicbrainz" | "listenbrainz";

type HealthState = {
  okCount: number;
  failCount: number;
  consecutiveFails: number;
  ewmaMs: number;
  openUntil: number;
};

const states = new Map<string, HealthState>();
const FAIL_THRESHOLD = 3;
const COOLDOWN_MS = 5 * 60_000;
const EWMA_ALPHA = 0.25;

function getState(key: string): HealthState {
  let state = states.get(key);
  if (!state) {
    state = { okCount: 0, failCount: 0, consecutiveFails: 0, ewmaMs: 500, openUntil: 0 };
    states.set(key, state);
  }
  return state;
}

export function isHealthy(key: string, now = Date.now()): boolean {
  const state = states.get(key);
  return !state || state.openUntil <= now;
}

export function recordSuccess(key: string, latencyMs: number) {
  const state = getState(key);
  state.okCount++;
  state.consecutiveFails = 0;
  state.openUntil = 0;
  const clamped = Math.max(10, Math.min(30_000, latencyMs));
  state.ewmaMs = state.okCount === 1 ? clamped : state.ewmaMs * (1 - EWMA_ALPHA) + clamped * EWMA_ALPHA;
}

export function recordFailure(key: string, now = Date.now(), cooldownMs = COOLDOWN_MS) {
  const state = getState(key);
  state.failCount++;
  state.consecutiveFails++;
  if (state.consecutiveFails >= FAIL_THRESHOLD) {
    state.openUntil = now + cooldownMs;
  }
}

export function rankProviders(keys: string[], now = Date.now()): string[] {
  return keys
    .filter((k) => isHealthy(k, now))
    .sort((a, b) => getState(a).ewmaMs - getState(b).ewmaMs);
}

export function healthSnapshot() {
  const out: Record<string, HealthState> = {};
  for (const [k, v] of states) out[k] = { ...v };
  return out;
}

export function resetHealth(key?: string) {
  if (key) states.delete(key);
  else states.clear();
}
