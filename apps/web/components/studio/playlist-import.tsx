import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListMusic, Play, Search } from "lucide-react";
import { playlistId, time, type Playlist, type Track } from "@/lib/catalog";
import { deviceImporter, type ImportSource as Source } from "@/lib/device-import";
import { createMatcher, type MatchEntry as Entry } from "@/lib/studio-cleaner";
import { indexLocalTracks } from "@/lib/local-audio";
import { copies } from "@/lib/audio-cache";
import { useStudio } from "@/lib/studio";
import { ImportFiles } from "./import-files";
import { askConfirm } from "./app-dialog";
import {
  restoreImport,
  splitImport,
  type ImportList,
} from "@/lib/playlist-data";
import { message } from "@/lib/api";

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
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function find() {
    setBusy(true);
    try {
      const controller = new AbortController();
      request.current?.abort();
      request.current = controller;
      const tracks = await createMatcher([], controller.signal).search(query.trim());
      show(tracks.length ? "" : "No matches. Try another title.");
      if (tracks.length)
        pick({ ...row, options: tracks, failed: false });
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
    owner,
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
        (file && !saved) || source.startsWith("spotify:")
          ? "Reading Spotify playlist…"
          : "Opening playlist…",
      );
      try {
        const importer = deviceImporter(abort.signal);
        const data: Source = partialPreview || (file
          ? { ...file, source, truncated: false }
          : await importer.read(source));
        if (abort.signal.aborted) return;
        if (data.truncated && !partialPreview) {
          setPartial(data);
          return;
        }
        const credits = data.credits;
        progress("Checking songs on this device…");
        const [files, downloads] = await Promise.all([
          indexLocalTracks(owner).then(index => index.tracks).catch(() => []),
          copies(owner).then(items => items.map(item => item.track)).catch(() => []),
        ]);
        if (abort.signal.aborted) return;
        const matcher = createMatcher([...files, ...downloads], abort.signal, importer);
        progress("Matching on device… 0/" + credits.length);
        const entries: Entry[] = data.kind === "podcast"
          ? credits.flatMap(item => item.song ? [playable(item.song)] : [])
          : await matcher.batch(credits, done => progress("Matching on device… " + done + "/" + credits.length));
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
    [owner],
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
      void askConfirm("Discard the current import and open another playlist?", { okLabel: "Discard" }).then((ok) => {
        if (!ok) return;
        const saved = library.playlists.find((p) => p.id === importSource);
        if (saved?.unmatched?.length) {
          change(saved.source ?? "");
          void inspect(saved.source || "", {
            name: saved.name,
            credits: saved.unmatched.map(({ title, artist, duration, spotifyTrack }) => ({
              title, artist, duration, spotifyTrack,
            })),
            missing: [],
          }, undefined, saved);
        } else {
          change(importSource);
          void inspect(importSource);
        }
      });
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
  const skipped = preview?.entries.filter((row) => row.skipped).length ?? 0;
  const duplicates = repeated;
  async function save() {
    if (!preview || (!tracks.length && !unmatched.length)) return;
    const cleanTracks = tracks.map((t) => ({
      ...t,
      title: t.title.trim().slice(0, 300),
      artist: t.artist.trim().slice(0, 300),
      ...(t.album ? { album: t.album.slice(0, 300) } : {}),
    }));
    const cleanUnmatched = unmatched.map((u) => ({
      ...u,
      title: u.title.trim().slice(0, 300),
      artist: u.artist.trim().slice(0, 300),
    }));
    const p = {
      ...existing,
      id: existing?.id ?? "list-" + Date.now(),
      name: preview.name.trim().slice(0, 120),
      source: preview.source || undefined,
      kind: preview.kind ?? existing?.kind,
      tracks: cleanTracks,
      unmatched: cleanUnmatched.length ? cleanUnmatched : undefined,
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
      !(await askConfirm(
        "Replace " + existing.name + " with these " + tracks.length + " songs?",
        { okLabel: "Replace", danger: true },
      ))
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
          <p>
            Matched on this device. Saving syncs the playlist to your account.
            You can review unmatched songs now or retry them later.
          </p>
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
          <button
            type="button"
            aria-pressed={reviewOnly}
            onClick={() => filter(!reviewOnly)}
          >
            Needs review · {unmatched.length}
          </button>
          <div className="import-songs">
            {visible.map(({ row, i }) => (
              <Review
                key={i}
                row={row}
                pick={(next) =>
                  show((p) =>
                    p?.entries[i] === row
                      ? { ...p, entries: p.entries.map((r, j) => i === j ? next : r) }
                      : p,
                  )
                }
              />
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
            Avren checks your device first, then looks for matching studio recordings.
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
