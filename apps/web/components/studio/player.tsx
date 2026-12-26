import { useEffect,useRef, useState } from "react";
import {

  ListMusic,
  Maximize2,
  Minimize2,
  MonitorSpeaker,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  AudioLines,
  MicVocal,
  ChevronDown,
  Ellipsis,
  LoaderCircle,
  Radio, Sparkles,
} from "lucide-react";
import { isLocal } from "@/lib/local-audio";
import { browserBridge } from "@/lib/audio-cache";
import { usePosition } from "@/lib/use-player";
import { useStudio } from "@/lib/studio";
import { time } from "@/lib/catalog";
import {Artwork,RecordDisc} from "./artwork";
import { ArtistLinks, PlayCount, SongInfo } from "./artists";
import { Like } from "./browse";

export function Transport() {
  const { music } = useStudio();
  const { playing, shuffle, repeat, track,queue } = music.state;
  return (
    <div className="transport">
      <button
        title="Shuffle" disabled={!track.id}
        aria-pressed={shuffle}
        onClick={() => music.apply({ shuffle: !shuffle })}
      >
        <Shuffle />
      </button>
      <button title="Previous" disabled={!track.id} onClick={() => music.step(-1)}>
        <SkipBack fill="currentColor" />
      </button>
      <button
        className="play"
        title={playing ? "Pause" : "Play"}
        onClick={() => music.toggle()}
      >
        {playing && music.buffering ? (
          <LoaderCircle className="buffering" aria-label="Loading audio" />
        ) : playing ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <button title="Next" disabled={queue.length<2} onClick={() => music.step(1)}>
        <SkipForward fill="currentColor" />
      </button>
      <button
        title={["Repeat off", "Repeat all", "Repeat one"][repeat]}
        disabled={!track.id} aria-pressed={!!repeat}
        onClick={() =>
          music.apply({ repeat: repeat === 2 ? 0 : repeat === 1 ? 2 : 1 })
        }
      >
        {repeat === 2 ? <Repeat1 /> : <Repeat />}
      </button>
    </div>
  );
}
export function Timeline({ wave = false }: { wave?: boolean }) {
  const { music, design } = useStudio();
  const { track } = music.state;
  const elapsed = usePosition(music);
  const [scrub, setScrub] = useState<number>();
  const position = scrub ?? elapsed;
  const progress = (100 * position) / (track.duration || 1) + "% 100%";
  return (
    <div className="timeline">
      <time>{time(position)}</time>
      {wave && <span aria-hidden="true" className="phone-wave" style={{ backgroundSize: progress }}/>}
      <input
        aria-label="Seek"
        type="range"
        min={0}
        max={track.duration || 1}
        disabled={!track.duration}
        step="0.01"
        value={position}
        onChange={(e) => {
          if (e.target.matches(":active")) setScrub(+e.target.value);
          else music.apply({ position: +e.target.value });
        }}
        onPointerUp={(e) => {
          music.apply({ position: +e.currentTarget.value });
          setScrub(undefined);
        }}
        onPointerCancel={() => setScrub(undefined)}
        style={{ backgroundSize: progress }}
      />
      <time>{design.tracktime === "Remaining" ? "−" + time(Math.max(0, track.duration - position)) : time(track.duration)}</time>
    </div>
  );
}

export function NowPlaying() {
  const { music, open, menu, design } = useStudio();
  if (!music.expanded) return null;
  const { track } = music.state;
  return (
    <section className="listening" aria-label="Now playing">
      <button
        className="shrink"
        title="Close now playing"
        onClick={() => music.expand(false)}
      >
        <ChevronDown />
      </button>
      <img draggable={false} className="listening-wash" src={track.coverUrl} alt=""/>
      <div className="record-view" key={track.id}>
        {design.artwork !== "Vinyl" && <Artwork track={track} className="record-cover" size={1080}/>}
        {["Vinyl", "Sleeve"].includes(design.artwork) && <RecordDisc track={track}/>}
      </div>
      <div className="record-details">
        <small>
          {music.buffering
            ? "Loading audio…"
            : music.state.station
              ? music.state.station.name + " station" + (music.jam.session ? " · Jam" : "")
            : music.jam.session
              ? "Avren Jam · @" + music.jam.session.host
              : music.remote
                ? "Playing on another device"
                : "Now playing"}
        </small>
        <h1>{track.title}</h1>
        <p><ArtistLinks track={track} /></p>
        <PlayCount track={track}/>
        <div className="theater-controls"><Timeline/><Transport/></div>
        <div className="record-actions">
          {!isLocal(track) && <Like track={track}/>}
          {!isLocal(track) && <button title="Song mixes and stations" onClick={() => menu(track,"mix")}><Sparkles /></button>}
          <button title="Lyrics" onClick={() => open("lyrics")}>
            <MicVocal />
          </button>
          {!music.remote && (
            <button title="Sound settings" onClick={() => open("sound")}>
              <AudioLines />
            </button>
          )}
          <button title="Play queue" onClick={() => open("queue")}>
            <ListMusic />
          </button>
          {!isLocal(track) && (
            <button title="Song options" onClick={() => menu(track)}>
              <Ellipsis />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function Recovery() {
  const { music, navigate, setQuery } = useStudio();
  const { track } = music.state;
  if (!music.problem || music.remote) return null;
  return (
    <div role="alert" className="recovery compact">
      <span>
        {music.problem}
        {!isLocal(track) && browserBridge() && (
          <> For browser playback, open the signed-in desktop app and allow local network access.{" "}
            <a href="https://github.com/Grikxx/Avren/releases/tag/v1.0.0" target="_blank" rel="noreferrer">Get Avren</a>
          </>
        )}
      </span>
      <button onClick={() => music.apply({ playing: true })}>Retry</button>
      {music.state.queue.length > 1 && (
        <button onClick={() => music.step(1)}>Skip</button>
      )}
      {!isLocal(track) && (
        <button
          onClick={() => {
            music.dismissProblem();
            setQuery((track.title + " " + track.artist).slice(0, 256));
            navigate("search");
          }}
        >
          Other versions
        </button>
      )}
      <button
        onClick={() => {
          music.dismissProblem();
          navigate("local");
        }}
      >
        Local files
      </button>
      <button title="Dismiss error" onClick={music.dismissProblem}>
        ×
      </button>
    </div>
  );
}

export function Player() {
  const { music, open, navigate, panel, menu } = useStudio();
  const { track, volume } = music.state;
  const lastVolume = useRef(76);
  const expanded=music.expanded;
  const setExpanded=music.expand;
  useEffect(()=>{
    function shortcut(e:KeyboardEvent){
      if(panel || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable]")))return;
      if(track.id && e.key.toLowerCase()==="l") {e.preventDefault();open("lyrics");}
      if(e.key==="Escape" && expanded) setExpanded(false);
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[panel,open,track.id,expanded,setExpanded]);
  const target = music.live.devices.find((d) => d.id === music.live.active);
  function expand() {
    if (!track.id) return navigate("search");
    music.expand(!music.expanded);
  }
  return (
    <footer className={"player"+(track.id?"":" idle")}>
      {!panel && <Recovery />}
      <div className="now">
        {track.id ? (
          <SongInfo track={track} counts action={expanded ? "Close now playing" : "Now playing"} onClick={expand} subtitle={music.remote ? "On " + target?.label : undefined}>
            <Artwork key={track.id} className="now-art" track={track} />
          </SongInfo>
        ) : (
          <button className="track-info" onClick={expand}>
            <span className="now-art idle-art"><AudioLines/></span>
            <span className="labels"><b>Choose music</b><small>Open search</small></span>
          </button>
        )}
        {track.id && !isLocal(track) && <Like track={track} />}
        {track.id && !isLocal(track) && (
          <button className={"mix-shortcut" + (music.state.station ? " accent" : "")}
            aria-label="Song mixes and stations" title={music.state.station ? music.state.station.name + " station" : "Song mixes and stations"}
            onClick={() => menu(track,"mix")}>
            {music.state.station ? <Radio/> : <Sparkles/>}
          </button>
        )}
      </div>
      <div className="center">
        <Transport />
        <Timeline />
      </div>
      <div className="tools">
        {!!track.id && <button title="Lyrics" aria-keyshortcuts="L" className="lyrics-shortcut" aria-pressed={panel==="lyrics"} onClick={()=>open("lyrics")}><MicVocal/></button>}
        <button title="Queue" onClick={() => open("queue")}>
          <ListMusic />
        </button>
        <button
          title="Playback device"
          className={music.remote ? "accent" : ""}
          onClick={() => open("devices")}
        >
          <MonitorSpeaker />
        </button>
        <button
          title={volume ? "Mute" : "Unmute"}
          onClick={() => {
            if (volume) lastVolume.current = volume;
            music.apply({ volume: volume ? 0 : lastVolume.current });
          }}
        >
          {volume ? <Volume2 /> : <VolumeX />}
        </button>
        <input
          type="range"
          aria-label="Volume"
          min={0}
          max={100}
          value={volume}
          onChange={(e) => music.apply({ volume: +e.target.value })}
          style={{ backgroundSize: volume + "% 100%" }}
        />
        <button
          className="expand"
          title={music.expanded ? "Collapse player" : "Expand player"}
          onClick={expand}
        >
          {music.expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          className="mobile-queue"
          title="Open player" aria-label="Open play queue"
          onClick={() => open("queue")}
        >
          <ListMusic />
        </button>
      </div>
    </footer>
  );
}
