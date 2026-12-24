import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  ChevronDown,
  Download,
  Check,
  HardDrive,
  Play,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { askConfirm } from "./app-dialog";
import {
  qualities,
  retain,
  cacheLimit,
  sizeLabel,
  type Quality,
  type AudioInfo,
} from "@/lib/audio-cache";
import { type Track } from "@/lib/catalog";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { useFilter, ContinuousList } from "./list-tools";
import { Row } from "./browse";

export function QualityControls() {
  const { music, navigate, downloads, ready, owner } = useStudio();
  const { sound, settings } = music;
  const [info, set] = useState<AudioInfo>();
  const track = music.state.track;
  const id = track.id;
  const active = useRef(id);
  const [feedback, tell] = useState("");
  const [pending, wait] = useState(false);
  const copy = downloads.items.find(item => item.track.id === id && item.pinned);
  const attached = copy?.quality === "flac";
  const unavailable = !!info && !info.flac && !attached;
  async function attach(file: File) {
    wait(true);
    tell("");
    try {
      if ((await file.slice(0, 4).text()) !== "fLaC") {
        tell("Choose an original .flac file.");
        return;
      }
      const url = URL.createObjectURL(file);
      const audio = document.createElement("audio");
      try {
        const duration = await new Promise<number>((resolve, reject) => {
          audio.onloadedmetadata = () => resolve(audio.duration);
          audio.onerror = () => reject(new Error("Invalid audio"));
          audio.preload = "metadata";
          audio.src = url;
        });
        if (!Number.isFinite(duration) || !duration) throw new Error("Invalid audio");
        if (copy || (track.duration && Math.abs(duration - track.duration) > 5)) {
          const warning = copy ? "This replaces the existing download." : "The lengths differ.";
          if (!(await askConfirm(warning + " Use this file for “" + track.title + "”?", { okLabel: "Use file", danger: false }))) return;
        }
        await retain(owner, track, "flac", file, Math.round(file.size * .008 / duration), true);
        await downloads.refresh();
        // Automatic mode prefers this pinned copy and still works on other songs.
        if (active.current !== id) return;
        settings({ ...sound, quality: "auto" }, true);
        tell("Saved to Downloads. Automatic playback uses this FLAC on this device.");
      } finally {
        audio.removeAttribute("src");
        URL.revokeObjectURL(url);
      }
    } catch {
      tell("Couldn’t read or save that FLAC. Check the file and available space.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    active.current = id;
    set(undefined);
    tell("");
    if (!id || id.startsWith("file:") || !navigator.onLine) return;
    const abort = new AbortController();
    api<AudioInfo>("quality/" + id, undefined, abort.signal)
      .then(set)
      .catch(() => {});
    return () => abort.abort();
  }, [id]);
  return (
    <section className="quality-controls">
      {(["quality", "downloadQuality"] as const).map((key) => {
        const name = key === "quality" ? "Streaming quality" : "Download quality";
        const detail = (q: Quality) => {
          const source = info?.rates[q];
          if (q === "flac" && attached) return "On device";
          if (q === "flac" && unavailable) return "No source";
          return source ? source.rate + " kbps" : "";
        };
        return (
          <details key={key} name="quality">
            <summary>
              <span>{name}</span>
              <b>{qualities[sound[key]]}</b>
              <small>{detail(sound[key])}</small>
              <ChevronDown />
            </summary>
            <div role="radiogroup" aria-label={name}>
              {(Object.keys(qualities) as Quality[]).map((q) =>
                q === "auto" && key === "downloadQuality" ? null : (
                  <label key={q}>
                    <input
                      type="radio"
                      name={key}
                      value={q}
                      aria-label={qualities[q]}
                      checked={sound[key] === q}
                      disabled={key === "quality" && q === "flac" && unavailable}
                      onChange={() => settings({ ...sound, [key]: q })}
                    />
                    {qualities[q]}
                    <small>{detail(q)}</small>
                  </label>
                ),
              )}
            </div>
          </details>
        );
      })}
      <small>
        {info ? "Rates are for this song. " : ""}
        {attached ? "An original FLAC is saved on this device." :
          unavailable ? "This stream has no lossless source. Add your own FLAC for offline playback." :
          "Lossless playback requires an original FLAC file."}
      </small>
      {id && ready && !isLocal(track) && !music.remote && (
        <label className="flac-file">
          <AudioLines />
          {pending ? "Checking audio…" : attached ? "Replace local FLAC" : "Add FLAC for this song"}
          <input type="file" disabled={pending} accept=".flac,audio/flac" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void attach(file);
          }}/>
        </label>
      )}
      {!id && <button className="text-btn" onClick={()=>navigate("local")}><AudioLines/> Import local FLAC files</button>}
      {feedback && <small role="status">{feedback}</small>}
      <button className="text-btn" onClick={() => navigate("downloads")}>
        <HardDrive /> Manage downloads and cache
      </button>
    </section>
  );
}

export function DownloadButton({
  tracks,
  song = false, menu = false,
}: {
  tracks: Track[];
  song?: boolean; menu?:boolean;
}) {
  const { downloads, music, open, ready, navigate } = useStudio();
  const quality = music.sound.downloadQuality;
  const track = tracks[0];
  if (!track || isLocal(track)) return null;
  const saved =
    song &&
    downloads.items.some(
      (row) =>
        row.pinned && row.track.id === track.id && row.quality === quality,
    );
  const text = saved
    ? "View download"
    : song
      ? "Download song"
      : "Download all";
  return (
    <button
      title={text}
      className={song || menu ? "action" : ""}
      disabled={!ready}
      onClick={async () => {
        if (saved || downloads.progress) return navigate("downloads");
        if (
          tracks.length > 1 &&
          !(await askConfirm(
            "Download " +
              tracks.length +
              " songs at " +
              qualities[quality] +
              " quality to this device?",
            { okLabel: "Download", danger: false },
          ))
        )
          return;
        void downloads.save(tracks, quality);
        if (song) open("");
        else navigate("downloads");
      }}
    >
      {saved ? <Check /> : <Download size={18} />}{" "}
      {(song || menu) &&
        (downloads.progress
          ? "View downloads"
          : text + " · " + qualities[quality])}
    </button>
  );
}

export function Downloads() {
  const { downloads, music, open, offlineOwner } = useStudio();
  const [cache, showCache] = useState(false);
  const { items, refresh } = downloads;
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const saved = items.filter((row) => row.pinned);
  const temporary = items.filter((row) => !row.pinned);
  const total = (list: typeof items) =>
    sizeLabel(list.reduce((sum, r) => sum + r.size, 0));
  const visible = cache ? temporary : saved;
  const { filtered, tools } = useFilter(visible.map((row) => row.track));

  return (
    <>
      <div className="library-top">
        <h1>Downloads</h1>
        <button className="secondary" onClick={() => open("sound")}>
          <AudioLines /> Sound settings
        </button>
      </div>
      <p className="local-note">
        {offlineOwner ? "Offline · " : ""}
        {saved.length} songs · {total(saved)} on this device
      </p>
      {downloads.progress && (
        <div className="compact" role="status">
          {downloads.progress}
          <button onClick={downloads.cancel}>Cancel</button>
        </div>
      )}
      <div className="compact filters">
        <button aria-pressed={!cache} onClick={() => showCache(false)}>
          Downloads
        </button>
        <button aria-pressed={cache} onClick={() => showCache(true)}>
          Cache · {total(temporary)}
        </button>
      </div>
      {cache && (
        <div className="compact local-note">
          <small>
            Up to {sizeLabel(cacheLimit)} for upcoming and replayed songs.
            Clearing this keeps your downloads.
          </small>
          <button
            disabled={!temporary.length}
            onClick={() => downloads.remove()}
          >
            Clear cache
          </button>
        </div>
      )}
      {visible.length ? (
        <>
          <div className="collection-actions">
            {filtered[0] && (
              <button
                className="primary"
                onClick={() => music.play(filtered[0]!, filtered, false, false)}
              >
                <Play /> Play all
              </button>
            )}
            {tools}
          </div>
          <ContinuousList items={filtered} height={110}>{(track) => {
            const info = visible.find((row) => row.track.id === track.id)!;
            return (
              <div key={track.id} className="download-row">
                <Row track={track} list={filtered} />
                <div className="copy-info">
                  <small>
                    {qualities[info.quality]}
                    {info.rate ? " · " + info.rate + " kbps" : ""} ·{" "}
                    {sizeLabel(info.size)}
                  </small>
                  <button
                    title={"Remove download of " + track.title}
                    onClick={() => downloads.remove(track.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            );
          }}</ContinuousList>
        </>
      ) : (
        <div className="empty">
          <Download />
          <p>
            {cache
              ? "No cached audio yet."
              : "Choose Download song from a song menu, or download a whole album or playlist."}
          </p>
        </div>
      )}
    </>
  );
}
