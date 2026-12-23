// Taste Inspector modal — shows what Avren's NovaRec v3 engine learned about you
// with 1-tap Boost / Unmute / Reset controls (account-isolated).
import { useEffect, useState } from "react";
import { Brain, RotateCcw, VolumeX, X, Sparkles } from "lucide-react";
import { api, message } from "@/lib/api";

type BrainArm = { armKey: string; contextBucket: string; alpha: number; beta: number };
type BrainSnapshot = {
  bandits: BrainArm[];
  transitions: { fromId: string; toId: string; weight: number }[];
  bucket: string;
};

export function TasteInspector({
  mutedArtists,
  onUnmute,
  onResetLocal,
  onClose,
}: {
  mutedArtists: string[];
  onUnmute: (artist: string) => void;
  onResetLocal: () => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<BrainSnapshot>();
  const [status, setStatus] = useState("Loading your taste model…");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    api<BrainSnapshot>("brain/state", undefined, abort.signal)
      .then((res) => {
        setData(res);
        setStatus("");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setStatus(message(e));
      });
    return () => abort.abort();
  }, []);

  const topArtists = (data?.bandits ?? [])
    .filter((a) => a.armKey.startsWith("artist:") && a.contextBucket === "global")
    .map((a) => ({
      name: a.armKey.slice(7),
      score: Math.round((a.alpha / Math.max(0.1, a.alpha + a.beta)) * 100),
      trials: Math.max(0, Math.round(a.alpha + a.beta - 4)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const topTags = (data?.bandits ?? [])
    .filter((a) => a.armKey.startsWith("tag:"))
    .reduce((acc, a) => {
      const k = a.armKey.slice(4);
      const prev = acc.get(k) ?? { alpha: 0, beta: 0 };
      acc.set(k, { alpha: prev.alpha + a.alpha, beta: prev.beta + a.beta });
      return acc;
    }, new Map<string, { alpha: number; beta: number }>());

  const tagList = [...topTags.entries()]
    .map(([tag, { alpha, beta }]) => ({
      tag,
      score: Math.round((alpha / Math.max(0.1, alpha + beta)) * 100),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  async function resetAll() {
    setBusy(true);
    try {
      await api("brain/reset", {});
      onResetLocal();
      setData((d) => (d ? { ...d, bandits: [], transitions: [] } : d));
      setStatus("Taste model reset. Fresh recommendations ready.");
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="taste-backdrop" role="dialog" aria-modal="true" aria-label="Taste Inspector" onClick={onClose}>
      <div className="taste-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <h3><Brain size={18} /> Taste Inspector</h3>
            {data?.bucket && <small>Active context: {data.bucket.replace(/:/g, " · ")}</small>}
          </div>
          <button type="button" aria-label="Close Taste Inspector" onClick={onClose}><X size={18} /></button>
        </header>
        {status && <p className="taste-note" role="status">{status}</p>}
        <section>
          <h4><Sparkles size={14} /> Top learned artists</h4>
          {topArtists.length ? (
            <div className="taste-chips">
              {topArtists.map((a) => (
                <span key={a.name} className="taste-chip">
                  <b>{a.name}</b>
                  <small>{a.score}%</small>
                </span>
              ))}
            </div>
          ) : (
            <p className="taste-empty">Play or like a few songs and Avren will learn your taste privately on this account.</p>
          )}
        </section>
        {!!tagList.length && (
          <section>
            <h4>Learned moods & styles</h4>
            <div className="taste-chips">
              {tagList.map((t) => (
                <span key={t.tag} className="taste-chip subtle">
                  <b>{t.tag}</b><small>{t.score}%</small>
                </span>
              ))}
            </div>
          </section>
        )}
        <section>
          <h4><VolumeX size={14} /> Muted artists</h4>
          {mutedArtists.length ? (
            <div className="taste-chips">
              {mutedArtists.map((a) => (
                <button key={a} type="button" className="taste-chip muted" onClick={() => onUnmute(a)} title={"Unmute " + a}>
                  <b>{a}</b><X size={12} />
                </button>
              ))}
            </div>
          ) : (
            <p className="taste-empty">No muted artists. Use &ldquo;Mute artist&rdquo; on any suggestion to tune your feed.</p>
          )}
        </section>
        <footer>
          <small>{data?.transitions.length ?? 0} flow transitions learned · Private to your account</small>
          <button type="button" className="secondary" disabled={busy} onClick={resetAll}>
            <RotateCcw size={14} /> Reset taste
          </button>
        </footer>
      </div>
    </div>
  );
}
