"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  copies,
  discard,
  download,
  type AudioCopy,
  type Quality,
} from "./audio-cache";
import type { Track } from "./catalog";
import { message } from "./api";

export function useDownloads(
  owner: string,
  ready: boolean,
  notify: (s: string) => void,
) {
  const [items, list] = useState<AudioCopy[]>([]);
  const [progress, show] = useState("");
  const version = useRef(0);
  const operation = useRef<AbortController | null>(null);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const revision = ++version.current;
      try {
        const rows = await copies(owner);
        if (revision === version.current && !signal?.aborted)
          list(rows.sort((a, b) => b.used - a.used));
      } catch {
        if (revision === version.current && !signal?.aborted) list([]);
      }
    },
    [owner],
  );
  useEffect(() => {
    version.current++;
    list([]);
    show("");
    if (!ready) return;
    const abort = new AbortController();
    void refresh(abort.signal);
    return () => {
      abort.abort();
      operation.current?.abort();
      operation.current = null;
    };
  }, [ready, owner, refresh]);
  async function save(tracks: Track[], quality: Quality) {
    if (!ready || !tracks.length || operation.current) return;
    const abort = new AbortController();
    operation.current = abort;
    let failed = 0;
    let reason = "";
    try {
      for (const [i, track] of tracks.entries()) {
        if (abort.signal.aborted) return;
        show(
          "Downloading " +
            (i + 1) +
            " of " +
            tracks.length +
            " · " +
            track.title,
        );
        try {
          await download(owner, track, quality, abort.signal);
        } catch (e) {
          if (abort.signal.aborted) return;
          failed++;
          reason = message(e);
          if (e instanceof DOMException && e.name === "QuotaExceededError") {
            notify("Device storage is full.");
            return;
          }
        }
      }
      if (!abort.signal.aborted)
        notify(
          failed
            ? tracks.length === 1
              ? reason
              : failed + " of " + tracks.length + " songs unavailable"
            : "Saved to Downloads",
        );
    } finally {
      if (operation.current === abort) {
        operation.current = null;
        show("");
        await refresh();
      }
    }
  }
  async function remove(id?: string) {
    try {
      await discard(owner, id);
      await refresh();
    } catch {
      notify("Couldn’t clear device storage.");
    }
  }
  return {
    items,
    progress,
    save,
    remove,
    refresh,
    cancel: () => operation.current?.abort(),
  };
}
