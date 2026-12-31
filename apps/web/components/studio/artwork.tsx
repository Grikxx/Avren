import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Camera, Heart, History, RotateCcw } from "lucide-react";
import { playlistArtwork } from "@/lib/playlist-art";
import { bestImage, coverSource, fallbackCover, offerImage, songImageKey, watchImage } from "@/lib/cover";
import { getCanonicalCover } from "@/lib/canonical";
import { isPlaylist, type Playlist, type Track } from "@/lib/catalog";

type Size = 256 | 512 | 1080;
export function CoverImage({url: candidate = "/art/records.jpg", entity = "", video, className, size = 256}: {
  url?: string; entity?: string; video?: string; className?: string; size?: Size;
}) {
  const subscribe = useCallback((notify: () => void) => watchImage(entity, notify), [entity]);
  const url = useSyncExternalStore(subscribe, () => bestImage(entity, candidate), () => candidate);
  useEffect(() => { offerImage(entity, candidate); }, [entity, candidate]);
  const src = coverSource(url, size);
  const resized = src !== url;
  return <img draggable={false} className={className} alt="" src={src} data-video={video}
    data-original={resized ? url : undefined} data-upgraded={resized ? src : undefined}
    decoding="async" loading="eager"
    onError={e => fallbackCover(e.currentTarget)}
    onLoad={resized ? e => {
      // Some video thumbnails return a tiny placeholder with HTTP 200.
      const image = e.currentTarget;
      if (image.src === src && image.naturalWidth > 0 && image.naturalWidth <= 120) fallbackCover(image);
    } : undefined}/>;
}

export function Artwork({track, className, size = 256}:{track:Track;className?:string;size?:Size}) {
  return <CoverImage entity={songImageKey(track)} url={getCanonicalCover(track)}
    className={className} video={track.id} size={size}/>;
}

export function PlaylistArt({ entry, size = 512 }: { entry: Playlist; size?: Size }) {
  const special = entry.id === "liked" || entry.id === "history";
  const album = !isPlaylist(entry) ? entry.tracks[0] : undefined;
  const generate = !special && !album && !entry.cover;
  const artwork = useMemo(
    () => generate ? playlistArtwork(entry.name) : undefined,
    [generate, entry.name],
  );
  return (
    <span className={"playlist-art" + (special ? " " + entry.id : "")}>
      {entry.cover || artwork ? (
        <CoverImage url={entry.cover || artwork} size={size}/>
      ) : album ? (
        <CoverImage entity={entry.source ? "release:" + entry.source : undefined} url={getCanonicalCover(album)} video={album.id} size={size}/>
      ) : entry.id === "liked" ? (
        <Heart fill="currentColor" />
      ) : (
        <History />
      )}
    </span>
  );
}

export function CoverEditor({entry,cover,onChange}:{entry:Playlist;cover?:string;onChange:(s?:string)=>void}) {
  const input=useRef<HTMLInputElement>(null);
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  async function choose(file:File){
    fail("");
    wait(true);
    const url=URL.createObjectURL(file);
    try{
      if(!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) throw new Error();
      const image=new Image();
      image.src=url;
      await image.decode();
      const side=Math.min(image.width,image.height);
      const canvas=document.createElement("canvas");
      const ctx=canvas.getContext("2d");
      if(!ctx || !side) throw new Error();
      // Keep as much detail as the synced playlist cover limit allows.
      for (const limit of [1080, 840, 640, 512]) {
        canvas.width=canvas.height=Math.min(side,limit);
        ctx.imageSmoothingQuality="high";
        ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,canvas.width,canvas.height);
        for (const quality of (limit === 512 ? [.9,.78,.64] : [.92,.82])) {
          const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/jpeg",quality));
          if (!jpeg || jpeg.size > 179980) continue;
          const data = await new Promise<string>((resolve,reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = reject;
            reader.readAsDataURL(jpeg);
          });
          if (data.length<=240000 && data.startsWith("data:image/jpeg;")) {
            onChange(data);
            return;
          }
        }
      }
      throw new Error();
    }catch{
      fail("Choose a readable JPEG, PNG, WebP or AVIF image.");
    }finally{
      URL.revokeObjectURL(url);
      wait(false);
    }
  }
  return <div className="cover-edit">
    <button className="edit-image" type="button" aria-label="Choose playlist cover" disabled={busy} onClick={()=>input.current?.click()}>
      <PlaylistArt entry={{...entry,cover}}/><Camera/>
    </button>
    <div>
      <input type="file" aria-label="Playlist cover file" hidden accept="image/jpeg,image/png,image/webp,image/avif" ref={input}
        onChange={e=>{const file=e.target.files?.[0];if(file)void choose(file);e.target.value="";}}/>
      <button type="button" className="secondary" disabled={busy} onClick={()=>input.current?.click()}>{busy?"Preparing…":cover?"Change cover":"Upload cover"}</button>
      {cover ? <button type="button" onClick={()=>onChange(undefined)}><RotateCcw size={14}/>Reset cover</button>:<small>{!isPlaylist(entry) ? "Original cover" : "Generated from the playlist name"}</small>}
      {error && <small role="alert">{error}</small>}
    </div>
  </div>
}

export function RecordDisc({track}:{track:Track}) {
  return <div className="platter" aria-hidden="true">
    <div className="vinyl-disc">
      <span className="vinyl-label"><Artwork track={track}/></span>
    </div>
  </div>
}
