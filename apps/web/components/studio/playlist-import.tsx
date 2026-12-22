import { useCallback, useEffect, useRef, useState } from "react";
import { ListMusic, Play, Search } from "lucide-react";
import { playlistId, time, type Track } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";
import { ImportFiles } from "./import-files";
import type { Credit, ImportList } from "@/lib/playlist-data";
import { api, ApiError, message } from "@/lib/api";

type Source = {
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
  failed?: boolean;
};
type Entry = {
  credit: Credit;
  options: Track[];
  selected?: Track;
  failed?: boolean;
};
type Preview = Source & { entries: Entry[] };

function Review({ row, pick }: { row: Entry; pick: (value: Entry) => void }) {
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
      if (tracks.length) pick({ ...row, options: tracks.slice(0, 6) });
    } catch (error) {
      show(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="match-entry">
      <summary>
        <span className="labels">
          <b>{row.credit.title}</b>
          <small>
            {row.credit.artist}
            {row.credit.duration ? " · " + time(row.credit.duration) : ""}
          </small>
        </span>
        {!row.selected && (
          <span className="accent">{row.failed ? "Retry" : "Review"}</span>
        )}
      </summary>
      <div className="compact">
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
            onClick={() => pick({ ...row, selected: t })}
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
        onClick={() => pick({ ...row, selected: undefined })}
      >
        Skip this song
      </button>
    </details>
  );
}

export function PlaylistImport() {
  const { library, update, user, importSource, navigate, notify, music, open } =
    useStudio();
  const [url, change] = useState(importSource);
  const [preview, show] = useState<Preview>();
  const [partial, setPartial] = useState<Source>();
  const [limit, more] = useState(80);
  const [error, fail] = useState("");
  const [stage, progress] = useState("");
  const [reviewOnly, filter] = useState(false);
  const request = useRef<AbortController | null>(null);
  const existing = library.playlists.find(
    (i) => preview?.source && i.source === preview.source,
  );
  const spotify = !!preview?.credits;
  const selected =
    preview?.entries.flatMap((row) => (row.selected ? [row.selected] : [])) ??
    [];
  const tracks = Array.from(new Map(selected.map((t) => [t.id, t])).values());
  const skipped = (preview?.entries.length ?? 0) - selected.length;
  const duplicates =
    (preview?.duplicates || 0) + selected.length - tracks.length;
  const inspect = useCallback(
    async (value: string, file?: ImportList, partialPreview?: Source) => {
      setPartial(undefined);
      filter(false);
      more(80);
      fail("");
      const source = playlistId(value) || "";
      if (!source && !file)
        return fail("Paste a Spotify, YouTube Music or YouTube playlist link.");
      const abort = new AbortController();
      request.current?.abort();
      request.current = abort;
      progress(
        file || source.startsWith("spotify:")
          ? "Opening Spotify…"
          : "Opening YouTube Music…",
      );
      try {
        const data: Source =
          partialPreview ||
          (file
            ? { ...file, source, truncated: false }
            : await api<Source>("playlist", { source }, abort.signal));
        if (abort.signal.aborted) return;
        if (data.truncated && data.credits && !partialPreview) {
          setPartial(data);
          return;
        }
        const entries: Entry[] = (data.tracks ?? []).map((t) => ({
          credit: t,
          selected: t,
          options: [t],
        }));
        if (data.credits) {
          const credits = data.credits;
          for (let i = 0; i < credits.length; i += 4) {
            if (abort.signal.aborted) return;
            progress(
              "Matching " +
                (i + 1) +
                "–" +
                Math.min(i + 4, credits.length) +
                " of " +
                credits.length +
                "…",
            );
            const batch = credits.slice(i, i + 4);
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
            answers.forEach((r, j) =>
              entries.push({
                credit: r.credit ?? batch[j]!,
                options: r.choices,
                selected: r.matched ? r.choices[0] : undefined,
                failed: r.failed,
              }),
            );
          }
        }
        if (!entries.length)
          return fail("No songs available. Try another playlist.");
        if (!abort.signal.aborted) show({ ...data, entries });
      } catch (e) {
        if (!abort.signal.aborted) fail(message(e));
      } finally {
        if (!abort.signal.aborted) progress("");
      }
    },
    [],
  );
  useEffect(() => {
    const timer = importSource
      ? setTimeout(() => void inspect(importSource), 0)
      : undefined;
    return () => {
      clearTimeout(timer);
      request.current?.abort();
    };
  }, [importSource, inspect]);
  async function save() {
    if (!preview || !tracks.length) return;
    const p = {
      ...existing,
      id: existing?.id ?? "list-" + Date.now(),
      name: preview.name.trim(),
      source: preview.source || undefined,
      tracks,
    };
    if (!p.name) return fail("Enter a playlist name.");
    if (existing && preview.truncated && existing.tracks.length > tracks.length)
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
      navigate(p.id);
      notify("Saved " + tracks.length + " songs");
    } finally {
      progress("");
    }
  }
  const visible =
    preview?.entries
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => !reviewOnly || !row.selected) || [];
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
            Paste all the tracks or choose a file to include the rest.
          </p>
          <ImportFiles load={fromFile} expanded />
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
            {skipped ? " · " + skipped + " unselected" : ""}
          </p>
          {spotify && (
            <p>
              {preview.entries.length} songs from Spotify. Review the YouTube
              Music matches below. Only selected tracks will be saved.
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
                Needs review · {skipped}
              </button>
            </div>
          )}
          <div className="import-songs">
            {spotify
              ? visible
                  .slice(0, limit)
                  .map(({ row, i }) => (
                    <Review
                      key={i}
                      row={row}
                      pick={(next) =>
                        show(
                          (p) =>
                            p && {
                              ...p,
                              entries: p.entries.map((r, j) =>
                                i === j ? next : r,
                              ),
                            },
                        )
                      }
                    />
                  ))
              : tracks.slice(0, limit).map((t) => (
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
                    <img alt="" loading="lazy" src={t.coverUrl} />
                    <span className="labels">
                      <b>{t.title}</b>
                      <small>{t.artist}</small>
                    </span>
                  </button>
                ))}
            {(spotify ? visible.length : tracks.length) > limit && (
              <button
                type="button"
                className="text-btn"
                onClick={() => more(limit + 80)}
              >
                Show more
              </button>
            )}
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
            Spotify tracks are matched by title, artist and length on YouTube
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
          {!user && <p>Guest playlists stay on this device.</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!partial && (
        <button
          className="primary"
          disabled={!!stage || (!!preview && !tracks.length)}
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
        <button
          type="button"
          onClick={() => {
            request.current?.abort();
            progress("");
          }}
        >
          Cancel
        </button>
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
