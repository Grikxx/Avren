import { useMemo, useRef, useState } from "react";
import { Camera, Heart, History, RotateCcw } from "lucide-react";
import { playlistArtwork } from "@/lib/playlist-art";
import { isPlaylist, type Playlist, type Track } from "@/lib/catalog";

export function Artwork({track, className}:{track:Track;className?:string}) {
  return <img draggable={false} className={className} alt="" src={track.coverUrl} data-video={track.id} loading="lazy" />;
}

export function PlaylistArt({ entry }: { entry: Playlist }) {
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
        <img draggable={false} src={entry.cover || artwork} alt="" loading="lazy" />
      ) : album ? (
        <Artwork track={album} />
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
      canvas.width=canvas.height=Math.min(side,512);
      const ctx=canvas.getContext("2d");
      if(!ctx || !side) throw new Error();
      ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,canvas.width,canvas.height);
      for(const quality of [.9,.8,.68,.5]){
        const data=canvas.toDataURL("image/jpeg",quality);
        if(data.length<=240000 && data.startsWith("data:image/jpeg;")) {
          onChange(data);
          return;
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
