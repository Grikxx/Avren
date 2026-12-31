import { ChartNoAxesColumn, Check, ChevronRight, Plus, UserRound, Users } from "lucide-react";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useStudio } from "@/lib/studio";
import { spotlights, type ArtistProfile, type Track } from "@/lib/catalog";
import { songArtists } from "@/lib/credits";
import { CoverImage } from "./artwork";

export function ArtistLinks({ track }: { track: Track }) {
  const { viewArtist, findingArtist } = useStudio();
  if (track.artist === "On this device") return track.artist;
  return (
    <span className="artist-links">
      {songArtists(track).map(({ name, id }, i) => (
        <Fragment key={id ?? name + i}>
          {i > 0 && ", "}
          <button
            type="button"
            title={"Open " + name + " profile"}
            aria-busy={findingArtist === name}
            onClick={() => viewArtist(name, id)}
          >{name}</button>
        </Fragment>
      ))}
    </span>
  );
}

export function PlayCount({ track }: { track: Track }) {
  const { playCount } = useStudio();
  const label = playCount(track);
  return label ? (
    <span className="public-plays" title={/views?$/i.test(label) ? "YouTube video views" : "YouTube Music plays"}>
      <ChartNoAxesColumn aria-hidden="true" />{label}
    </span>
  ) : null;
}

// Keep the artist and artwork buttons separate from the title's hit area.
export function SongInfo({
  track, children, onClick, onHover, subtitle, active = false, action, counts,
}: {
  track: Track;
  children: ReactNode;
  onClick: () => void;
  onHover?: (track?: Track) => void;
  subtitle?: ReactNode;
  active?: boolean;
  action?: string;
  counts?: boolean;
}) {
  const { music } = useStudio();
  const playing = music.state.playing && music.state.track.id === track.id;
  return (
    <div
      className={"track-info song-info" + (active ? " accent" : "")}
      onPointerEnter={() => onHover?.(track)}
      onPointerLeave={() => onHover?.()}
    >
      <button
        type="button"
        className="song-art"
        aria-label={action ?? (playing ? "Pause " : "Play ") + track.title}
        onClick={onClick}
      >
        {children}
      </button>
      <span className="labels">
        <b><button type="button" className="song-hit" onClick={onClick}>{track.title}</button></b>
        <small>{subtitle ?? <ArtistLinks track={track} />}</small>
        {counts && <PlayCount track={track}/>}
      </span>
    </div>
  );
}

export function FollowButton({profile,compact=false}:{profile:ArtistProfile;compact?:boolean}){
  const {following,follow}=useStudio();
  const on=following(profile.name,profile.id);
  return <button className="secondary follow-button" aria-label={(on?"Unfollow":"Follow")+(compact?" "+profile.name:"")} aria-pressed={on} onClick={()=>follow(profile)}>
    {on?<Check/>:<Plus/>}{on?"Following":"Follow"}
  </button>;
}

export function Artists({preview=false}:{preview?:boolean}) {
  const {library,navigate,viewArtist,directory}=useStudio();
  const [query,change]=useState("");
  const [sorted,sort]=useState(false);
  const people=useMemo(()=>{
    const profiles=new Map(library.artistProfiles?.map(a=>[a.name,a]));
    const names=library.artists ?? [];
    const missing=new Set(names.filter(n=>!profiles.get(n)?.id));
    if(missing.size){
      // Older backups have names only. Recover links from saved songs when possible.
      for(const source of [library.likes,library.history,...library.playlists.map(p=>p.tracks)]){
        if(!missing.size) break;
        for(const t of source){
          for (const { name, id } of songArtists(t)) {
            if (!missing.has(name)) continue;
            const old = profiles.get(name);
            profiles.set(name, { name, id, coverUrl: old?.coverUrl || t.coverUrl });
            if (id) missing.delete(name);
          }
        }
      }
    }
    return names.map((name):ArtistProfile=>{
      const artist=profiles.get(name);
      const photo=spotlights.find(s=>s.name===name)?.photo;
      return {name,id:artist?.id,coverUrl:photo?"/art/"+photo+".jpg":artist?.coverUrl};
    });
  },[library]);
  if (preview && !people.length)return null;
  const visible=preview ? people.slice(0,6) : people.filter(a=>a.name.toLowerCase().includes(query.toLowerCase().trim()));
  if(sorted)visible.sort((a,b)=>a.name.localeCompare(b.name));
  return <>
    {preview?<div className="section-title"><h2>Followed artists</h2><button onClick={()=>navigate("artists")}>View all <ChevronRight/></button></div>:
    <div className="library-top"><h1>Followed artists</h1><button className="primary" onClick={()=>viewArtist("")}><Plus/> Find artists</button></div>}
    {!preview && !!people.length && <div className="compact list-tools">
      <input aria-label="Filter artists" type="search" placeholder="Filter artists" value={query} onChange={e=>change(e.target.value)}/>
      <button aria-pressed={sorted} onClick={()=>sort(!sorted)}>A–Z</button>
      <small>{visible.length} {visible.length===1?"artist":"artists"}</small>
    </div>}
    {!people.length && <div className="empty"><Users/><h2>Keep your artists close</h2><p>Follow an artist from Search, a song menu or their profile. Their music will be right here.</p></div>}
    {!!people.length && !visible.length && <p>No artists match this filter.</p>}
    <div className={"people"+(preview?" preview":"")}>
      {visible.map(profile=><article key={profile.name}>
        <button onClick={()=>viewArtist(profile.name,profile.id)} title={"View "+profile.name}>
          <span className="portrait">{profile.coverUrl?<CoverImage entity={profile.id ? "artist:" + directory.resolve(profile.id) : undefined} url={profile.coverUrl}/>:<UserRound/>}</span>
          <b>{profile.name}</b>
        </button>
        {!preview && <FollowButton profile={profile} compact/>}
      </article>)}
    </div>
  </>;
}
