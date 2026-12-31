import { mediaPath, loopbackInstallation } from "./music-runtime";
import { catalogSignal } from "./catalog-session";
import { musicEndpoint } from "../../api/src/music-routes";
import type { Track, Library, ReleaseKind } from "./catalog";

export type Member = { id: string; name: string; admin: boolean };
export type Account = {
  expires?: number;
  challengeInvite?: boolean;
  user: Member | null;
  library: Library;
  notice: string;
  registration: boolean;
};
export type SharedMusic = {
  cover?: string;
  kind: "playlist" | ReleaseKind | "artist" | "queue" | "mix";
  title: string;
  tracks: Track[];
  source?: string;
};
export type Friends = { friends: string[]; received: string[]; sent: string[] };
export type Jam = {
  invitations: string[];
  session: {
    host: string;
    device: string;
    guests: string[];
    invited: string[];
  } | null;
};
export type Message = {
  attachment?: Pick<SharedMusic, "kind" | "title"> & {
    id: string;
    count: number;
    coverUrl: string;
  };
  id: number;
  author: string;
  recipient: string;
  sent: number;
  text: string;
  track?: Track;
  sticker?: string;
};
export type Device = { id: string; label: string };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: number,
  ) {
    super(message);
  }
}

export function transientError(error: unknown) {
  return error instanceof ApiError
    ? error.status >= 500 || error.status === 408 || error.status === 429
    : error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
}

export async function api<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const quality = path.startsWith("quality/");
  if (!quality && musicEndpoint.test(path) && !loopbackInstallation()) {
    const local = catalogSignal(signal);
    const { deviceMusic } = await import("./device-music");
    local.throwIfAborted();
    const result = await deviceMusic(path, body, local);
    local.throwIfAborted();
    return result as T;
  }
  const isLibraryPatch = path === "library" && body !== undefined;
  const cacheableGet =
    body === undefined &&
    (path.startsWith("segments/") || path.startsWith("views/") || path.startsWith("search/suggest"));
  const response = await fetch(quality ? mediaPath(path) : "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    cache: cacheableGet ? "default" : "no-store",
    signal,
    credentials: "same-origin",
    headers: quality
      ? {}
      : isLibraryPatch
        ? { "Content-Type": "application/json", "X-Avren": "1", "X-Avren-Patch": "1" }
        : { "Content-Type": "application/json", "X-Avren": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401 && !quality && !["login", "register", "jam", "control"].includes(path))
    window.dispatchEvent(new Event("avren-session-ended"));
  if (!response.ok || !data)
    throw new ApiError(
      data?.error ?? "Avren is unavailable. Try again in a moment.",
      response.status,
      Number(response.headers.get("Retry-After")) || 0,
    );
  return data;
}

// A failed playback POST must not tear down a valid player session. Verify
// the same account before retrying a request rejected at authentication.
export async function playbackCommand(path: "control" | "jam", body: object, owner: string, signal: AbortSignal) {
  try {
    await api(path, body, signal);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    const { user } = await api<Pick<Account, "user">>("me?lite=1", undefined, signal);
    if (user?.id !== owner) {
      window.dispatchEvent(new Event("avren-session-ended"));
      throw error;
    }
    await api(path, body, signal);
  }
}

export async function apiMe(
  etag?: string,
  signal?: AbortSignal,
): Promise<{ notModified: true; etag?: string } | { notModified: false; data: Account; etag?: string }> {
  const headers: Record<string, string> = { "X-Avren": "1" };
  if (etag) headers["If-None-Match"] = etag;
  const response = await fetch("/api/me", {
    method: "GET",
    cache: "no-store",
    signal,
    credentials: "same-origin",
    headers,
  });
  const nextEtag = response.headers.get("ETag") ?? etag;
  if (response.status === 304) return { notModified: true, etag: nextEtag };
  const data = await response.json().catch(() => null);
  if (response.status === 401) window.dispatchEvent(new Event("avren-session-ended"));
  if (!response.ok || !data)
    throw new ApiError(
      data?.error ?? "Avren is unavailable. Try again in a moment.",
      response.status,
      Number(response.headers.get("Retry-After")) || 0,
    );
  return { notModified: false, data: data as Account, etag: nextEtag };
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}
