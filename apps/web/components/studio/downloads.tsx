import { useEffect, useState } from "react";
import {
  AudioLines,
  Download,
  Check,
  HardDrive,
  Play,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  qualities,
  cacheLimit,
  sizeLabel,
  type Quality,
  type AudioInfo,
} from "@/lib/audio-cache";
import { type Track } from "@/lib/catalog";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { useFilter, usePages } from "./list-tools";
import { Row } from "./browse";

export function QualityControls() {
  const { music, navigate } = useStudio();
  const { sound, settings } = music;
  const [info, set] = useState<AudioInfo>();
  const id = music.state.track.id;
  useEffect(() => {
    set(undefined);
    if (!id || id.startsWith("file:") || !navigator.onLine) return;
    const abort = new AbortController();
    api<AudioInfo>("quality/" + id, undefined, abort.signal)
      .then(set)
      .catch(() => {});
    return () => abort.abort();
  }, [id]);
  return (
    <section className="quality-controls">
      {(["quality", "downloadQuality"] as const).map((key) => (
        <label key={key}>
          {key === "quality" ? "Streaming quality" : "Download quality"}
          <select
            value={sound[key]}
            onChange={(e) =>
              settings({ ...sound, [key]: e.target.value as Quality })
            }
          >
            {(Object.keys(qualities) as Quality[]).map((q) => {
              if (q === "auto" && key === "downloadQuality") return null;
              const source = info?.rates[q];
              const unavailable = q === "flac" && info && !info.flac;
              return (
                <option
                  key={q}
                  value={q}
                  disabled={!!unavailable && key === "quality"}
                >
                  {qualities[q]}
                  {source
                    ? " · " + source.rate + " kbps"
                    : unavailable
                      ? " · Unavailable"
                      : ""}
                </option>
              );
            })}
          </select>
        </label>
      ))}
      <small>
        {info ? "Rates are for this song. " : ""}FLAC needs an original lossless
        source. Downloads stay on this device.
      </small>
      <button className="text-btn" onClick={() => navigate("downloads")}>
        <HardDrive /> Manage downloads and cache
      </button>
    </section>
  );
}

export function DownloadButton({
  tracks,
  song = false,
}: {
  tracks: Track[];
  song?: boolean;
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
      className={song ? "action" : ""}
      disabled={!ready}
      onClick={() => {
        if (saved || downloads.progress) return navigate("downloads");
        if (
          tracks.length > 1 &&
          !confirm(
            "Download " +
              tracks.length +
              " songs at " +
              qualities[quality] +
              " quality to this device?",
          )
        )
          return;
        void downloads.save(tracks, quality);
        if (song) open("");
        else navigate("downloads");
      }}
    >
      {saved ? <Check /> : <Download size={18} />}{" "}
      {song &&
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
  const { rows, pager } = usePages(filtered);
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
          {pager}
          {rows.map((track) => {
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
          })}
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
