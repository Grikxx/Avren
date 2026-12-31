import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  ChartNoAxesColumn,
  Disc3, DiscAlbum, Podcast, ChevronRight,
  Download,
  Ellipsis,
  Heart,
  Import,
  ListMusic,
  Pin,
  Play,
  Plus,
  Shuffle, Share2, RefreshCw, ListChecks, Check, Pencil, Trash2, ListPlus, Copy, FileDown, ArrowLeft,
  Users,
} from "lucide-react";
import {isAlbum, isPlaylist, collectionKind, releaseLabel, trackCount, type PlayOrigin, type ReleaseKind, type Playlist, type Track, lengthLabel } from "@/lib/catalog";
import { listeningHistory, buildRecentGroups, type RecentItem } from "@/lib/history-groups";
import { api, message } from "@/lib/api";
import { getArtistNameHint, getEntityRawId, rememberEntityRawId, rememberArtistNameHint } from "@/lib/search-client";
import type { ArtistPage } from "@/lib/artist-directory";
import { AllMusic } from "./all-music";
import { groupSongs, splitVersions } from "@/lib/recordings";
import { trackCoverUrl } from "@/lib/cover";
import { hasLocalMetaBridge } from "@/lib/device-meta";
import { useStudio } from "@/lib/studio";
import { uniqueTracks } from "@/lib/playback";
import { playlistCSV } from "@/lib/playlist-data";
import { ContinuousList, useFilter } from "./list-tools";
import { exportJSON } from "./extras";
import { DownloadButton } from "./downloads";
import { ShareButton } from "./social";
import {PlaylistArt,CoverEditor,CoverImage} from "./artwork";
import {ArtistLinks,Artists,FollowButton} from "./artists";
import { Row, SongList } from "./browse";
import { askConfirm } from "./app-dialog";
import { StationButton } from "./song-mixes";

function byPin(a: Playlist, b: Playlist) {
  return Number(!!b.pinned) - Number(!!a.pinned);
}

export function Collection({ view }: { view?: string }) {
  const {
    library,
    page: currentPage,
    open,
    navigate,
    select,
    importPlaylist,
    importStatus,setCategory,
    downloads,
  } = useStudio();
  const page = view ?? currentPage;
  const [folder, choose] = useState("");
  const [q, filter] = useState("");
  const [alphabetical, sort] = useState(false);
  const entry = library.playlists.find((p) => p.id === page);
  if (entry) return <TrackCollection entry={entry} saved />;
  if (page === "history") return <HistoryView />;
  if (page === "liked")
    return (
      <TrackCollection
        entry={{ id: page, name: "Liked Songs", tracks: library.likes }}
      />
    );
  if (/^(artist|album|ep|single|podcast|playlist)-/.test(page)) return <Release key={page}/>;
  if(page==="artists") return <Artists/>;
  const albums = page === "albums";
  const section = albums ? "album" : page === "eps" ? "ep" : page === "podcasts" ? "podcast" : null;
  const label = section ? releaseLabel[section] + "s" : "Playlists";
  const catalog = library.playlists.filter(p => albums ? isAlbum(p) : section ? collectionKind(p) === section : isPlaylist(p));
  const folders = [
    ...new Set(catalog.flatMap((p) => (p.folder ? [p.folder] : []))),
  ].sort();
  const collections = catalog
    .filter(
      (p) =>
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
        <h1>{section ? "Saved " + (section === "ep" ? label : label.toLowerCase()) : "Your library"}</h1>
        {section ? <button className="primary" onClick={()=>{setCategory(section);navigate("search")}}>Find {section === "ep" ? label : label.toLowerCase()}</button> : <button className="primary" onClick={() => importPlaylist()}>
          <Import />
          Import playlist
        </button>}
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
      {!section && (
        <div className="library-shortcuts">
          <button onClick={() => navigate("liked")}>
            <Heart /> Liked Songs <small>{library.likes.length}</small>
          </button>
          <button onClick={() => navigate("artists")}>
            <Users /> Followed artists <small>{library.artists?.length??0}</small>
          </button>
          <button onClick={() => navigate("albums")}>
            <Disc3 /> Albums <small>{library.playlists.filter(isAlbum).length}</small>
          </button>
          <button onClick={() => navigate("eps")}><DiscAlbum /> EPs <small>{library.playlists.filter(p=>p.kind==="ep").length}</small></button>
          <button onClick={() => navigate("podcasts")}><Podcast /> Podcasts <small>{library.playlists.filter(p=>collectionKind(p)==="podcast").length}</small></button>
          <button onClick={() => navigate("stats")}>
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
      {!section && (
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
      {(catalog.length > 0 || !!folders.length) && (
        <div className="compact list-tools">
          <input
            value={q}
            onChange={(e) => filter(e.target.value)}
            type="search"
            aria-label={"Filter " + (section === "ep" ? label : label.toLowerCase())} placeholder={"Filter " + (section === "ep" ? label : label.toLowerCase())}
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
      {!collections.length && (folder || q ? <p>No matches.</p> :
        <div className="collection-start">
          <div aria-hidden="true">
            {["Night train","Sunset","Into orbit"].map((name,i) => <PlaylistArt key={name} entry={{id:String(i),name,tracks:[]}}/>)}
          </div>
          <h2>{section ? "Your " + (section === "ep" ? "EPs" : label.toLowerCase()) : "Make your first playlist"}</h2>
          <p>{section ? "Save " + (section==="ep"?"an EP":section==="album"?"an album":"a podcast") + " from Search to keep it here." : "Start from scratch or import a playlist you already love."}</p>
          <button className="secondary" onClick={()=>{ if(section){setCategory(section);navigate("search")}else{select(null);open("new")} }}>
            {section ? "Open search" : "Create playlist"}<ChevronRight/>
          </button>
        </div> )}
      <div className="collections artwork-grid">
        {collections.map((p) => (
          <button key={p.id} onClick={() => navigate(p.id)}>
            <PlaylistArt entry={p}/>
            <b>
              {p.pinned && <Pin size={14} />} {p.name}
            </b>
            <small>
              {p.folder && p.folder + " · "}
              {trackCount(p)}
            </small>
          </button>
        ))}
      </div>
      {!section && <Artists preview/>}
    </>
  );
}

type Artist = ArtistPage;
function Releases({ releases }: {releases: Artist["albums"]}) {
  const {navigate}=useStudio();
  const [filter, setFilter] = useState<ReleaseKind | "all">("all");
  const kinds = (["album","ep","single"] as const).filter(k => releases.some(a=>(a.kind ?? "album")===k));
  const visible = releases.filter(a => filter === "all" || (a.kind ?? "album") === filter)
    .sort((a,b) => Number(b.year ?? 0) - Number(a.year ?? 0));
  return <section className="discography">
    <div className="section-title"><h2>Releases</h2>
      <span>{visible.length}</span>
    </div>
    {kinds.length>1 && <div className="compact filters" role="group" aria-label="Release types">
      <button aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>All</button>
      {kinds.map(k=><button key={k} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{releaseLabel[k]}s</button>)}
    </div>}
    <div className="release-grid">
      {visible.map(t => <button key={t.id} title={t.title} onClick={()=>{if (t.providerId) rememberEntityRawId(t.id,t.providerId); rememberArtistNameHint(t.id, t.title); navigate((t.kind??"album")+"-"+t.id);}}>
        <span className="release-art"><CoverImage entity={"release:" + t.id} url={t.coverUrl} size={512}/><i><ChevronRight/></i></span>
        <b dir="auto">{t.title}</b>
        <small>{t.year && t.year+" · "}{releaseLabel[t.kind ?? "album"]}</small>
      </button>)}
    </div>
  </section>
}
function Release() {
  const { page, music, navigate, library, update, notify, revision, directory, viewArtist, incognito } = useStudio();
  const [artist, setArtist] = useState<Artist>();
  const [album, setAlbum] = useState<Playlist>();
  const [error, fail] = useState("");
  const allMusic = page.startsWith("artist-all-");
  const source = page.slice(allMusic ? "artist-all-".length : page.indexOf("-") + 1);
  const followed = library.artistProfiles?.find(a => a.id && directory.resolve(a.id) === directory.resolve(source));
  const savedAlbum = library.playlists.find(p => p.source === source);
  useEffect(() => {
    const savedArtist = page.startsWith("artist-") ? directory.get(source) : undefined;
    setArtist(savedArtist);
    if (savedArtist && (directory.fresh(source) || !navigator.onLine)) return;
    setAlbum(undefined);
    fail("");
    const request = new AbortController();
    const isArtist = page.startsWith("artist-");
    const isPlaylistPage = page.startsWith("playlist-");
    const pageKind = page.startsWith("ep-") ? "ep" : page.startsWith("single-") ? "single" : page.startsWith("podcast-") ? "podcast" : isPlaylistPage ? "playlist" : "album";
    const detail = !isArtist ? directory.release(source) : undefined;
    const nameHint = detail?.title ?? getArtistNameHint(source) ?? followed?.name;
    const rawId = detail?.providerId ?? getEntityRawId(source);
    if (!navigator.onLine && isArtist && nameHint) {
      const songs = [...library.likes, ...library.history, ...library.playlists.flatMap(p => p.tracks)]
        .filter(t => directory.credited(source, nameHint, t));
      const albums = library.playlists.flatMap(p =>
        p.kind && p.source && p.tracks.some(t => directory.credited(source, nameHint, t))
          ? [{ id: p.source, title: p.name, kind: p.kind, coverUrl: p.cover || p.tracks[0]?.coverUrl || "" }] : []);
      setArtist({ name: nameHint, coverUrl: followed?.coverUrl, tracks: groupSongs(songs), albums, partial: true });
      return;
    }
    const cached = !isArtist && !isPlaylistPage ? directory.getRelease(source) : undefined;
    if (cached && detail) {
      setAlbum({ id: source, source, name: detail.title, kind: detail.kind, tracks: cached });
      return;
    }
    if (!navigator.onLine) {
      if (savedAlbum) setAlbum(savedAlbum);
      else fail("Connect to load this catalog.");
      return;
    }
    const pending = isArtist
      ? (async () => {
          const publish = (page: Artist) => {
            if (request.signal.aborted) return;
            if (rawId) directory.providerAlias(source, rawId);
            const result = directory.remember(source, page);
            rememberArtistNameHint(source, result.name);
            result.relatedArtists?.forEach(r => {
              rememberArtistNameHint(r.id, r.name);
              if (r.providerId) rememberEntityRawId(r.id, r.providerId);
            });
            result.albums.forEach(a => {
              rememberArtistNameHint(a.id, a.title);
              if (a.providerId) rememberEntityRawId(a.id, a.providerId);
            });
            setArtist(result);
          };
          const profile = await api<Artist>(
            "artist", { id: source, name: nameHint, providerId: rawId }, request.signal,
          );
          if (request.signal.aborted) return;
          publish(profile);
          const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
          if (hasLocalMetaBridge() && navigator.onLine && !saveData && !incognito) {
            const { enrichProfile } = await import("@/lib/device-music");
            if (!request.signal.aborted) await enrichProfile(source, profile, request.signal, publish);
          }
        })()
      : (async () => {
          const data = await api<Playlist>(
            "playlist",
            {
              source,
              ...(nameHint ? { name: nameHint } : {}),
              ...(rawId ? { providerId: rawId } : {}),
              ...(/^(sv_|dz_|MPRE)/.test(source) ? { kind: pageKind } : {}),
            },
            request.signal,
          );
          if (request.signal.aborted) return;
          if (!isPlaylistPage && detail) directory.saveRelease(source, data.tracks);
          setAlbum(data);
        })();
    pending.catch((e) => {
      if (!request.signal.aborted) fail(message(e));
    });
    return () => request.abort();
  }, [source, page, library, followed, savedAlbum, revision, directory, incognito]);
  const { main: list, versions } = useMemo(() => {
    if (artist) return splitVersions(artist.tracks, "");
    const rows = album?.tracks ?? [];
    return /^(album|ep|single)-/.test(page) ? splitVersions(groupSongs(rows), "") : { main: rows, versions: [] };
  }, [artist, album, page]);
  const release = artist || album;
  if (!release) return <p role="status">{error || "Loading music…"}</p>;
  if (artist && allMusic) return <AllMusic artist={artist} id={directory.resolve(source)}/>;
  const isPlaylistPage = page.startsWith("playlist-");
  const kind: ReleaseKind = page.startsWith("ep-") ? "ep" : page.startsWith("podcast-") ? "podcast" : page.startsWith("single-") ? "single" : album?.kind ?? "album";
  const type = isPlaylistPage ? "Playlist" : releaseLabel[kind];
  const noun = !isPlaylistPage && kind==="ep" ? type : type.toLowerCase();
  const saved = library.playlists.find((p) => p.source === source);
  const origin: PlayOrigin | undefined = !artist
    ? {
        id: saved ? saved.id : page,
        name: saved ? saved.name : release.name,
        kind: saved ? collectionKind(saved) : isPlaylistPage ? "playlist" : kind,
        coverUrl: album?.cover || (list[0] && trackCoverUrl(list[0])),
        source,
      }
    : undefined;

  async function save() {
    const id = "list-" + Date.now();
    if (
      await update({
        ...library,
        playlists: [
          { name: release!.name, source, id, tracks: album?.tracks ?? list, ...(isPlaylistPage ? {} : { kind }) },
          ...library.playlists,
        ],
      })
    ) {
      notify(type+" saved");
      navigate(id);
    }
  }
  return (
    <>
      <div className={"collection-head"+(artist?" artist-head":"")}>
        <CoverImage entity={artist ? "artist:" + directory.resolve(source) : "release:" + source}
          url={artist ? artist.coverUrl || followed?.coverUrl : album?.cover || directory.release(source)?.coverUrl || list[0]?.coverUrl} size={1080}/>
        <div>
          <small>{artist ? "Artist" : list[0] && <>{type} · {kind==="podcast" ? list[0].artist : <ArtistLinks track={list[0]} />}</>}</small>
          <h1>{release.name}</h1>
          <div className="collection-actions">
            {!!list[0] && (
              <button
                className="primary"
                onClick={() => music.play(list[0]!, list, false, false, undefined, origin)}
              >
                <Play /> Play all
              </button>
            )}
            {artist && <button className="secondary" onClick={() => navigate("artist-all-" + directory.resolve(source))}>
              <ListMusic/> All music
            </button>}
            {artist && <StationButton artist={{name:artist.name,id:/^UC[\w-]{22}$/.test(source)?source:undefined}} songs={list}/>}
            {artist ? (
              <FollowButton profile={{name:artist.name,id:directory.resolve(source),coverUrl:artist.coverUrl}}/>
            ) : saved ? (
              <button className="secondary" onClick={() => navigate(saved.id)}>
                View saved {noun}
              </button>
            ) : (
              <button className="secondary" onClick={save}>
                Save {noun}
              </button>
            )}
            <DownloadButton tracks={list} />
            <ShareButton
              item={{
                kind: artist ? "artist" : kind,
                title: release.name,
                tracks: list,
                source: artist ? directory.resolve(source) : source,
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

      {!artist && kind==="podcast" && <div className="section-title"><h2>Episodes</h2><span>{list.length}</span></div>}
      {!!artist?.albums.length && <Releases releases={artist.albums}/>}
      {artist && !!list.length && <div className="section-title"><h2>Songs</h2><span>{list.length}</span></div>}
      <SongList list={list} origin={origin} />
      {!!versions.length && <details className="song-versions">
        <summary>Other versions ({versions.length})</summary>
        <SongList list={versions}/>
      </details>}
      {!!artist?.relatedArtists?.length && (
        <section className="discography">
          <div className="section-title"><h2>Fans also like</h2><span>{artist.relatedArtists.length}</span></div>
          <div className="h-shelf">
            {artist.relatedArtists.map((rel) => (
              <button
                key={rel.id}
                className="h-card artist"
                onClick={() => viewArtist(rel.name, rel.id)}
              >
                <span className="h-art"><CoverImage entity={"artist:" + directory.resolve(rel.id)} url={rel.coverUrl} size={512}/></span>
                <b dir="auto">{rel.name}</b>
                <small>Artist</small>
              </button>
            ))}
          </div>
        </section>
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
  const { music, library, update, open, navigate, rowHeight } = useStudio();
  const kind = collectionKind(entry);
  const origin: PlayOrigin | undefined =
    entry.id !== "liked" && entry.id !== "history"
      ? {
          id: entry.id,
          name: entry.name,
          kind,
          coverUrl: entry.tracks[0]?.coverUrl,
          source: entry.source,
        }
      : undefined;
  const { filtered: list, tools, custom } = useFilter(entry.tracks);
  const duration=useMemo(()=>lengthLabel(entry.tracks.reduce((sum,t)=>sum+t.duration,0)),[entry.tracks]);
  const [selection, choose] = useState<string[] | null>(null);
  const selected = useMemo(()=> new Set(selection),[selection]);
  const picked=useMemo(()=>selected.size?list.filter(t=>selected.has(t.id)):[],[list,selected]);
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
      <div className="collection-head playlist-head">
        {saved?<button className="edit-image" title="Change playlist cover" onClick={()=>open("edit")}><PlaylistArt entry={entry} size={1080}/><Pencil/></button>:<PlaylistArt entry={entry} size={1080}/>}
        <div>
          <small>
            {entry.folder && entry.folder + " · "}
            {kind!=="playlist" && releaseLabel[kind]+" · "}{trackCount(entry)}{entry.tracks.length>0 && " · "+duration}
          </small>
          <h1>{entry.name}</h1>
          <div className="collection-actions">
            {list[0] && (
              <>
                <button
                  className="primary"
                  onClick={() => music.play(list[0]!, list, false, false, undefined, origin)}
                >
                  <Play fill="currentColor" />
                  Play all
                </button>
                <button
                  title="Shuffle play"
                  onClick={() => music.shufflePlay(list, origin)}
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
            {!saved && <><DownloadButton tracks={entry.tracks}/><ShareButton item={{kind:"playlist",title:entry.name,tracks:entry.tracks}}/></>}
            {entry.id === "history" && (
              <>
            <button className="text-btn" onClick={() => navigate("stats")}>
                  Stats
                </button>
                <button
                  className="text-btn"
                  onClick={async () => {
                    if (await askConfirm("Clear history and listening stats?", { okLabel: "Clear" }))
                      void update({ ...library, history: [], listens: [] });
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
        <div>
          <div className="list-controls" onChange={(event) => {
            // Show the first result without bringing the cover back over a pinned filter.
            const group = event.currentTarget.parentElement!;
            const main = group.closest("main");
            if (main && group.getBoundingClientRect().top < main.getBoundingClientRect().top)
              group.scrollIntoView({ block: "start" });
          }}>
            {tools}
            <button
              className="text-btn"
              aria-pressed={!!selection}
              onClick={() => choose(selection ? null : [])}
            >
              {selection ? <Check /> : <ListChecks />}
              {selection ? "Done" : "Select"}
            </button>
            {selection && (
              <div className="compact bulk-tools">
                <button
                  onClick={() =>
                    choose(
                      picked.length === list.length
                        ? []
                        : list.map((t) => t.id),
                    )
                  }
                >
                  {picked.length && picked.length === list.length ? "Clear" : "Select all"} · {picked.length}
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
                    const removing = new Set(picked.map((track) => track.id));
                    if (
                      (await askConfirm(
                        "Remove " +
                          picked.length +
                          (picked.length === 1 ? " song from " : " songs from ") +
                          entry.name +
                          "?",
                        { okLabel: "Remove" },
                      )) &&
                      (await replace(
                        entry.tracks.filter((t) => !removing.has(t.id)),
                      ))
                    )
                      choose(null);
                  }}
                >
                  Remove
                </button>
              </div>
            )}
          </div>
          {selection ? (
              <ContinuousList items={list} height={rowHeight} className="playlist-selection">{(t,i) => (
                <div className="queue-row" key={t.id}>
                  <input
                    type="checkbox"
                    aria-label={"Select " + t.title}
                    checked={selected.has(t.id)}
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
                    <small><ArtistLinks track={t} /></small>
                  </span>
                  {saved && !custom && (
                    <>
                      <button
                        title="Move up"
                        disabled={!i}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        title="Move down"
                        disabled={i === list.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown />
                      </button>
                    </>
                  )}
                </div>
              )}</ContinuousList>
          ) : (
            <SongList list={list} numbered origin={origin}/>
          )}
          {!list.length && <p>No songs match this filter.</p>}
        </div>
      )}
    </>
  );
}

function HistoryView() {
  const { music, library, update, navigate, rowHeight } = useStudio();
  const items = useMemo(() => listeningHistory(library), [library]);
  const songs = useMemo(() => uniqueTracks(items.map(item => item.track)), [items]);
  const total = items.length;
  const [timeline, setTimeline] = useState(false);
  const [collapsed, collapse] = useState<Record<string,boolean>>({});
  const groups = useMemo(()=>buildRecentGroups(library, items), [library,items]);
  const rows = useMemo(() => {
    const output: RecentItem[] = [];
    if (timeline) return items.map((entry): RecentItem => ({ type:"track", id:entry.id, track:entry.track, entry }));
    for (const group of groups) {
      output.push(group);
      if (group.type === "collection" && !collapsed[group.id]) {
        for (const entry of group.plays)
          output.push({ type:"track", id:entry.id, track:entry.track, entry });
      }
    }
    return output;
  }, [groups, collapsed, items, timeline]);
  return (
    <>
      <div className="collection-head playlist-head">
        <PlaylistArt entry={{ id: "history", name: "History", tracks: songs }} size={1080} />
        <div>
          <small>{total} {total === 1 ? "play" : "plays"}</small>
          <h1>History</h1>
          <div className="collection-actions">
            {songs[0] && (
              <>
                <button
                  className="primary"
                  onClick={() => music.play(songs[0]!, songs, false, false)}
                >
                  <Play fill="currentColor" />
                  Play all
                </button>
                <button
                  title="Shuffle play"
                  onClick={() => music.shufflePlay(songs)}
                >
                  <Shuffle />
                </button>
              </>
            )}
            <DownloadButton tracks={songs} />
            <ShareButton item={{ kind: "playlist", title: "History", tracks: songs }} />
            <button className="text-btn" onClick={() => navigate("stats")}>Stats</button>
            <button
              className="text-btn"
              onClick={async () => {
                if (await askConfirm("Clear history and listening stats?", { okLabel: "Clear" }))
                  void update({ ...library, history: [], listens: [] });
              }}
            >
              Clear
            </button>
          </div>
        </div>
      </div>
      {!items.length ? (
        <div className="empty">
          <ListMusic />
          <p>Songs you play will appear here.</p>
          <button className="primary" onClick={() => navigate("search")}>Find music</button>
        </div>
      ) : (
        <>
          <div className="mix-filters history-mode" role="group" aria-label="History view">
            <button aria-pressed={!timeline} onClick={()=>setTimeline(false)}>By playlist</button>
            <button aria-pressed={timeline} onClick={()=>setTimeline(true)}>Timeline</button>
          </div>
          <ContinuousList items={rows} height={rowHeight} className={"song-list play-history" + (timeline ? "" : " grouped")}>
            {item => item.type === "track"
              ? <Row key={item.id} historyItem={item.entry} track={item.track} list={songs}/>
              : <button key={item.id} className="recent-collection-row history-toggle"
                  aria-expanded={!collapsed[item.id]}
                  onClick={()=>collapse(old=>({...old,[item.id]:!old[item.id]}))}>
                  <span className="recent-collection-art">{item.playlist ? <PlaylistArt entry={item.playlist}/> :
                    <CoverImage url={item.origin.coverUrl || item.tracks[0]?.coverUrl || "/art/records.jpg"}/>}</span>
                  <span className="labels"><b>{item.origin.name}</b><small>{item.tracks.length} {item.tracks.length === 1 ? "song" : "songs"} · {item.plays.length} {item.plays.length === 1 ? "play" : "plays"}</small></span>
                  <ChevronRight size={17}/>
                </button>}
          </ContinuousList>
        </>
      )}
    </>
  );
}

export function ManagePlaylist() {
  const { page, library, navigate, open, update, music,panel,importPlaylist,shareOptions,notify } = useStudio();
  const entry = library.playlists.find((p) => p.id === page);
  const [name, rename] = useState(entry?.name || "");
  const [folder, move] = useState(entry?.folder || "");
  const [pinned, pin] = useState(!!entry?.pinned);
  const [cover,change]=useState(entry?.cover);
  if (!entry) return <p>Playlist removed.</p>;
  if(panel==="edit") return (
    <div className="stack">
      <h2><button title="Back to playlist options" onClick={()=>open("manage")}><ArrowLeft/></button>Edit playlist</h2>
      <CoverEditor entry={{...entry, name}} cover={cover} onChange={change}/>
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
                      name: name.trim(),cover,
                      folder: folder.trim(),
                      pinned,
                    }
                  : p,
              ),
            })
          ) {open(""); notify("Playlist updated");}
        }}
      >
        Save changes
      </button>
    </div>
  );
  return <div className="playlist-actions">
    <div className="track-info"><PlaylistArt entry={entry}/><div className="labels"><b>{entry.name}</b><small>Playlist options</small></div></div>
    <button className="action" onClick={()=>open("edit")}><Pencil/> Edit details</button>
    <DownloadButton tracks={entry.tracks} menu/>
    {!!entry.tracks.length && <button className="action" onClick={()=>shareOptions({kind:collectionKind(entry),title:entry.name,tracks:entry.tracks,cover:entry.cover,source:isPlaylist(entry)?undefined:entry.source})}><Share2/> Share {entry.kind==="ep"?"EP":collectionKind(entry)}</button>}
    {entry.source && <button className="action" onClick={()=>importPlaylist(entry.source)}><RefreshCw/>Refresh from {entry.source.startsWith("spotify:")?"Spotify":"YouTube"}</button>}
    {!!entry.unmatched?.length && <button className="action" onClick={()=>importPlaylist(entry.id)}><AudioLines/> Match {entry.unmatched.length} remaining {entry.unmatched.length===1?"song":"songs"}</button>}
    {!!entry.tracks.length && (
        <button
          className="action"
          onClick={() => {
            music.addMany(entry.tracks);
            open("");
          }}
        >
          <ListPlus/> Add to queue
        </button>)}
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
                    tracks: uniqueTracks(entry.tracks),cover:entry.cover,
                  },
                  ...library.playlists,
                ],
              })
            )
              navigate(id);
          }}
        >
          <Copy/> Duplicate playlist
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
          <FileDown/> Export CSV
        </button>
        <button
          className="action"
          onClick={() => exportJSON(entry.name, { ...entry })}
        >
          <FileDown/> Export JSON
        </button>
        <button
          className="action"
          onClick={async () => {
            if (
              (await askConfirm("Delete this playlist?", { okLabel: "Delete" })) &&
              (await update({
                ...library,
                playlists: library.playlists.filter((p) => p !== entry),
              }))
            )
              navigate("library");
          }}
        >
          <Trash2/> Delete playlist
        </button>
    </div>;
}
