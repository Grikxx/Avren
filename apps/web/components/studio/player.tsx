import { useRef, useState } from "react";
import {
  ChevronUp,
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
} from "lucide-react";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { time } from "@/lib/catalog";
import { Like } from "./browse";

export function Transport() {
  const { music } = useStudio();
  const { playing, shuffle, repeat } = music.state;
  return (
    <div className="transport">
      <button
        title="Shuffle"
        aria-pressed={shuffle}
        onClick={() => music.apply({ shuffle: !shuffle })}
      >
        <Shuffle />
      </button>
      <button title="Previous" onClick={() => music.step(-1)}>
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
      <button title="Next" onClick={() => music.step(1)}>
        <SkipForward fill="currentColor" />
      </button>
      <button
        title={["Repeat off", "Repeat all", "Repeat one"][repeat]}
        aria-pressed={!!repeat}
        onClick={() =>
          music.apply({ repeat: repeat === 2 ? 0 : repeat === 1 ? 2 : 1 })
        }
      >
        {repeat === 2 ? <Repeat1 /> : <Repeat />}
      </button>
    </div>
  );
}
export function Timeline() {
  const { music } = useStudio();
  const { position: elapsed, track } = music.state;
  const [scrub, setScrub] = useState<number>();
  const position = scrub ?? elapsed;
  return (
    <div className="timeline">
      <time>{time(position)}</time>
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
        style={{
          backgroundSize: (100 * position) / (track.duration || 1) + "% 100%",
        }}
      />
      <time>{time(track.duration)}</time>
    </div>
  );
}

export function NowPlaying() {
  const { music, open, menu } = useStudio();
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
      <div className="sleeve" key={track.id}>
        <div className="vinyl-disc">
          <div className="grooves" />
        </div>
        <img src={track.coverUrl} alt="" />
      </div>
      <div className="record-details">
        <small>
          {music.buffering
            ? "Loading audio…"
            : music.jam.session
              ? "Avren Jam · @" + music.jam.session.host
              : music.remote
                ? "Playing on another device"
                : "Now playing"}
        </small>
        <h1>{track.title}</h1>
        <p>{track.artist}</p>
        <div className="record-actions">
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
      <span>{music.problem}</span>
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
  const { music, open, navigate, panel } = useStudio();
  const { track, volume } = music.state;
  const lastVolume = useRef(76);
  const target = music.live.devices.find((d) => d.id === music.live.active);
  function expand() {
    if (!track.id) return navigate("search");
    music.expand(!music.expanded);
  }
  return (
    <footer className="player">
      {!panel && <Recovery />}
      <div className="now">
        <button className="track-info" onClick={expand}>
          <img className="now-art" src={track.coverUrl} alt="" />
          <span className="labels">
            <b>{track.title}</b>
            <small>{music.remote ? "On " + target?.label : track.artist}</small>
          </span>
        </button>
        {track.id && !isLocal(track) && <Like track={track} />}
      </div>
      <div className="center">
        <Transport />
        <Timeline />
      </div>
      <div className="tools">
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
          title="Open player"
          onClick={() => open("queue")}
        >
          <ChevronUp />
        </button>
      </div>
    </footer>
  );
}
