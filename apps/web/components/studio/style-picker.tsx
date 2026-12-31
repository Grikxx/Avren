import { useRef, type CSSProperties } from "react";
import {
  AudioLines, Check, ChevronDown, Disc3, Guitar, Headphones, ListFilter,
  Mic2, Moon, Music2, Piano, Radio, Sparkles, Sun, Waves, X, Zap,
  Smile, CloudRain, Heart, HeartCrack, Leaf, Trophy, Sunrise, Sunset, MoonStar,
  Dumbbell, PartyPopper, Coffee, Car, Footprints, CloudMoon, Frown, History,
  Rainbow, Angry, Crown, Cloud, Bed, LayoutGrid, type LucideIcon,
} from "lucide-react";
import { moodMixes, type MoodId } from "@/lib/moods";

const visuals: Record<MoodId, [LucideIcon, string]> = {
  gym: [Dumbbell, "#98d54d"], morning: [Sunrise, "#ffb235"], afternoon: [Sun, "#44cadf"],
  evening: [Sunset, "#f99160"], night: [MoonStar, "#a18be8"], happy: [Smile, "#f8c83c"],
  sad: [CloudRain, "#6da4ee"], calm: [Leaf, "#54cfac"], romantic: [Heart, "#f67799"],
  heartbreak: [HeartCrack, "#e86c76"], nostalgic: [History, "#e19e55"], hopeful: [Rainbow, "#61c3ea"],
  lonely: [Frown, "#949ce4"], angry: [Angry, "#f7734a"], confident: [Crown, "#edaa42"],
  dreamy: [CloudMoon, "#b692f5"], cozy: [Coffee, "#d89269"], upbeat: [Sun, "#ffc153"],
  party: [PartyPopper, "#e873da"], dance: [Zap, "#f47aaf"], motivated: [Trophy, "#f39940"],
  chill: [Waves, "#53b8ce"], mellow: [Moon, "#ad90f2"], focus: [Headphones, "#58cbb4"],
  run: [Footprints, "#b1cf48"], drive: [Car, "#57addc"], rain: [Cloud, "#7ba9bf"], sleep: [Bed, "#9385e5"],
};

export function moodColor(id?: MoodId) {
  return id ? { "--mood-color": visuals[id][1] } as CSSProperties : undefined;
}

type PickerProps = { id: string; value: string; onChange: (value: string) => void };

export function MoodShortcuts({ id, value, onChange }: PickerProps) {
  const shortcuts = moodMixes.slice(0, 7);
  return <div className="radio-moods" role="group" aria-label="Moods and activities">
    {shortcuts.map(mix => {
      const Icon = visuals[mix.id][0];
      return <button key={mix.id} type="button" data-mood={mix.id} style={moodColor(mix.id)}
        aria-pressed={value === mix.id} onClick={() => onChange(mix.id)}><Icon aria-hidden="true"/>{mix.name}</button>;
    })}
    <button type="button" aria-label="More moods" popoverTarget={id}
      data-selected={!!value && !shortcuts.some(m => m.id === value)}><LayoutGrid aria-hidden="true"/>More</button>
  </div>;
}

const sections = [
  ...["Feelings", "Energy", "Activities", "Time of day"].map(label => [
    label, moodMixes.filter(mix => mix.group === label).map(({id, name}) => [id, name, ...visuals[id]] as const),
  ] as const),
  ["Genre", [
    ["pop", "Pop", Sparkles, "#ff88c9"],
    ["rock", "Rock", Guitar, "#ff895c"],
    ["rnb", "R&B", Waves, "#b89dff"],
    ["rap", "Rap", Mic2, "#ffc869"],
    ["indie", "Indie", Radio, "#aace67"],
    ["jazz", "Jazz", Piano, "#71cbfa"],
    ["electronic", "Electronic", AudioLines, "#6ddbcc"],
    ["acoustic", "Acoustic", Music2, "#f59f80"],
  ]],
] as const;

export function styleName(value: string) {
  for (const [, options] of sections)
    for (const [key, name] of options) if (key === value) return name;
  return "Mood & genre";
}

export function StylePicker({ id, value, onChange }: PickerProps) {
  const popup = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  function select(key: string) {
    popup.current?.hidePopover();
    (opener.current ?? button.current)?.focus({preventScroll: true});
    onChange(key);
  }
  function position() {
    const el = popup.current;
    const trigger = opener.current ?? button.current;
    if (!el?.matches(":popover-open") || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const below = rect.bottom + 9;
    const top = below + el.offsetHeight < window.innerHeight - 12
      ? below : Math.max(12, rect.top - el.offsetHeight - 9);
    el.style.setProperty("--pop-top", top + "px");
    el.style.setProperty("--pop-right", Math.max(12, innerWidth - rect.right) + "px");
  }
  return <>
    <button ref={button} className={"mix-style" + (value ? " chosen" : "")}
      aria-label={"Mood and genre" + (value ? " · " + styleName(value) : "")}
      popoverTarget={id} title="Mood and genre" onClick={() => requestAnimationFrame(position)}>
      <ListFilter /><span>{styleName(value)}</span><ChevronDown/>
    </button>
    <div id={id} ref={popup} popover="auto" aria-label="Choose a mood or genre" role="group"
      className="style-popup" onBeforeToggle={e => {
        if (e.newState === "open") {
          const active = document.activeElement;
          opener.current = active instanceof HTMLButtonElement && active.popoverTargetElement === e.currentTarget
            ? active : button.current;
        }
      }} onToggle={e => {
        if (e.currentTarget.matches(":popover-open")) {
          position();
          const selected = e.currentTarget.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
          selected?.focus({preventScroll: true});
          e.currentTarget.scrollTop = Math.max(0, (selected?.offsetTop ?? 0) - e.currentTarget.clientHeight / 2);
        }
      }}>
      <header><h3>Mood & genre</h3><button aria-label="Close picker" popoverTarget={id} popoverTargetAction="hide"><X/></button></header>
      <button className="style-all" aria-pressed={!value} onClick={() => select("")}>
        <Disc3/> All styles {!value && <Check/>}
      </button>
      {sections.map(([label, options]) => (
        <section key={label} aria-label={label}>
          <h4>{label}</h4>
          <div>{options.map(([key, name, Icon, color]) => (
            <button key={key} aria-pressed={value === key} onClick={() => select(key)}>
              <Icon style={{color}}/>{name}{value === key && <Check/>}
            </button>
          ))}</div>
        </section>
      ))}
    </div>
  </>;
}
