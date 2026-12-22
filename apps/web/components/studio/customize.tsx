import { useState } from "react";
import {
  ArrowLeft, AudioLines, Check, Heart, House, Library, Play,
  RotateCcw, Search, SkipBack, SkipForward, SlidersHorizontal, Volume2,
} from "lucide-react";
import { choices, defaults, type Choice } from "@/lib/appearance";
import { lead, picks } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";
import { Artwork, RecordDisc } from "./artwork";

const groups = {
  Player: [
    ["player", "Bottom player"],
    ["controls", "Play button"],
    ["seek", "Progress bar"],
    ["artwork", "Now playing artwork"],
  ],
  Style: [
    ["accent", "Accent color"],
    ["backdrop", "Background"],
    ["titles", "Headings"],
    ["corners", "Corners"],
    ["dialogs", "Pop-ups"],
  ],
  Layout: [
    ["navigation", "Navigation"],
    ["transition", "Page transitions"],
    ["searching", "Search animation"],
  ],
  Home: [
    ["spotlight", "Spotlight"],
    ["shortcuts", "Quick access"],
    ["first", "First section"],
    ["recent", "Recently played"],
  ],
  Library: [
    ["library", "Collections"],
    ["density", "Song spacing"],
    ["text", "Song text"],
    ["thumbnails", "Song thumbnails"],
    ["numbers", "Track numbers"],
    ["plays", "Public play counts"],
  ],
} as const satisfies Record<string, readonly (readonly [Choice,string])[]>;
type Group = keyof typeof groups;

export function CustomizeButton() {
  const {open} = useStudio();
  return <button className="customize-link" onClick={()=>open("customize")}>
    <SlidersHorizontal/> Customize interface
  </button>;
}

function Preview({group}:{group:Group}) {
  const { design, music } = useStudio();
  const track = music.state.track.id ? music.state.track : lead;
  const player = group==="Player";
  const home = group==="Home";
  return <div className="design-preview" aria-hidden="true">
    {group === "Library" ? (
      <>
        <div className="sample-collection">{picks.slice(0,4).map(t=><Artwork key={t.id} track={t}/>)}</div>
        <div className="sample-library">
          {[lead, picks[0]!].map((t,i)=><div key={t.id}>
            <span className="track-no">{design.numbers==="Animated" && i===0 ? <AudioLines/> : i+1}</span>
            <span className="thumbnail"><Artwork track={t}/></span>
            <span className="labels"><b>{t.title}</b><small>{t.artist}</small></span>
            {design.plays==="Visible" && <span className="sample-plays">Plays</span>}
            <Heart/>
          </div>)}
        </div>
      </>
    ) : (
      <>
        <div className="sample-page">
          {group==="Layout" && <div className="sample-nav"><House/><span>Home</span><Library/><span>Library</span></div>}
          {group === "Layout" ? <div className="sample-search" key={design.transition}>
            <Search/><div className="search-signal">{[6,14,10,22,8,17,5].map((h,i)=><i key={i} style={{height:h, animationDelay:-i*.1+"s"}}/>)}</div><i/>
          </div> : <>
            <div className="sample-title">
              <small>{home ? "Home" : "Now playing"}</small>
              <b>{home ? (design.first==="Likes" ? "Liked songs" : design.first==="Recent" ? "Recently played" : "Your playlists") : track.title}</b>
              {home ? design.shortcuts!=="Hidden" && <span className="sample-tiles"><i/><i/><i/></span> : <span>{track.artist}</span>}
            </div>
            {home ? <div className="sample-home">{design.spotlight!=="Hidden" && <img src="/art/horizon.jpg" alt="" draggable={false}/>}
              {design.recent!=="Hidden" && <div>{picks.slice(0,3).map(t=><Artwork key={t.id} track={t}/>)}</div>}
            </div> : <div className="sample-art">
              {design.artwork!=="Cover" && <RecordDisc track={track}/>}
              {design.artwork!=="Vinyl" && <Artwork className="record-cover" track={track}/>}
            </div>}
          </>}
        </div>
        {(player || group==="Style") && <div className="sample-bar">
          <Artwork track={track}/><Heart/>
          <SkipBack/><span className="sample-play"><Play fill="currentColor"/></span><SkipForward/>
          <span className="sample-progress"/><Volume2/>
        </div>}
      </>
    )}
  </div>
}

export function Customize() {
  const {open, design, customize, motion, animate} = useStudio();
  const [group, setGroup] = useState<Group>("Player");
  const changed = (Object.keys(choices) as Choice[]).some(k => design[k]!==defaults[k]);
  return <section className="designer">
    <h2><button title="Back to settings" onClick={()=>open("settings")}><ArrowLeft/></button>Customize interface</h2>
    <div className="design-groups" role="group" aria-label="Interface sections">
      {(Object.keys(groups) as Group[]).map(section=><button key={section} aria-pressed={section===group} onClick={()=>setGroup(section)}>{section}</button>)}
    </div>
    <Preview group={group}/>
    <div className="design-options" key={group}>
      {groups[group].map(([key, label])=>(
        <fieldset key={key}>
          <legend>{label}</legend>
          <div className={"choose-"+key}>
            {choices[key].map(value=>(
              <button key={value} aria-label={value} title={value} aria-pressed={design[key]===value}
                className={key==="accent" ? "accent-"+value.toLowerCase() : undefined}
                onClick={()=>customize({[key]:value})}>
                {key==="accent" && value!=="Theme" ? <i>{design[key]===value && <Check/>}</i> : value}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      {group==="Layout" && <button className="action suggest-toggle motion-toggle" role="switch" aria-checked={motion} onClick={()=>animate(!motion)}>Animations<span/></button>}
    </div>
    <div className="design-footer">
      <button disabled={!changed} onClick={()=>customize(defaults)}><RotateCcw/>Reset layout & style</button>
      <button className="primary" onClick={()=>open("")}>Done</button>
    </div>
  </section>;
}
