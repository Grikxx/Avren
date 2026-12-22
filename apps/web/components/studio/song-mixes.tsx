import { useMemo } from "react";
import {
  ArrowUpRight, ChevronRight, Disc3, Headphones, LoaderCircle, Radio,
  Sparkles, Users, Waves,
} from "lucide-react";
import { mixArtists, songStyle, type MixRequest } from "@/lib/mixes";
import { spotlights, type ArtistProfile, type Track } from "@/lib/catalog";
import { normalized } from "@/lib/credits";
import { useStudio } from "@/lib/studio";
import { Artwork } from "./artwork";

export function StationList({ songs }: { songs: Track[] }) {
  const { music, library } = useStudio();
  const artists = useMemo(() => {
    const profiles = new Map<string, ArtistProfile>();
    for (const t of [...songs.slice(0, 20), ...spotlights.flatMap(s => s.tracks)]) {
      const artist = mixArtists(t)[0];
      if (!artist || profiles.has(normalized(artist.name))) continue;
      const photo = spotlights.find(s => s.name === artist.name)?.photo;
      const profile = library.artistProfiles?.find(p => p.name === artist.name);
      profiles.set(normalized(artist.name), {
        ...artist, id: artist.id ?? profile?.id,
        coverUrl: photo ? "/art/" + photo + ".jpg" : profile?.coverUrl || t.coverUrl,
      });
      if (profiles.size === 3) break;
    }
    return [...profiles.values()];
  }, [songs, library.artistProfiles]);
  return <aside className="station-list">
    <h2><Radio/> Artist stations</h2>
    {artists.map(({ name, id, coverUrl }) => (
      <button key={name} aria-label={"Start " + name + " station"}
        title={"Start " + name + " station"} disabled={!!music.mixPending}
        onClick={() => void music.startMix({ mode: "station", artist: { name, id }, songs })}>
        <img alt="" draggable={false} src={coverUrl}/>
        <b>{name}</b>
        {music.mixPending === name ? <LoaderCircle className="buffering"/> : <ArrowUpRight/>}
      </button>
    ))}
  </aside>;
}

export function StationButton({ artist, songs }: {artist: ArtistProfile; songs: Track[]}) {
  const { music } = useStudio();
  return <button className="secondary" disabled={!!music.mixPending}
    onClick={() => void music.startMix({mode: "station", artist: { name: artist.name, id: artist.id }, songs})}>
    {music.mixPending === artist.name ? <LoaderCircle className="buffering"/> : <Radio/>}
    Start station
  </button>;
}

export function StationControls() {
  const { music, open, user } = useStudio();
  const { station } = music.state;
  if (!station) return null;
  const session = music.jam.session;
  return <div className="station-controls">
    <b><Radio/>{station.name} station</b>
    <div className="compact">
      <button onClick={() => open(user ? "jam" : "account")}><Users/>
        {session ? "Manage Jam" : "Listen together"}
      </button>
      {(!session || session.host === user?.name) && (
        <button onClick={() => music.apply({station: null})}>End station</button>
      )}
    </div>
  </div>;
}

export function SongMixes({ track }: { track: Track }) {
  const { music, open, user } = useStudio();
  const credits = mixArtists(track);
  const style = songStyle(track);
  const tags = [...style.moods, ...style.genres].join(" · ");
  const guest = music.jam.session && music.jam.session.host !== user?.name;
  const pending = music.mixPending;
  async function start(request: MixRequest) {
    if (await music.startMix(request)) open(request.mode === "station" ? "queue" : "");
  }
  function arrow(key: string) {
    return pending === key ? <LoaderCircle className="buffering"/> : <ChevronRight/>;
  }
  return <div className="song-mixes">
    <h2><Sparkles/> Song mixes</h2>
    <div className="mix-origin">
      <Artwork track={track}/>
      <span className="labels"><b>{track.title}</b><small>{track.artist}</small></span>
    </div>
    <StationControls/>
    {!!credits.length && <button className="mix-mode" disabled={!!pending} onClick={() => start({ mode: "artist", seed: track })}>
      <Users/><span><b>Artist mix</b><small>{credits.length > 1 ? "Alternate songs from " : "More songs by "}{credits.map(a => a.name).join(", ")}</small></span>{arrow("artist")}
    </button>}
    <button className="mix-mode" disabled={!!pending} onClick={() => start({ mode: "style", seed: track })}>
      <Waves/><span><b>Mood & genre mix</b><small>{tags || "Find a similar sound across artists"}</small></span>{arrow("style")}
    </button>
    {!!credits.length && !guest && <>
      <h3><Radio/> Artist stations</h3>
      <p>Keep one artist playing continuously. Invite friends to listen in a Jam.</p>
      {credits.map(artist => <button key={artist.name} className="mix-mode" disabled={!!pending}
        onClick={() => start({ mode: "station", artist, songs: [track] })}>
        <Disc3/><span><b>{artist.name}</b><small>Start station</small></span>{arrow(artist.name)}
      </button>)}
    </>}
    {guest && <p>Only the Jam host can start a station.</p>}
    {pending && <button className="secondary" onClick={music.cancelMix}><Headphones/>Cancel</button>}
  </div>;
}
