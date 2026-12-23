// Architecture 4 Staggered Hedged Race Engine + Learned Fast-Path Router.
// Launches fast stages on a tight stagger, picks the FIRST valid audio result,
// aborts slower contenders immediately, and remembers each track's winning stage.
import { isHealthy } from "./provider-health";

export type MeshStage = "saavn" | "audius" | "archive" | "piped" | "youtube";

export type FastPathEntry = {
  winner: MeshStage;
  saavnId?: string;
  audiusId?: string;
  archiveId?: string;
  latencyMs: number;
  updatedAt: number;
};

const fastPaths = new Map<string, FastPathEntry>();
const MAX_FAST_PATHS = 1024;
const FAST_PATH_TTL = 7 * 24 * 60 * 60_000;

export function getFastPath(id: string): FastPathEntry | undefined {
  const entry = fastPaths.get(id);
  if (!entry) return;
  if (Date.now() - entry.updatedAt > FAST_PATH_TTL) {
    fastPaths.delete(id);
    return;
  }
  fastPaths.delete(id);
  fastPaths.set(id, entry);
  return entry;
}

export function rememberFastPath(id: string, entry: Omit<FastPathEntry, "updatedAt">) {
  if (fastPaths.size >= MAX_FAST_PATHS) fastPaths.delete(fastPaths.keys().next().value!);
  const prev = fastPaths.get(id);
  fastPaths.set(id, {
    winner: entry.winner,
    saavnId: entry.saavnId ?? prev?.saavnId,
    audiusId: entry.audiusId ?? prev?.audiusId,
    archiveId: entry.archiveId ?? prev?.archiveId,
    latencyMs: entry.latencyMs,
    updatedAt: Date.now(),
  });
}

export function clearFastPaths() {
  fastPaths.clear();
}

export type RaceContender<T> = {
  stage: MeshStage;
  delayMs: number;
  run: (signal: AbortSignal) => Promise<T | undefined>;
};

// Staggered hedged race: starts contender i after delayMs unless an earlier
// contender already resolved. Aborts all losing contenders once a winner lands.
export async function runHedgedRace<T>(
  contenders: RaceContender<T>[],
  outerSignal?: AbortSignal,
): Promise<{ stage: MeshStage; value: T; latencyMs: number } | undefined> {
  const eligible = contenders.filter((c) => isHealthy(c.stage) || c.stage === "youtube");
  if (!eligible.length) return;

  const raceStart = Date.now();
  const raceAbort = new AbortController();
  const onOuterAbort = () => raceAbort.abort();
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true });

  return new Promise((resolve) => {
    let settled = false;
    let remaining = eligible.length;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const finish = (result?: { stage: MeshStage; value: T; latencyMs: number }) => {
      if (settled) return;
      settled = true;
      for (const t of timers) clearTimeout(t);
      outerSignal?.removeEventListener("abort", onOuterAbort);
      raceAbort.abort();
      resolve(result);
    };

    for (const contender of eligible) {
      const launch = () => {
        if (settled || raceAbort.signal.aborted) {
          remaining--;
          if (remaining <= 0) finish(undefined);
          return;
        }
        void Promise.resolve()
          .then(() => contender.run(raceAbort.signal))
          .then((value) => {
            if (value !== undefined && !settled) {
              finish({ stage: contender.stage, value, latencyMs: Date.now() - raceStart });
            } else {
              remaining--;
              if (remaining <= 0) finish(undefined);
            }
          })
          .catch(() => {
            remaining--;
            if (remaining <= 0) finish(undefined);
          });
      };

      if (contender.delayMs <= 0) launch();
      else timers.push(setTimeout(launch, contender.delayMs));
    }
  });
}
