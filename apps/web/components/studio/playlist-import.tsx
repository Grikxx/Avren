import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListMusic, Play, Search } from "lucide-react";
import { playlistId, time, type Playlist, type Track } from "@/lib/catalog";
import { hasLocalMetaBridge } from "@/lib/device-meta";
import { matchStudioTrackOnDevice, upgradeYouTubeTracksOnDevice } from "@/lib/studio-cleaner";
import { useStudio } from "@/lib/studio";
import { ImportFiles } from "./import-files";
import { Artwork } from "./artwork";
import {
  restoreImport,
  splitImport,
  type Credit,
  type ImportList,
} from "@/lib/playlist-data";
import { api, ApiError, message } from "@/lib/api";

type Source = {
  kind?: Playlist["kind"];
  name: string;
  source: string;
  tracks?: Track[];
  credits?: Credit[];
  missing: string[];
  duplicates?: number;
  truncated: boolean;
};
type Choice = {
  credit?: Credit;
  choices: Track[];
  matched: boolean;
  suggested?: boolean;
  failed?: boolean;
};
type Entry = {
  credit: Credit;
  options: Track[];
  selected?: Track;
  suggested?: boolean;
  skipped?: boolean;
  failed?: boolean;
};
type Preview = Source & { entries: Entry[]; savedId?: string };
function playable(track: Track): Entry {
  return { credit: track, selected: track, options: [track] };
}

function Review({ row, pick }: { row: Entry; pick: (value: Entry) => void }) {
  const [expanded,expand]=useState(false);
  const [query, change] = useState(
    (row.credit.title + " " + row.credit.artist).slice(0, 256),
  );
  const [busy, setBusy] = useState(false);
  const [status, show] = useState("");
  const { music } = useStudio();
  async function find() {
    setBusy(true);
    try {
      const tracks = await api<Track[]>("search", { query, kind: "song" });
      show(tracks.length ? "" : "No matches. Try another title.");
      if (tracks.length)
        pick({ ...row, options: tracks, suggested: false });
    } catch (error) {
      show(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="match-entry" onToggle={e=>expand(e.currentTarget.open)}>
      <summary>
        <span className="labels">
          <b>{row.credit.title}</b>
          <small>
            {row.credit.artist}
            {row.credit.duration ? " · " + time(row.credit.duration) : ""}
          </small>
        </span>
        {!row.selected && (
          <span className="accent">
            {row.skipped ? "Skipped" : row.failed ? "Retry" : "Review"}
          </span>
        )}
      </summary>
      {expanded && <><div className="compact">
        <input
          aria-label="Match song"
          maxLength={256}
          value={query}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (!busy) void find();
            }
          }}
        />
        <button
          type="button"
          title="Search for another version"
          disabled={busy || query.trim().length < 2}
          onClick={find}
        >
          <Search />
        </button>
      </div>
      {status && <p>{status}</p>}
      {row.options.map((t) => (
        <div key={t.id} className="queue-row">
          <button
            type="button"
            className="track-info"
            aria-pressed={row.selected?.id === t.id}
            onClick={() => pick({ ...row, selected: t, skipped: false })}
          >
            <span className="labels">
              <b>{t.title}</b>
              <small>
                {t.artist} · {time(t.duration)}
              </small>
            </span>
          </button>
          <button
            type="button"
            title="Preview song"
            onClick={() =>
              music.state.track.id === t.id ? music.toggle() : music.play(t)
            }
          >
            <Play />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-btn"
        onClick={() => pick({ ...row, selected: undefined, skipped: true })}
      >
        Skip this song
      </button></>}
    </details>
  );
}

export function PlaylistImport() {
  const {
    library,
    update,
    ready,
    importSource,
    consumeImportSource,
    setImportStatus,
    panel,
    navigate,
    notify,
    music,
    open,
  } = useStudio();
  const [url, change] = useState(importSource);
  const [preview, show] = useState<Preview>();
  const [partial, setPartial] = useState<Source>();

  const [error, fail] = useState("");
  const [stage, progress] = useState("");
  const [reviewOnly, filter] = useState(false);
  const request = useRef<AbortController | null>(null);
  const inspect = useCallback(
    async (
      value: string,
      file?: ImportList,
      partialPreview?: Source,
      saved?: Playlist,
    ) => {
      setPartial(undefined);
      filter(false);

      fail("");
      const source = playlistId(value) || "";
      if (!source && !file)
        return fail("Paste a Spotify, YouTube Music or YouTube playlist link.");
      const abort = new AbortController();
      request.current?.abort();
      request.current = abort;
      show(undefined);
      progress(
        file || source.startsWith("spotify:")
          ? "Reading Spotify playlist…"
          : "Opening playlist…",
      );
      try {
        let data: Source | undefined = partialPreview || (file ? { ...file, source, truncated: false } : undefined);
        // On Desktop & Android, extract Spotify playlists/albums LOCALLY on-device first:
        // $0 Render bandwidth, 0 MB Render RAM, uses the user's own IP & reads past 100 tracks.
        if (!data && source.startsWith("spotify:") && typeof navigator !== "undefined" && navigator.userAgent.includes("AvrenLocal/")) {
          const parts = source.split(":");
          if (parts.length === 3 && (parts[1] === "playlist" || parts[1] === "album") && /^[A-Za-z0-9]{22}$/.test(parts[2]!)) {
            progress("Reading Spotify playlist on this device…");
            try {
              const localRes = await fetch(`/__avren/spotify/${parts[1]}/${parts[2]}`, {
                signal: abort.signal,
                cache: "no-store",
              });
              if (localRes.ok) {
                data = (await localRes.json()) as Source;
              } else if (localRes.status !== 404) {
                const body = (await localRes.json().catch(() => null)) as { error?: string } | null;
                throw new Error(body?.error || "Could not read this Spotify playlist on this device. Make sure it is public.");
              }
            } catch (localErr) {
              if (localErr instanceof Error && !/Failed to fetch|NetworkError/i.test(localErr.message)) {
                throw localErr;
              }
              /* Fall back to server importer only if local bridge is absent */
            }
          }
        }
        if (!data) {
          data = await api<Source>("playlist", { source }, abort.signal);
        }
        if (abort.signal.aborted) return;
        if (data.truncated && data.credits && !partialPreview) {
          setPartial(data);
          return;
        }
        if (data.tracks?.length && !source.startsWith("spotify:") && hasLocalMetaBridge()) {
          // On-device YouTube-video -> clean 320k studio song upgrade (0% Render load!)
          const res = await upgradeYouTubeTracksOnDevice(
            data.tracks,
            (done, total, up) => progress(`Upgrading to 320k studio songs… ${done}/${total} (${up} cleaned)`),
            abort.signal,
          );
          if (abort.signal.aborted) return;
          data.tracks = res.tracks;
        }
        const entries: Entry[] = (data.tracks ?? []).map(playable);
        if (data.credits) {
          const credits = data.credits;
          const localSlots: (Entry | undefined)[] = new Array(credits.length);
          const pendingServer: { idx: number; credit: Credit }[] = [];
          if (hasLocalMetaBridge()) {
            let done = 0;
            let cursor = 0;
            const runLocal = async () => {
              while (cursor < credits.length) {
                if (abort.signal.aborted) return;
                const idx = cursor++;
                const c = credits[idx]!;
                const hit = await matchStudioTrackOnDevice(c, abort.signal).catch(() => undefined);
                if (hit) localSlots[idx] = playable(hit);
                else pendingServer.push({ idx, credit: c });
                done++;
                if (done % 3 === 0 || done === credits.length) {
                  progress(`Matching on device (320k studio)… ${done}/${credits.length}`);
                }
              }
            };
            await Promise.all(Array.from({ length: Math.min(4, credits.length) }, runLocal));
            if (abort.signal.aborted) return;
          }
          const serverQueue = hasLocalMetaBridge()
            ? pendingServer
            : credits.map((credit, idx) => ({ idx, credit }));
          for (let i = 0; i < serverQueue.length; i += 4) {
            if (abort.signal.aborted) return;
            progress(
              "Matching " +
                (i + 1) +
                "–" +
                Math.min(i + 4, serverQueue.length) +
                " of " +
                serverQueue.length +
                "…",
            );
            const slice = serverQueue.slice(i, i + 4);
            const batch = slice.map((x) => x.credit);
            let attempts = 0;
            let answers: Choice[];
            for (;;) {
              try {
                answers = await api<Choice[]>(
                  "match",
                  batch.map((c) =>
                    c.spotifyTrack ? { spotifyTrack: c.spotifyTrack } : c,
                  ),
                  abort.signal,
                );
                break;
              } catch (e) {
                if (abort.signal.aborted) return;
                if (++attempts > 3) {
                  answers = batch.map(() => ({
                    choices: [],
                    matched: false,
                    failed: true,
                  }));
                  break;
                }
                const seconds =
                  e instanceof ApiError && e.status === 429
                    ? Math.max(2, e.retryAfter)
                    : attempts * 2;
                progress(
                  "Waiting " + seconds + " s to retry at song " + (i + 1) + "…",
                );
                await new Promise<void>((resolve) => {
                  const stop = () => {
                    clearTimeout(timer);
                    abort.signal.removeEventListener("abort", stop);
                    resolve();
                  };
                  const timer = setTimeout(stop, seconds * 1000);
                  abort.signal.addEventListener("abort", stop, { once: true });
                });
                if (abort.signal.aborted) return;
              }
            }
            if (answers.length !== batch.length)
              throw new Error(
                "Song matching was interrupted. Retry this playlist.",
              );
            answers.forEach((r, j) => {
              const slot: Entry = {
                credit: r.credit ?? batch[j]!,
                options: r.choices,
                selected: r.matched ? r.choices[0] : undefined,
                suggested: r.suggested,
                failed: r.failed,
              };
              if (hasLocalMetaBridge()) localSlots[slice[j]!.idx] = slot;
              else entries.push(slot);
            });
          }
          if (hasLocalMetaBridge()) {
            for (const slot of localSlots) if (slot) entries.push(slot);
          }
        }
        if (!entries.length)
          return fail("No songs available. Try another playlist.");
        if (abort.signal.aborted) return;
        if (saved) {
          filter(entries.some((row) => !row.selected));
          show({
            ...data,
            savedId: saved.id,
            entries: restoreImport(saved, entries, playable),
          });
        } else show({ ...data, entries });
      } catch (e) {
        if (!abort.signal.aborted) fail(message(e));
      } finally {
        if (!abort.signal.aborted) progress("");
      }
    },
    [],
  );
  // This component stays mounted for the current listener. Closing the dialog
  // leaves matching and review in place, while changing accounts cancels both.
  useEffect(
    () => () => {
      request.current?.abort();
      setImportStatus("");
    },
    [setImportStatus],
  );
  useEffect(() => {
    if (!ready || !importSource || panel !== "import") return;
    consumeImportSource();
    if (stage || preview || partial) {
      if (playlistId(url) === importSource) return;
      if (!confirm("Discard the current import and open another playlist?"))
        return;
    }
    const saved = library.playlists.find((p) => p.id === importSource);
    if (saved?.unmatched?.length) {
      change(saved.source ?? "");
      void inspect(
        saved.source || "",
        {
          name: saved.name,
          credits: saved.unmatched.map(
            ({ title, artist, duration, spotifyTrack }) => ({
              title,
              artist,
              duration,
              spotifyTrack,
            }),
          ),
          missing: [],
        },
        undefined,
        saved,
      );
      return;
    }
    change(importSource);
    void inspect(importSource);
  }, [
    ready,
    importSource,
    panel,
    consumeImportSource,
    inspect,
    partial,
    preview,
    stage,
    url,
    library.playlists,
  ]);
  useEffect(() => {
    setImportStatus(
      stage ||
        (preview
          ? "Review " + preview.name
          : partial
            ? "Continue importing " + partial.name
            : error
              ? "Check playlist import"
              : ""),
    );
  }, [setImportStatus, stage, preview, partial, error]);
  const {
    tracks,
    unmatched,
    duplicates: repeated,
  } = useMemo(() => splitImport(preview?.entries ?? []), [preview?.entries]);
  if (panel !== "import") return null;

  const existing = library.playlists.find((i) =>
    preview?.savedId
      ? i.id === preview.savedId
      : preview?.source && i.source === preview.source,
  );
  const spotify = !!preview?.credits;
  const skipped = preview?.entries.filter((row) => row.skipped).length ?? 0;
  const suggested =
    preview?.entries.filter(
      (row) => !row.selected && !row.skipped && row.suggested,
    ).length ?? 0;
  const duplicates = (preview?.duplicates || 0) + repeated;
  async function save() {
    if (!preview || (!tracks.length && !unmatched.length)) return;
    const p = {
      ...existing,
      id: existing?.id ?? "list-" + Date.now(),
      name: preview.name.trim(),
      source: preview.source || undefined,
      kind: preview.kind ?? existing?.kind,
      tracks,
      unmatched: unmatched.length ? unmatched : undefined,
    };
    if (!p.name) return fail("Enter a playlist name.");
    if (
      existing &&
      preview.truncated &&
      (existing.tracks.length > tracks.length ||
        existing.tracks.length + (existing.unmatched?.length || 0) >
          tracks.length + unmatched.length)
    )
      return fail(
        "Use the full playlist to refresh. This preview contains fewer songs than your saved copy.",
      );
    if (
      existing &&
      !confirm(
        "Replace " + existing.name + " with these " + tracks.length + " songs?",
      )
    )
      return;
    progress("Saving…");
    const playlists = existing
      ? library.playlists.map((i) => (i === existing ? p : i))
      : [p, ...library.playlists];
    try {
      if (!(await update({ ...library, playlists })))
        return fail("Couldn’t save. Check library space and try again.");
      show(undefined);
      change("");
      fail("");
      navigate(p.id);
      notify("Saved " + tracks.length + " songs");
    } finally {
      progress("");
    }
  }
  const visible =
    preview?.entries
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => !reviewOnly || (!row.selected && !row.skipped)) ||
    [];
  function fromFile(file: ImportList) {
    const previous = preview || partial;
    show(undefined);
    void inspect(previous?.source || "", {
      ...file,
      name: previous?.name || file.name,
    });
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!stage && !partial) void (preview ? save() : inspect(url));
      }}
    >
      <h2>
        <ListMusic />{" "}
        {preview?.source.startsWith("MPRE") ? "Album" : "Import playlist"}
      </h2>
      {partial ? (
        <>
          <b>{partial.name}</b>
          <p>
            Spotify shared only a preview of {partial.credits?.length} songs.
            Avren couldn’t verify the full list. Check that the playlist is
            public and retry.
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => inspect(partial.source)}
          >
            Retry full playlist
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => inspect(partial.source, undefined, partial)}
          >
            Use preview only
          </button>
          <button type="button" onClick={() => setPartial(undefined)}>
            Choose another playlist
          </button>
          <ImportFiles load={fromFile} />
        </>
      ) : preview ? (
        <>
          <label>
            Playlist name
            <input
              value={preview.name}
              maxLength={50}
              required
              onChange={(e) => show({ ...preview, name: e.target.value })}
            />
          </label>
          <p>
            {tracks.length} songs ready
            {duplicates ? " · " + duplicates + " duplicates skipped" : ""}
            {unmatched.length
              ? " · " + unmatched.length + " awaiting a match"
              : ""}
            {skipped ? " · " + skipped + " skipped" : ""}
          </p>
          {spotify && (
            <p>
              {preview.entries.length} songs from Spotify. Review the YouTube
              Music matches below. You can finish matching any remaining songs
              after saving.
            </p>
          )}
          {preview.truncated && (
            <>
              <p role="alert">
                Spotify shared a preview. It may be missing songs after the
                first {preview.entries.length}.
              </p>
              <ImportFiles load={fromFile} />
            </>
          )}
          {!!preview.missing.length && (
            <details>
              <summary>{preview.missing.length} unavailable tracks</summary>
              {preview.missing.map((id, i) => (
                <p key={i}>{id}</p>
              ))}
            </details>
          )}
          {spotify && (
            <div className="compact">
              <button
                type="button"
                aria-pressed={reviewOnly}
                onClick={() => filter(!reviewOnly)}
              >
                Needs review · {unmatched.length}
              </button>
              {!!suggested && (
                <button
                  type="button"
                  onClick={() => {
                    show({
                      ...preview,
                      entries: preview.entries.map((row) =>
                        !row.selected &&
                        !row.skipped &&
                        row.suggested &&
                        row.options[0]
                          ? { ...row, selected: row.options[0] }
                          : row,
                      ),
                    });
                    filter(false);
                  }}
                >
                  Use {suggested} best {suggested === 1 ? "match" : "matches"}
                </button>
              )}
            </div>
          )}
          <div className="import-songs">
            {spotify
              ? visible.map(({ row, i }) => (
                  <Review
                    key={i}
                    row={row}
                    pick={(next) =>
                      show((p) =>
                        p?.entries[i] === row
                          ? {
                              ...p,
                              entries: p.entries.map((r, j) =>
                                i === j ? next : r,
                              ),
                            }
                          : p,
                      )
                    }
                  />
                ))
              : tracks.map((t) => (
                  <button
                    type="button"
                    className="track-info"
                    key={t.id}
                    onClick={() =>
                      music.state.track.id === t.id
                        ? music.toggle()
                        : music.play(t, tracks)
                    }
                  >
                    <Artwork track={t}/>
                    <span className="labels">
                      <b>{t.title}</b>
                      <small>{t.artist}</small>
                    </span>
                  </button>
                ))}
          </div>
          {tracks.length > 0 && (
            <div className="compact">
              <button
                type="button"
                onClick={() => {
                  music.play(tracks[0]!, tracks);
                  open("");
                }}
              >
                <Play /> Play all
              </button>
              <button
                type="button"
                onClick={() => {
                  music.addMany(tracks);
                  open("");
                }}
              >
                Add to queue
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p>
            Paste a public Spotify, YouTube Music or YouTube playlist link.
            Avren reads the full list and matches Spotify songs on YouTube
            Music.
          </p>
          <label>
            Playlist link or ID
            <input
              placeholder="Paste a playlist link"
              required
              value={url}
              onChange={(e) => change(e.target.value)}
              disabled={!!stage}
            />
          </label>
          {!stage && <ImportFiles load={fromFile} />}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!partial && (
        <button
          className="primary"
          disabled={
            !!stage || (!!preview && !tracks.length && !unmatched.length)
          }
        >
          {stage ||
            (preview
              ? existing
                ? "Replace playlist"
                : "Save playlist"
              : "Preview playlist")}
        </button>
      )}
      {stage && !preview && (
        <>
          <p role="status">
            You can close this dialog while the import runs. Keep Avren open and
            return to Library to review it.
          </p>
          <button
            type="button"
            onClick={() => {
              request.current?.abort();
              progress("");
            }}
          >
            Cancel
          </button>
        </>
      )}
      {preview && (
        <button
          type="button"
          onClick={() => {
            show(undefined);
            filter(false);
            fail("");
          }}
        >
          Choose another playlist
        </button>
      )}
    </form>
  );
}
