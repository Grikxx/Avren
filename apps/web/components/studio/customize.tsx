import { useRef, useState } from "react";
import {
  ArrowLeft, Bookmark, Check, ChevronRight, Disc3, Dices, Heart, House,
  Layers3, Library, MicVocal, Palette, Play, RotateCcw, Search,
  SkipBack, SkipForward, SlidersHorizontal, Sparkles, Trash2, Type, Undo2, Waves, X,
} from "lucide-react";
import { choices, defaults, readAppearance, type Choice, type Preferences } from "@/lib/appearance";
import { lead, picks } from "@/lib/catalog";
import { themes, useStudio } from "@/lib/studio";
import { Artwork } from "./artwork";
import { askConfirm, askPrompt } from "./app-dialog";

const groups = {
  Looks: {},
  Player: { player: "Bottom player", controls: "Play button", artwork: "Now playing artwork",
    seek: "Progress bar", progress: "Progress color", scrubber: "Seek handle", tracktime: "Time display",
    clockface: "Clock style", minicolor: "Player background", miniart: "Mini cover", minitext: "Mini details",
    playtint: "Play button color", transport: "Playback icons" },
  Color: { accent: "Accent color", backdrop: "Background", contrast: "Text contrast", depth: "Base shade",
    panels: "Surfaces", dividers: "Borders", corners: "Corners", dialogs: "Pop-ups", primary: "Action buttons", icons: "Icon weight" },
  Artwork: { ambiance: "Player background", coversize: "Cover size", jacket: "Cover shape", halo: "Cover shadow",
    treatment: "Cover finish", songalign: "Song alignment", titlesize: "Song title", credits: "Credits", tools: "Action strip" },
  Layout: { navigation: "Navigation", indicator: "Active tab", navsurface: "Navigation surface", navicons: "Navigation icons",
    logo: "Wordmark", badge: "Profile badge", margins: "Page margins", searchshape: "Search field",
    chips: "Filter buttons", headings: "Section accents" },
  Home: { spotlight: "Spotlight", shortcuts: "Quick access", first: "First section", recent: "Recently played",
    likeshelf: "Liked songs", listshelf: "Your playlists", shelfsize: "Cover size", shelfshape: "Cover shape",
    shelfgap: "Cover spacing", captions: "Captions", quickshape: "Shortcut shape" },
  Library: { library: "Collections", density: "Song spacing", text: "Song text", thumbnails: "Song thumbnails",
    numbers: "Track numbers", plays: "Public play counts", rowcover: "Thumbnail size", separators: "Row dividers",
    rowstyle: "Song rows", current: "Playing song", duration: "Song length", thumbnailtone: "Thumbnail finish", tiles: "Library tiles" },
  Type: { titles: "Heading font", headingweight: "Heading weight", headingcase: "Heading case", headingsize: "Heading size",
    bodyfont: "Reading font", rowweight: "Track weight", tracking: "Letter spacing", numerals: "Numbers" },
  Lyrics: { lyricsize: "Lyric size", lyricfont: "Lyric font", lyricspace: "Line spacing", lyricweight: "Lyric weight",
    lyricalign: "Alignment", lyricfade: "Inactive lines", highlight: "Current line", lyricbg: "Background",
    lyriccase: "Letter case", edges: "Edge fade" },
  Motion: { transition: "Page transitions", pace: "Transition speed", entrance: "Player entrance", change: "Track change", reveal: "Section entrance", searching: "Search animation",
    press: "Tap response", spin: "Record rotation", pulse: "Playing indicators" },
} as const satisfies Record<string, Partial<Record<Choice, string>>>;
type Group = keyof typeof groups;
const sections = Object.keys(groups) as Group[];
const icons = { Player: Play, Looks: Layers3, Color: Palette, Artwork: Disc3, Layout: SlidersHorizontal,
  Home: House, Library, Type, Lyrics: MicVocal, Motion: Waves };
type Theme = typeof themes[number];
type Look = { name: string; theme: Theme; design: Preferences };
const presets: [string, Theme, Partial<Preferences>][] = [
  ["Night drive", "Midnight", { accent:"Cherry", player:"Floating", artwork:"Vinyl", seek:"Wave", backdrop:"Dusk", halo:"Neon" }],
  ["Sea glass", "Ocean", { accent:"Mint", artwork:"Disc", dialogs:"Glass", corners:"Round", indicator:"Pill", backdrop:"Aurora" }],
  ["Afterglow", "Ember", { accent:"Peach", player:"Studio", artwork:"Sleeve", progress:"Sunset", titles:"Serif", treatment:"Warm" }],
  ["Newsprint", "Paper", { accent:"Cobalt", titles:"Serif", artwork:"Print", corners:"Sharp", separators:"Solid", treatment:"Mono" }],
  ["Pulse", "Iris", { accent:"Orchid", controls:"Square", player:"Studio", backdrop:"Grid", seek:"Bars", headingcase:"Upper", highlight:"Marker" }],
  ["Canopy", "Forest", { accent:"Sage", backdrop:"Aurora", player:"Compact", artwork:"Cover", jacket:"Arch", shelfshape:"Arch", corners:"Round" }],
  ["Blackout", "Midnight", { accent:"Pearl", depth:"Black", backdrop:"Flat", player:"Compact", pulse:"Off", spotlight:"Hidden", spin:"Still", navigation:"Icons" }],
  ["Hi-fi", "Ocean", { accent:"Gold", titles:"Mono", controls:"Outline", seek:"Dots", backdrop:"Dots", clockface:"Digital", thumbnails:"Disc" }],
];

export function CustomizeButton() {
  const { open, theme } = useStudio();
  return <button className="customize-link" onClick={() => open("customize")}>
    <span className="look-emblem"><Palette/></span>
    <span><b>Appearance</b><small>{theme} · Themes, player &amp; layout</small></span><ChevronRight/>
  </button>;
}

function Preview({ group }: { group: Group }) {
  const { design, music } = useStudio();
  const track = music.state.track.id ? music.state.track : lead;
  const shelves = group === "Home" || group === "Layout";
  return <div className="look-preview" aria-hidden="true">
    {group === "Lyrics" ? <div className="lyric-view">
      <Artwork track={track} className="lyric-wash"/>
      <div className="lyric-lines timed">
        {["First verse", "Current line", "Next line"].map((s,i) =>
          <button key={s} tabIndex={-1} aria-current={i === 1 || undefined}>{s}</button>)}
      </div>
    </div> : group === "Library" || group === "Type" ?
      <div className="look-rows">
        <h2>My collection</h2>
        {[track, picks[1]!].map((t,i) => <div key={i} className={"track-row " + (i ? "" : "playing")}>
          <span className="track-no">{i+1}</span><span className="thumbnail"><Artwork track={t}/></span>
          <span className="labels"><b>{t.title}</b><small>{t.artist}</small></span><Heart size={15}/>
        </div>)}
      </div> : shelves ? <div className="look-shelf">
        <h2>{group === "Layout" ? "Avren" : design.first === "Likes" ? "Liked songs" : design.first === "Playlists" ? "Your playlists" : "Recently played"}</h2>
        <div>{picks.slice(0,4).map(t => <span className="phone-cover" key={t.id}><Artwork track={t}/></span>)}</div>
        <div className="look-nav"><House/><span>Home</span><Search/><span>Search</span><Library/><span>Library</span></div>
      </div> :
      <div className="look-player">
        <div className="look-cover">
          {["Vinyl","Sleeve"].includes(design.artwork) && <i className="phone-disc"/>}
          <Artwork track={track} className="phone-jacket"/>
        </div>
        <div className="look-info">
          <small><Waves size={13}/> Now playing</small>
          <h2>{track.title}</h2>
          <span>{track.artist}</span>
          <div className="look-progress"><i/></div>
          <div className="look-controls"><SkipBack/><span className="sample-play"><Play fill="currentColor"/></span><SkipForward/></div>
        </div>
      </div>}
  </div>;
}

function savedLooks(): Look[] {
  try {
    const raw: Look[] = JSON.parse(localStorage.getItem("avren-looks") || "[]");
    return raw.filter(l => typeof l?.name === "string" && themes.includes(l.theme))
      .map(l => ({ ...l, design: readAppearance(JSON.stringify(l.design)) }));
  } catch { return []; }
}

export function Customize() {
  const { open, design, customize, theme, appearance, motion, animate } = useStudio();
  const [group, setGroup] = useState<Group>("Looks");
  const [query, search] = useState("");
  const [undo, remember] = useState<Look[]>([]);
  const [saved, store] = useState(savedLooks);
  const [notice, tell] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const filter = query.trim().toLowerCase();
  const fields = (filter ? sections : [group]).flatMap(section =>
    (Object.entries(groups[section]) as [Choice, string][]).filter(([key, name]) =>
      !filter || [name, section, ...choices[key]].some(s => s.toLowerCase().includes(filter))
    ).map(([key, name]) => ({key, name, section})));
  const changed = (Object.keys(choices) as Choice[]).some(k => design[k] !== defaults[k]);
  function apply(value: Partial<Preferences>, base = theme) {
    remember(list => [...list.slice(-19), { name: "", design, theme }]);
    if (base !== theme) appearance(base);
    customize(value);
    tell("");
  }
  function persist(items: Look[]) {
    try {
      localStorage.setItem("avren-looks", JSON.stringify(items));
      store(items);
      tell("");
    } catch { tell("Free up device storage to save a look."); }
  }
  async function save() {
    const name = (await askPrompt("Name this look", "", { maxLength: 32 }))?.trim();
    if (!name) return;
    if (saved.some(l => l.name === name) && !(await askConfirm("Replace " + name + "?", {okLabel: "Replace"}))) return;
    persist([{name, theme, design}, ...saved.filter(l => l.name !== name)]);
    select("Looks");
  }
  function select(section: Group) {
    setGroup(section);
    search("");
    scroll.current?.scrollTo(0, 0);
  }
  function surprise() {
    const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]!;
    const [, base, style] = pick(presets);
    apply({ ...defaults, ...style, accent: pick(choices.accent), artwork: pick(choices.artwork),
      controls: pick(choices.controls), seek: pick(choices.seek), backdrop: pick(choices.backdrop) }, base);
  }
  return <section className="designer">
    <header>
      <button title="Back to settings" onClick={() => open("settings")}><ArrowLeft/></button>
      <h1>Appearance</h1>
      <button aria-label="Undo change" title="Undo change" disabled={!undo.length} onClick={() => {
        const last = undo.at(-1)!;
        appearance(last.theme); customize(last.design); remember(undo.slice(0,-1));
      }}><Undo2/></button>
      <button aria-label="Save look" title="Save look" onClick={save}><Bookmark/></button>
      <button className="look-done" onClick={() => open("")}>Done</button>
    </header>
    <div className="designer-body">
      <aside>
        <label className="look-find"><Search/><input type="search" placeholder="Find a setting" aria-label="Find a setting"
          value={query} onChange={e => { search(e.target.value); scroll.current?.scrollTo(0,0); }}/></label>
        <div className="design-groups" role="group" aria-label="Interface sections">
          {sections.map(section => {
            const Icon = icons[section];
            return <button key={section} aria-pressed={!filter && section === group}
              onClick={e => { select(section); e.currentTarget.scrollIntoView({ block:"nearest", inline:"nearest" }); }}>
              <Icon/>{section}
            </button>;
          })}
        </div>
      </aside>
      <div className="look-stage">
        <Preview key={group} group={fields[0]?.section ?? group}/>
        <div className="look-shortcuts">
          <button onClick={() => select("Looks")}><Sparkles/>Presets</button>
          <button onClick={surprise}><Dices/>Surprise me</button>
          <button aria-label="Reset layout & style" disabled={!changed} onClick={() => apply(defaults)}><RotateCcw/>Reset</button>
        </div>
        {notice && <small role="alert">{notice}</small>}
      </div>
      <div key={group} className="design-options" ref={scroll}>
        {((group === "Looks" && !filter) || (filter && ["theme", "themes", ...themes].some(t => t.toLowerCase().includes(filter)))) && <>
          <h3>Theme</h3>
    <div className="swatches" role="group" aria-label="Color theme">
      {themes.map((t) => (
        <button key={t} aria-pressed={theme === t} onClick={() => apply({ accent: "Theme" }, t)}>
          <span className={"theme-preview " + t} aria-hidden="true">
            <span className="theme-scene"><i /><i /></span>
            <span className="theme-player">
              <SkipBack /><Play fill="currentColor" /><SkipForward />
            </span>
          </span>
          <span className="theme-name">{t}{theme === t && <Check />}</span>
        </button>
      ))}
    </div>
        </>}
        {group === "Looks" && !filter ? <>
          <div className="look-heading"><h3>My looks</h3><button onClick={save}><Bookmark/>Save current</button></div>
          {saved.map(l => <div key={l.name} className="saved-look">
            <button onClick={() => apply(l.design, l.theme)}><i className={l.theme + " accent-" + l.design.accent.toLowerCase()}/>{l.name}</button>
            <button aria-label={"Delete " + l.name} onClick={async () => {
              if (await askConfirm("Delete " + l.name + "?", {okLabel: "Delete"})) persist(saved.filter(item => item !== l));
            }}><Trash2/></button>
          </div>)}
          <h3>Presets</h3>
          <div className="look-presets">
            {presets.map(([name, base, value]) => <button key={name} className={base}
              aria-pressed={theme === base && Object.keys(defaults).every(k => design[k as Choice] === (value[k as Choice] ?? defaults[k as Choice]))}
              onClick={() => apply({ ...defaults, ...value }, base)}>
              <span className={"look-poster accent-" + value.accent?.toLowerCase()}><i/><i/><i/></span>
              <b>{name}<Check/></b>
            </button>)}
          </div>
        </> : <>
          <div className="look-heading">
            <h3>{filter ? fields.length + " settings" : group}</h3>
            {filter ? <button onClick={() => search("")}><X/>Clear</button> :
              <button onClick={() => apply(Object.fromEntries(fields.map(({key}) => [key, defaults[key]])))}
                disabled={!fields.some(({key}) => design[key] !== defaults[key])}>Reset section</button>}
          </div>
          {!fields.length && <p>Try “color”, “artwork” or “spacing”.</p>}
          {group === "Motion" && !filter && <button className="action suggest-toggle motion-toggle" role="switch"
            aria-checked={motion} onClick={() => animate(!motion)}>Animations<span/></button>}
          {fields.map(({key, name, section}) => <fieldset key={key}>
            <legend>{filter ? section + " · " : ""}{name}</legend>
            <div className={key === "accent" ? "look-colors" : "look-choices"}>
              {choices[key].map(value => <button key={value} aria-label={value} title={value}
                aria-pressed={design[key] === value} className={key === "accent" ? "accent-" + value.toLowerCase() : undefined}
                onClick={() => { if (value !== design[key]) apply({ [key]: value }); }}>
                {key === "accent" ? <i>{design[key] === value && <Check/>}</i> : value}
              </button>)}
            </div>
          </fieldset>)}
        </>}
      </div>
    </div>
  </section>;
}
