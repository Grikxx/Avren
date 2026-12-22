import { useCallback, useEffect, useRef, useState } from "react";
import { ListMusic } from "lucide-react";
import { playlistId, type Track } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";
import { api, message } from "@/lib/api";

type Preview = {
  source: string;
  name: string;
  tracks: Track[];
  missing: string[];
  duplicates: number;
  truncated: boolean;
};

export function YouTubeImport() {
  const { library, update, user, importSource, navigate, notify } = useStudio();
  const [url, change] = useState(importSource);
  const [preview, show] = useState<Preview>();
  const [error, fail] = useState("");
  const [stage, progress] = useState("");
  const request = useRef<AbortController | null>(null);
  const existing = library.playlists.find(
    (i) => preview && i.source === preview.source,
  );
  const inspect = useCallback(async (url: string) => {
    fail("");
    const source = playlistId(url);
    if (!source) return fail("Paste a YouTube playlist link with a list ID.");
    const abort = new AbortController();
    request.current = abort;
    progress("Opening YouTube playlist…");
    try {
      const data = await api<Preview>("playlist", { source }, abort.signal);
      if (!data.tracks.length)
        return fail("No playable tracks were found. Try another playlist.");
      show(data);
    } catch (e) {
      if (!abort.signal.aborted) fail(message(e));
    } finally {
      progress("");
    }
  }, []);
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
    if (!preview) return;
    if (!existing && library.playlists.length >= 32)
      return fail(
        "You have 32 playlists. Remove one before importing another.",
      );
    const p = {
      id: existing?.id ?? "list-" + Date.now(),
      name: preview.name.trim(),
      source: preview.source,
      tracks: preview.tracks,
    };
    if (!p.name) return fail("Enter a name for this playlist.");
    if (
      existing &&
      !confirm(
        "Replace the tracks in " + existing.name + " with this selection?",
      )
    )
      return;
    progress("Saving…");
    const playlists = existing
      ? library.playlists.map((i) => (i === existing ? p : i))
      : [p, ...library.playlists];
    try {
      if (!(await update({ ...library, playlists })))
        return fail("Unable to save the playlist. Try a smaller list.");
      navigate(p.id);
      notify("Saved " + p.tracks.length + " songs");
    } catch {
      fail("Device storage is full.");
    } finally {
      progress("");
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!stage) void (preview ? save() : inspect(url));
      }}
    >
      <h2>
        <ListMusic />
        Import from YouTube
      </h2>
      {preview ? (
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
            {preview.tracks.length} songs ready
            {preview.duplicates
              ? " · " + preview.duplicates + " duplicates skipped"
              : ""}
          </p>
          {preview.truncated && <p>Only the first 500 entries are included.</p>}
          {!!preview.missing.length && (
            <details>
              <summary>{preview.missing.length} unavailable tracks</summary>
              {preview.missing.map((id, i) => (
                <p key={i}>{id}</p>
              ))}
            </details>
          )}
          <div className="import-songs">
            {preview.tracks.map((t) => (
              <div className="track-info" key={t.id}>
                <img alt="" src={t.coverUrl} />
                <span className="labels">
                  <b>{t.title}</b>
                  <small>{t.artist}</small>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>
            Paste a public or unlisted YouTube or YouTube Music playlist. Up to
            500 songs are saved in order. YouTube may omit unavailable tracks.
          </p>
          <label>
            Playlist link or ID
            <input
              placeholder="https://music.youtube.com/playlist?list=…"
              required
              value={url}
              onChange={(e) => change(e.target.value)}
              disabled={!!stage}
            />
          </label>
          {!user && (
            <p>
              Sign in before importing to sync across devices. Guest playlists
              stay on this device.
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={!!stage}>
        {stage ||
          (preview
            ? existing
              ? "Replace playlist"
              : "Save playlist"
            : "Preview playlist")}
      </button>
      {preview && (
        <button type="button" onClick={() => show(undefined)}>
          Choose another playlist
        </button>
      )}
    </form>
  );
}
