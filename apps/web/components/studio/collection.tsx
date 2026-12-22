import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  ChartNoAxesColumn,
  Disc3,
  Download,
  Ellipsis,
  Heart,
  Import,
  ListMusic,
  Pin,
  Play,
  Plus,
  Shuffle,
  Users,
} from "lucide-react";
import { type Playlist, type Track, lengthLabel } from "@/lib/catalog";
import { api, message } from "@/lib/api";
import { useStudio } from "@/lib/studio";
import { uniqueTracks } from "@/lib/playback";
import { playlistCSV } from "@/lib/playlist-data";
import { usePages, useFilter } from "./list-tools";
import { exportJSON } from "./extras";
import { DownloadButton } from "./downloads";
import { ShareButton } from "./social";
import { SongList } from "./browse";

function byPin(a: Playlist, b: Playlist) {
  return Number(!!b.pinned) - Number(!!a.pinned);
}

export function Collection() {
  const {
    library,
    page,
    open,
    navigate,
    select,
    importPlaylist,
    importStatus,
    downloads,
  } = useStudio();
  const [folder, choose] = useState("");
  const [q, filter] = useState("");
  const [alphabetical, sort] = useState(false);
  const entry = library.playlists.find((p) => p.id === page);
  if (entry) return <TrackCollection entry={entry} saved />;
  if (page === "history" || page === "liked")
    return (
      <TrackCollection
        entry={
          page === "liked"
            ? { id: page, name: "Liked Songs", tracks: library.likes }
            : { id: page, name: "History", tracks: library.history }
        }
      />
    );
  if (page.startsWith("artist-") || page.startsWith("album-"))
    return <Release />;
  const albums = page === "albums";
  const folders = [
    ...new Set(library.playlists.flatMap((p) => (p.folder ? [p.folder] : []))),
  ].sort();
  const collections = library.playlists
    .filter(
      (p) =>
        (!albums ||
          p.source?.startsWith("MPRE") ||
          p.source?.startsWith("spotify:album:")) &&
        (!folder || p.folder === folder) &&
        p.name.toLowerCase().includes(q.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        byPin(a, b) || (alphabetical ? a.name.localeCompare(b.name) : 0),
    );
  return (
    <>
      <div className="library-top">
        <h1>{albums ? "Saved albums" : "Your library"}</h1>
        <button className="primary" onClick={() => importPlaylist()}>
          <Import />
          Import playlist
        </button>
      </div>
      {downloads.progress && (
        <button
          className="action"
          role="status"
          onClick={() => navigate("downloads")}
        >
          <Download />
          {downloads.progress}
        </button>
      )}
      {importStatus && (
        <button className="action" onClick={() => importPlaylist()}>
          <Import /> {importStatus}
        </button>
      )}
      {!albums && (
        <div className="library-shortcuts">
          <button onClick={() => navigate("liked")}>
            <Heart /> Liked Songs
          </button>
          <button onClick={() => open("artists")}>
            <Users /> Artists
          </button>
          <button onClick={() => navigate("albums")}>
            <Disc3 /> Albums
          </button>
          <button onClick={() => open("stats")}>
            <ChartNoAxesColumn /> Stats
          </button>
          <button onClick={() => navigate("downloads")}>
            <Download /> Downloads
          </button>
          <button onClick={() => navigate("local")}>
            <AudioLines /> Local files
          </button>
          <button onClick={() => open("backup")}>
            <Import /> Backups
          </button>
        </div>
      )}
      {!albums && (
        <div className="section-title">
          <h2>Playlists</h2>
          <button
            onClick={() => {
              select(null);
              open("new");
            }}
          >
            <Plus />
            New playlist
          </button>
        </div>
      )}
      {(library.playlists.length > 3 || !!folders.length) && (
        <div className="compact list-tools">
          <input
            value={q}
            onChange={(e) => filter(e.target.value)}
            type="search"
            aria-label="Filter playlists"
            placeholder="Filter playlists"
          />
          {!!folders.length && (
            <select
              aria-label="Playlist folder"
              value={folder}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">All folders</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          )}
          <button
            aria-pressed={alphabetical}
            onClick={() => sort(!alphabetical)}
          >
            A–Z
          </button>
        </div>
      )}
      {!collections.length && (
        <p>
          {folder || q
            ? "No matches."
            : albums
              ? "Save an album from Search to see it here."
              : "Create a playlist or import one from Spotify or YouTube Music."}
        </p>
      )}
      <div className="collections">
        {collections.map((p) => (
          <button key={p.id} onClick={() => navigate(p.id)}>
            {p.tracks[0] ? (
              <img src={p.tracks[0].coverUrl} alt="" />
            ) : (
              <ListMusic />
            )}
            <b>
              {p.pinned && <Pin size={14} />} {p.name}
            </b>
            <small>
              {p.folder && p.folder + " · "}
              {p.tracks.length} songs
            </small>
          </button>
        ))}
      </div>
    </>
  );
}

type Artist = {
  name: string;
  description?: string;
  tracks: Track[];
  albums: { title: string; id: string; coverUrl: string; year?: string }[];
};
function Release() {
  const { page, music, navigate, library, update, notify } = useStudio();
  const [artist, setArtist] = useState<Artist>();
  const [album, setAlbum] = useState<Playlist>();
  const [error, fail] = useState("");
  const source = page.slice(page.indexOf("-") + 1);
  useEffect(() => {
    const request = new AbortController();
    const pending = page.startsWith("artist-")
      ? api<Artist>("artist", { id: source }, request.signal).then(setArtist)
      : api<Playlist>("playlist", { source }, request.signal).then(setAlbum);
    pending.catch((e) => {
      if (!request.signal.aborted) fail(message(e));
    });
    return () => request.abort();
  }, [source, page]);
  const release = artist || album;
  if (!release) return <p role="status">{error || "Loading music…"}</p>;
  const list = release.tracks;
  const saved = library.playlists.find((p) => p.source === source);
  const following = library.artists?.includes(release.name);
  async function save() {
    const id = "list-" + Date.now();
    if (
      await update({
        ...library,
        playlists: [
          { name: release!.name, source, id, tracks: list },
          ...library.playlists,
        ],
      })
    ) {
      notify("Album saved");
      navigate(id);
    }
  }
  return (
    <>
      <div className="collection-head">
        {list[0] && <img src={list[0].coverUrl} alt="" />}
        <div>
          <small>{artist ? "Artist" : "Album · " + list[0]?.artist}</small>
          <h1>{release.name}</h1>
          <div className="collection-actions">
            {!!list[0] && (
              <button
                className="primary"
                onClick={() => music.play(list[0]!, list, false, false)}
              >
                <Play /> Play all
              </button>
            )}
            {artist ? (
              <button
                className="secondary"
                onClick={() =>
                  update({
                    ...library,
                    artists: following
                      ? library.artists?.filter((a) => a !== artist.name)
                      : [artist.name, ...(library.artists || [])],
                  })
                }
              >
                {following ? "Unfollow" : "Follow"}
              </button>
            ) : saved ? (
              <button className="secondary" onClick={() => navigate(saved.id)}>
                View saved album
              </button>
            ) : (
              <button className="secondary" onClick={save}>
                Save album
              </button>
            )}
            <DownloadButton tracks={list} />
            <ShareButton
              item={{
                kind: artist ? "artist" : "album",
                title: release.name,
                tracks: list,
                source,
              }}
            />
            {!!list.length && (
              <button className="text-btn" onClick={() => music.addMany(list)}>
                Add to queue
              </button>
            )}
          </div>
        </div>
      </div>
      {artist?.description && (
        <details>
          <summary>About {artist.name}</summary>
          <p>{artist.description}</p>
        </details>
      )}
      {artist && (
        <div className="section-title">
          <h2>Songs</h2>
        </div>
      )}
      <SongList list={list} />
      {!!artist?.albums.length && (
        <>
          <div className="section-title">
            <h2>Releases</h2>
          </div>
          <div className="collections">
            {artist.albums.map((t) => (
              <button key={t.id} onClick={() => navigate("album-" + t.id)}>
                <img loading="lazy" src={t.coverUrl} alt="" />
                <b>{t.title}</b>
                <small>{t.year}</small>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function TrackCollection({
  entry,
  saved = false,
}: {
  entry: Playlist;
  saved?: boolean;
}) {
  const { music, library, update, open, navigate, importPlaylist } =
    useStudio();
  const { filtered: list, tools, custom } = useFilter(entry.tracks);
  const { rows, pager, first } = usePages(list);
  const [selection, choose] = useState<string[] | null>(null);
  const picked = list.filter((t) => selection?.includes(t.id));
  function replace(tracks: Track[]) {
    if (saved)
      return update({
        ...library,
        playlists: library.playlists.map((p) =>
          p === entry ? { ...p, tracks } : p,
        ),
      });
    if (entry.id === "liked") return update({ ...library, likes: tracks });
    const ids = new Set(tracks.map((t) => t.id));
    const removed = new Set(
      entry.tracks.filter((t) => !ids.has(t.id)).map((t) => t.id),
    );
    return update({
      ...library,
      history: tracks,
      listens: library.listens?.filter((t) => !removed.has(t.id)),
    });
  }
  function move(i: number, dir: number) {
    const next = [...entry.tracks];
    next.splice(i + dir, 0, ...next.splice(i, 1));
    void replace(next);
  }
  return (
    <>
      <div className="collection-head">
        {entry.tracks[0] && <img src={entry.tracks[0].coverUrl} alt="" />}
        <div>
          <small>
            {entry.folder && entry.folder + " · "}
            {entry.tracks.length} songs ·{" "}
            {lengthLabel(entry.tracks.reduce((sum, t) => sum + t.duration, 0))}
          </small>
          <h1>{entry.name}</h1>
          <div className="collection-actions">
            {list[0] && (
              <>
                <button
                  className="primary"
                  onClick={() => music.play(list[0]!, list, false, false)}
                >
                  <Play fill="currentColor" />
                  Play all
                </button>
                <button
                  title="Shuffle play"
                  onClick={() =>
                    music.play(
                      list[Math.floor(Math.random() * list.length)]!,
                      list,
                      false,
                      true,
                    )
                  }
                >
                  <Shuffle />
                </button>
              </>
            )}
            {saved && (
              <button title="Playlist options" onClick={() => open("manage")}>
                <Ellipsis />
              </button>
            )}
            <DownloadButton tracks={entry.tracks} />
            <ShareButton
              item={{
                kind:
                  entry.source?.startsWith("MPRE") ||
                  entry.source?.startsWith("spotify:album:")
                    ? "album"
                    : "playlist",
                title: entry.name,
                tracks: entry.tracks,
                source:
                  entry.source?.startsWith("MPRE") ||
                  entry.source?.startsWith("spotify:album:")
                    ? entry.source
                    : undefined,
              }}
            />
            {entry.source && (
              <button
                className="text-btn"
                onClick={() => importPlaylist(entry.source)}
              >
                Refresh from{" "}
                {entry.source.startsWith("spotify:") ? "Spotify" : "YouTube"}
              </button>
            )}
            {!!entry.unmatched?.length && (
              <button
                className="text-btn"
                onClick={() => importPlaylist(entry.id)}
              >
                Match {entry.unmatched.length} remaining{" "}
                {entry.unmatched.length === 1 ? "song" : "songs"}
              </button>
            )}
            {entry.id === "history" && (
              <>
                <button className="text-btn" onClick={() => open("stats")}>
                  Stats
                </button>
                <button
                  className="text-btn"
                  onClick={() => {
                    if (confirm("Clear history and listening stats?"))
                      update({ ...library, history: [], listens: [] });
                  }}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {!entry.tracks.length ? (
        <div className="empty">
          <ListMusic />
          <p>
            {saved
              ? "Use the song menu to add tracks."
              : entry.id === "liked"
                ? "Tap a heart to save songs here."
                : "Songs you play will appear here."}
          </p>
          <button className="primary" onClick={() => navigate("search")}>
            Find music
          </button>
        </div>
      ) : (
        <>
          <div className="list-controls">
            {tools}
            <button
              className="text-btn"
              onClick={() => choose(selection ? null : [])}
            >
              {selection ? "Done" : "Select"}
            </button>
          </div>
          {pager}
          {selection ? (
            <>
              <div className="compact">
                <button
                  onClick={() =>
                    choose(
                      picked.length === list.length
                        ? []
                        : list.map((t) => t.id),
                    )
                  }
                >
                  Toggle all · {picked.length}
                </button>
                <button
                  disabled={!picked.length}
                  onClick={() => music.addMany(picked)}
                >
                  Queue
                </button>
                <button
                  disabled={!picked.length}
                  onClick={() => music.addMany(picked, true)}
                >
                  Play next
                </button>
                {saved && custom && (
                  <button
                    disabled={
                      !!picked.length || list.length !== entry.tracks.length
                    }
                    onClick={() => replace(list)}
                  >
                    Save order
                  </button>
                )}
                <button
                  disabled={!picked.length}
                  onClick={async () => {
                    if (
                      confirm(
                        "Remove " +
                          picked.length +
                          " songs from " +
                          entry.name +
                          "?",
                      ) &&
                      (await replace(
                        entry.tracks.filter((t) => !picked.includes(t)),
                      ))
                    )
                      choose(null);
                  }}
                >
                  Remove
                </button>
              </div>
              {rows.map((t, i) => (
                <div className="queue-row" key={t.id}>
                  <input
                    type="checkbox"
                    aria-label={"Select " + t.title}
                    checked={selection.includes(t.id)}
                    onChange={(e) =>
                      choose(
                        e.target.checked
                          ? [...selection, t.id]
                          : selection.filter((id) => id !== t.id),
                      )
                    }
                  />
                  <span className="labels">
                    <b>{t.title}</b>
                    <small>{t.artist}</small>
                  </span>
                  {saved && !custom && (
                    <>
                      <button
                        title="Move up"
                        disabled={!(first + i)}
                        onClick={() => move(first + i, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        title="Move down"
                        disabled={first + i === list.length - 1}
                        onClick={() => move(first + i, 1)}
                      >
                        <ArrowDown />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </>
          ) : (
            <SongList list={list} rows={rows} />
          )}
          {!list.length && <p>No songs match this filter.</p>}
        </>
      )}
    </>
  );
}

export function ManagePlaylist() {
  const { page, library, navigate, open, update, music } = useStudio();
  const entry = library.playlists.find((p) => p.id === page);
  const [name, rename] = useState(entry?.name || "");
  const [folder, move] = useState(entry?.folder || "");
  const [pinned, pin] = useState(!!entry?.pinned);
  if (!entry) return <p>Playlist removed.</p>;
  return (
    <div className="stack">
      <h2>Playlist options</h2>
      <label>
        Playlist name
        <input
          maxLength={50}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <label>
        Folder
        <input
          maxLength={40}
          placeholder="No folder"
          list="folders"
          value={folder}
          onChange={(e) => move(e.target.value)}
        />
      </label>
      <datalist id="folders">
        {Array.from(
          new Set(library.playlists.map((p) => p.folder).filter(Boolean)),
        ).map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <button
        className="action suggest-toggle motion-toggle"
        role="switch"
        aria-checked={pinned}
        onClick={() => pin(!pinned)}
      >
        Pin playlist
        <span />
      </button>
      <button
        className="primary"
        disabled={!name.trim()}
        onClick={async () => {
          if (
            await update({
              ...library,
              playlists: library.playlists.map((p) =>
                p === entry
                  ? {
                      ...entry,
                      name: name.trim(),
                      folder: folder.trim(),
                      pinned,
                    }
                  : p,
              ),
            })
          )
            open("");
        }}
      >
        Save changes
      </button>
      <details>
        <summary>More actions</summary>
        <button
          className="action"
          onClick={() => {
            music.addMany(entry.tracks);
            open("");
          }}
        >
          Add to queue
        </button>
        <button
          className="action"
          onClick={async () => {
            const id = "list-" + Date.now();
            if (
              await update({
                ...library,
                playlists: [
                  {
                    name: (entry.name + " copy").slice(0, 50),
                    id,
                    tracks: uniqueTracks(entry.tracks),
                  },
                  ...library.playlists,
                ],
              })
            )
              navigate(id);
          }}
        >
          Duplicate playlist
        </button>
        <button
          className="action"
          onClick={() => {
            const link = document.createElement("a");
            link.download = entry.name + ".csv";
            link.href = URL.createObjectURL(
              new Blob([playlistCSV(entry.tracks)], { type: "text/csv" }),
            );
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}
        >
          Export CSV
        </button>
        <button
          className="action"
          onClick={() => exportJSON(entry.name, { ...entry })}
        >
          Export JSON
        </button>
        <button
          className="action"
          onClick={async () => {
            if (
              confirm("Delete this playlist?") &&
              (await update({
                ...library,
                playlists: library.playlists.filter((p) => p !== entry),
              }))
            )
              navigate("library");
          }}
        >
          Delete playlist
        </button>
      </details>
    </div>
  );
}
