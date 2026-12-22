import { useEffect, useRef, useState } from "react";
import { AudioLines, Play, Pause, Trash2, Plus } from "lucide-react";
import { bands, files, isLocal, presets } from "@/lib/local-audio";
import type { Track } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";

export function LocalFiles() {
  const { music, user, offlineOwner, notify, open } = useStudio();
  const [songs, load] = useState<Track[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const owner = user?.id || offlineOwner || "guest";
  const [pending, wait] = useState(false);
  useEffect(() => {
    files(owner, "all")
      .then((items) => load(items.map((i) => i.track)))
      .catch(() => notify("Storage is unavailable on this device."));
  }, [owner, notify]);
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
        const name = file.name.replace(/\.[^.]+$/, "");
        const [artist, ...parts] = name.split(" - ");
        const id =
          "file:" + file.name + "-" + file.size + "-" + file.lastModified;
        const track = {
          id,
          artist: parts.length ? artist! : "On this device",
          title: parts.length ? parts.join(" - ") : name,
          duration: 0,
          coverUrl: "/art/records.jpg",
        };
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
        Audio files stay in this browser and play separately from YouTube.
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
        <button disabled={pending} onClick={() => input.current?.click()}>
          <Plus />
          {pending ? "Importing…" : "Add files"}
        </button>
        <button onClick={() => open("sound")}>
          <AudioLines />
          Sound settings
        </button>
      </div>
      {songs.map((track) => {
        const current = track.id === music.state.track.id;
        return (
          <div key={track.id} className="track-row">
            <button
              className="track-info"
              onClick={() =>
                current ? music.toggle() : music.play(track, songs)
              }
            >
              {current && music.state.playing ? <Pause /> : <Play />}
              <span className="labels">
                <b>{track.title}</b>
                <small>{track.artist}</small>
              </span>
            </button>
            <button
              title="Remove local file"
              disabled={current}
              onClick={async () => {
                if (!confirm("Remove this copy from Avren?")) return;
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
      })}
    </>
  );
}

export function SoundPanel() {
  const { music, motion } = useStudio();
  const { sound, settings, engine } = music;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const analyser = engine.current?.analyser;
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
  }, [engine, motion, music.state.track.id]);
  return (
    <>
      <h2>Sound settings</h2>
      {motion && music.state.track.id && !music.remote && (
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
      {(
        [
          ["headroom", "Reduce gain for boosted EQ bands"],
          ["orbit", "8D stereo movement"],
          ["echo", "Echo"],
          ["compression", "Dynamic compression"],
          ["skip", "Speed through silence"],
          ["lock", "Preserve pitch at different speeds"],
        ] as const
      ).map(([key, label]) => (
        <button
          className="action suggest-toggle motion-toggle"
          role="switch"
          aria-checked={sound[key]}
          key={key}
          onClick={() => settings({ ...sound, [key]: !sound[key] })}
        >
          {label}
          <span />
        </button>
      ))}
    </>
  );
}
