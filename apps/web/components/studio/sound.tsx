import { useEffect, useRef, useState } from "react";
import { AudioLines, Play, Pause, Trash2, Plus } from "lucide-react";
import { bands, files, isLocal, presets } from "@/lib/local-audio";
import { canPreloadLyrics } from "@/lib/lyric-lookup";
import { time, type Track } from "@/lib/catalog";
import { describeFile, curves, type Curve } from "@/lib/media-library";
import { ArtistLinks, SongInfo } from "./artists";
import { ContinuousList,useFilter } from "./list-tools";
import { exportJSON } from "./extras";
import { QualityControls } from "./downloads";
import { useStudio } from "@/lib/studio";
import { askConfirm, askPrompt } from "./app-dialog";

export function LocalFiles() {
  const { music, owner, ready, notify, open } = useStudio();
  const [songs, load] = useState<Track[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const { filtered, tools } = useFilter(songs);
  const [pending, wait] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let stale = false;
    files(owner, "all")
      .then((items) => {
        if (!stale) load(items.map((i) => i.track));
      })
      .catch(() => notify("Storage is unavailable on this device."));
    return () => {
      stale = true;
    };
  }, [owner, notify, ready]);
  async function importFiles(list: File[]) {
    wait(true);
    try {
      for (const file of list) {
        if (
          !(
            file.type.startsWith("audio/") ||
            (!file.type &&
              /\.(mp3|m4a|aac|ogg|opus|flac|wav|weba)$/i.test(file.name))
          )
        ) {
          notify("Choose audio files only.");
          continue;
        }
        const { track, lyrics } = await describeFile(file);
        const id = track.id;
        const key = "lyrics-" + owner + "-" + id;
        if (lyrics && !localStorage.getItem(key)) {
          try {
            localStorage.setItem(key, lyrics);
          } catch {
            /* Audio can still be imported. */
          }
        }
        await files(owner, "save", id, { file, track });
      }
      load((await files(owner, "all")).map((i) => i.track));
    } catch {
      notify("Unable to save files. Check available space.");
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <h1>On this device</h1>
      <p className="local-note">
        Your original audio files stay on this device, including FLAC.
      </p>
      <input
        ref={input}
        type="file"
        accept="audio/*"
        multiple
        hidden
        onChange={(e) => {
          void importFiles(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <div className="compact">
        <button
          disabled={pending || !ready}
          onClick={() => input.current?.click()}
        >
          <Plus />
          {pending ? "Importing…" : "Add files"}
        </button>
        <button onClick={() => open("sound")}>
          <AudioLines />
          Sound settings
        </button>
      </div>
      {songs.length > 0 && tools}
      <ContinuousList items={filtered} height={68}>{track=>{
        const current = track.id === music.state.track.id;
        return (
          <div key={track.id} className="track-row">
            <SongInfo
              track={track}
              subtitle={<><ArtistLinks track={track} />{track.album && " · " + track.album}</>}
              onClick={() =>
                current ? music.toggle() : music.play(track, filtered)
              }
            >
              <span className="thumbnail">
                <img draggable={false} alt="" src={track.coverUrl} />
                {current && music.state.playing ? <Pause /> : <Play />}
              </span>
            </SongInfo>
            <time>{track.duration ? time(track.duration) : "–"}</time>
            <button
              title="Play local file next"
              onClick={() => music.playNext(track)}
            >
              <Plus />
            </button>
            <button
              title="Remove local file"
              disabled={current}
              onClick={async () => {
                if (!(await askConfirm("Remove this copy from Avren?", { okLabel: "Remove" }))) return;
                await files(owner, "remove", track.id);
                load(songs.filter((t) => t.id !== track.id));
                if (isLocal(music.state.track))
                  music.apply({
                    queue: music.state.queue.filter((t) => t.id !== track.id),
                  });
              }}
            >
              <Trash2 />
            </button>
          </div>
        );
      }}</ContinuousList>
    </>
  );
}

function CustomPresets() {
  const { music, owner } = useStudio();
  const key = "avren-presets-" + owner;
  const [items, set] = useState<Curve[]>(() => {
    try {
      return curves(JSON.parse(localStorage.getItem(key) || "[]"));
    } catch {
      return [];
    }
  });
  const [error, fail] = useState("");
  function save(values: Curve[]) {
    try {
      const next = curves(
        Array.from(new Map(values.map((v) => [v.name, v])).values()),
      );
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
      fail("");
    } catch {
      fail("Couldn’t save. Keep up to 32 presets on this device.");
    }
  }
  return (
    <details>
      <summary>My presets</summary>
      {items.map((p) => (
        <div className="queue-row" key={p.name}>
          <button
            className="track-info"
            onClick={() =>
              music.settings({ ...music.sound, eq: p.eq, preamp: p.preamp })
            }
          >
            {p.name}
          </button>
          <button
            title={"Delete " + p.name}
            onClick={() => save(items.filter((i) => i !== p))}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <div className="compact">
        <button
          onClick={async () => {
            const name = (await askPrompt("Name this preset", "", { maxLength: 40 }))?.trim().slice(0, 40);
            if (name)
              save([
                ...items,
                { name, eq: music.sound.eq, preamp: music.sound.preamp },
              ]);
          }}
        >
          Save preset
        </button>
        <button
          disabled={!items.length}
          onClick={() => exportJSON("Avren-presets", items)}
        >
          Export
        </button>
        <label>
          Import
          <input
            type="file"
            hidden
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                if (file.size > 65536) throw new Error();
                const next = curves(JSON.parse(await file.text()));
                save([...items, ...next]);
              } catch {
                fail("Choose a valid Avren preset file.");
              }
            }}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

export function SoundPanel() {
  const { music, motion } = useStudio();
  const { sound, settings, engine } = music;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const analyser = engine.current?.usingEffects ? engine.current.analyser : undefined;
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !analyser || !motion) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const color =
      getComputedStyle(ctx.canvas).getPropertyValue("--accent").trim() ||
      "#ff526c";
    let frame = 0;
    function draw() {
      analyser!.getByteFrequencyData(data);
      ctx!.clearRect(0, 0, 400, 80);
      ctx!.fillStyle = color;
      for (let i = 0; i < 50; i++)
        ctx!.fillRect(i * 8, 80, 6, -Math.max(3, (data[i * 2] ?? 0) * 0.3));
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [engine, motion, music.state.track.id, sound]);
  return (
    <>
      <h2>Sound settings</h2>
      <QualityControls />
      {motion && music.state.track.id && !music.remote && engine.current?.usingEffects && (
        <canvas className="scope" width={400} height={80} ref={canvas} />
      )}
      <div className="compact">
        {Object.entries(presets).map(([name, eq]) => (
          <button
            key={name}
            aria-pressed={eq.every((n, i) => n === sound.eq[i])}
            onClick={() => settings({ ...sound, eq })}
          >
            {name}
          </button>
        ))}
      </div>
      <CustomPresets />
      <div className="equalizer">
        {bands.map((hz, i) => (
          <label key={hz}>
            <input
              type="range"
              min={-12}
              max={12}
              value={sound.eq[i]}
              aria-label={hz + " Hz"}
              onChange={(e) =>
                settings({
                  ...sound,
                  eq: sound.eq.map((n, j) => (i === j ? +e.target.value : n)),
                })
              }
            />
            {hz >= 1000 ? hz / 1000 + "k" : hz}
          </label>
        ))}
      </div>
      <label>
        Preamp · {sound.preamp} dB
        <input
          aria-label="Preamp"
          type="range"
          min={-12}
          max={6}
          value={sound.preamp}
          onChange={(e) => settings({ ...sound, preamp: +e.target.value })}
        />
      </label>
      <label>
        Crossfade · {sound.crossfade ? sound.crossfade + " s" : "Off"}
        <input
          aria-label="Crossfade"
          type="range"
          min={0}
          max={12}
          value={sound.crossfade}
          onChange={(e) =>
            settings({ ...sound, crossfade: +e.target.value, preload: true })
          }
        />
      </label>
      <label>
        Balance ·{" "}
        {sound.balance === 0
          ? "Center"
          : Math.abs(sound.balance) +
            (sound.balance < 0 ? "% left" : "% right")}
        <input
          aria-label="Balance"
          type="range"
          min={-100}
          max={100}
          value={sound.balance}
          onChange={(e) => settings({ ...sound, balance: +e.target.value })}
        />
      </label>
      {(
        [
          ["preload", canPreloadLyrics() ? "Preload songs and current lyrics" : "Preload current and next two songs"],
          ["normalize", "Level song volume"],
          ["cache", "Cache streamed songs"],
          ["headroom", "Reduce gain for boosted EQ bands"],
          ["orbit", "8D stereo movement"],
          ["echo", "Echo"],
          ["compression", "Dynamic compression"],
          ["skip", "Speed through silence"],
          ["skipScript", "Skip non-music / story parts"],
          ["equalPower", "Equal-power DJ crossfade"],
          ["lock", "Preserve pitch at different speeds"],
        ] as const
      ).map(([key, label]) => (
        <button
          className="action suggest-toggle motion-toggle"
          role="switch"
          aria-checked={sound[key]}
          key={key}
          onClick={() =>
            settings({
              ...sound,
              [key]: !sound[key],
              ...(key === "preload" && sound.preload ? { crossfade: 0 } : {}),
            })
          }
        >
          {label}
          <span />
        </button>
      ))}
    </>
  );
}
