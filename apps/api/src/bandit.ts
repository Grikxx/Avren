// Account-isolated Thompson Sampling Beta bandits & Markov session transitions.
import { query } from "./db";

export type BanditArm = { armKey: string; contextBucket: string; alpha: number; beta: number };
export type TransitionEdge = { fromId: string; toId: string; weight: number };

const DECAY = 0.98;
const PRIOR_ALPHA = 2;
const PRIOR_BETA = 2;

export function contextBucket(now = Date.now(), device = "web"): string {
  const d = new Date(now);
  const hour = d.getHours();
  const daypart = hour >= 5 && hour < 11 ? "morning" : hour >= 11 && hour < 17 ? "afternoon" : hour >= 17 && hour < 22 ? "evening" : "night";
  const dayType = d.getDay() === 0 || d.getDay() === 6 ? "weekend" : "weekday";
  const cleanDevice = device === "android" || device === "desktop" ? device : "web";
  return `${daypart}:${dayType}:${cleanDevice}`;
}

// Continuous reward in [-1, +1] from real listening behavior.
export function computeReward(input: {
  feedback?: "skipped" | "completed";
  seconds?: number;
  duration?: number;
  liked?: boolean;
  replayed?: boolean;
  hidden?: boolean;
}): number {
  if (input.hidden) return -1;
  if (input.liked) return 1;
  if (input.replayed) return 1;
  const seconds = Math.max(0, input.seconds ?? 0);
  const duration = Math.max(0, input.duration ?? 0);
  if (input.feedback === "skipped") {
    if (seconds < 10) return -1;
    if (duration > 0 && seconds / duration < 0.3) return -0.6;
    return -0.35;
  }
  if (input.feedback === "completed") return 0.85;
  if (duration > 0) {
    const ratio = seconds / duration;
    if (ratio >= 0.8) return 0.8;
    if (ratio >= 0.3) return ((ratio - 0.3) / 0.5) * 0.35;
    if (seconds > 0 && seconds < 10) return -0.5;
  }
  return 0;
}

export async function loadBrainState(userId: string) {
  const [banditRows, transitionRows] = await Promise.all([
    query(
      "SELECT arm_key, context_bucket, alpha, beta FROM user_bandits WHERE user_id=? ORDER BY updated_at DESC LIMIT 400",
      userId,
    ),
    query(
      "SELECT from_id, to_id, weight FROM user_transitions WHERE user_id=? ORDER BY updated_at DESC LIMIT 600",
      userId,
    ),
  ]);
  const bandits: BanditArm[] = banditRows.rows.map((r) => ({
    armKey: String(r.arm_key),
    contextBucket: String(r.context_bucket),
    alpha: Number(r.alpha),
    beta: Number(r.beta),
  }));
  const transitions: TransitionEdge[] = transitionRows.rows.map((r) => ({
    fromId: String(r.from_id),
    toId: String(r.to_id),
    weight: Number(r.weight),
  }));
  return { bandits, transitions };
}

export async function updateBanditArm(
  userId: string,
  armKey: string,
  bucket: string,
  reward: number,
) {
  const key = armKey.trim().toLowerCase().slice(0, 120);
  if (!key) return;
  const p = Math.max(0, Math.min(1, (reward + 1) / 2));
  const now = Date.now();
  await query(
    `INSERT INTO user_bandits(user_id, arm_key, context_bucket, alpha, beta, updated_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(user_id, arm_key, context_bucket) DO UPDATE SET
       alpha = MIN(100, MAX(0.5, user_bandits.alpha * ? + ?)),
       beta  = MIN(100, MAX(0.5, user_bandits.beta  * ? + ?)),
       updated_at = ?`,
    userId,
    key,
    bucket.slice(0, 40),
    PRIOR_ALPHA + p,
    PRIOR_BETA + (1 - p),
    now,
    DECAY,
    p,
    DECAY,
    1 - p,
    now,
  );
}

export async function recordTransitionEdge(
  userId: string,
  fromId: string,
  toId: string,
  reward: number,
) {
  if (!fromId || !toId || fromId === toId || reward <= -0.5) return;
  const delta = Math.max(0.1, reward + 0.5);
  await query(
    `INSERT INTO user_transitions(user_id, from_id, to_id, weight, updated_at)
     VALUES(?,?,?,?,?)
     ON CONFLICT(user_id, from_id, to_id) DO UPDATE SET
       weight = MIN(20, user_transitions.weight * 0.95 + ?),
       updated_at = ?`,
    userId,
    fromId,
    toId,
    delta,
    Date.now(),
    delta,
    Date.now(),
  );
}

export async function resetBanditArms(userId: string, armKey?: string) {
  if (armKey) {
    await query("DELETE FROM user_bandits WHERE user_id=? AND arm_key=?", userId, armKey.trim().toLowerCase());
  } else {
    await query("DELETE FROM user_bandits WHERE user_id=?", userId);
    await query("DELETE FROM user_transitions WHERE user_id=?", userId);
  }
}
