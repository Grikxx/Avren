import type { Track, Library } from "./catalog";

export type Member = { id: string; name: string; admin: boolean };
export type Account = {
  user: Member | null;
  library: Library;
  notice: string;
  registration: boolean;
};
export type Message = {
  id: number;
  author: string;
  recipient: string;
  sent: number;
  text: string;
  track?: Track;
  sticker?: string;
};
export type Device = { id: string; label: string };

export async function api<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    signal,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Avren": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(
      data?.error ?? "Avren is unavailable. Try again in a moment.",
    );
  return data;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}
