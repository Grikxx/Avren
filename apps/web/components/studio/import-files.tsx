import { useState } from "react";
import {
  parsePlaylistFile,
  pastedTracks,
  type ImportList,
} from "@/lib/playlist-data";
import { message } from "@/lib/api";

export function ImportFiles({
  load,
  expanded = false,
}: {
  load: (data: ImportList) => void;
  expanded?: boolean;
}) {
  const [lists, setLists] = useState<ImportList[]>([]);
  const [links, paste] = useState("");
  const [error, fail] = useState("");
  function fromLinks() {
    const data = pastedTracks(links);
    if (!data.credits.length)
      return fail("Paste the individual Spotify song links, one per line.");
    load(data);
  }
  return (
    <details open={expanded || undefined}>
      <summary>Import a full Spotify playlist</summary>
      <div className="stack">
        <p>
          In Spotify on desktop, click a song in the playlist, select all songs
          and copy. Paste the track links here.
        </p>
        <textarea
          rows={3}
          className="field"
          aria-label="Spotify track links"
          value={links}
          onChange={(e) => paste(e.target.value)}
          placeholder="One Spotify track link per line"
        />
        <button
          type="button"
          className="secondary"
          disabled={!links.trim()}
          onClick={fromLinks}
        >
          Match pasted songs
        </button>
        <label>
          Or choose Spotify playlist JSON or CSV
          <input
            type="file"
            accept=".json,.csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                fail("");
                if (file.size > 24 * 1024 * 1024)
                  throw new Error("Choose a file under 24 MB.");
                const result = await parsePlaylistFile(
                  file.name,
                  await file.text(),
                );
                if (!result.length) throw new Error("No playlists found.");
                if (result.length === 1) load(result[0]!);
                else setLists(result);
              } catch (error) {
                fail(message(error));
              }
            }}
          />
        </label>
        {lists.map((list, i) => (
          <button
            type="button"
            className="action"
            key={i}
            onClick={() => load(list)}
          >
            {list.name} · {list.credits.length}
          </button>
        ))}
        <small>
          Only track IDs or titles, artists and song lengths are sent for
          matching.
        </small>
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
