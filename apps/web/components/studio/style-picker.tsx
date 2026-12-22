import { useId, useRef } from "react";
import {
  AudioLines, Check, ChevronDown, Disc3, Guitar, Headphones, ListFilter,
  Mic2, Moon, Music2, Piano, Radio, Sparkles, Sun, Waves, X, Zap,
} from "lucide-react";

const sections = [
  ["Mood", [
    ["mellow", "Mellow", Moon, "#b39cff"],
    ["upbeat", "Upbeat", Sun, "#ffbe57"],
    ["dance", "Dance", Zap, "#fc839f"],
    ["focus", "Focus", Headphones, "#5adbc1"],
  ]],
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

export function StylePicker({ value, onChange }: {value: string; onChange: (value: string) => void}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  function select(key: string) {
    popup.current?.hidePopover();
    button.current?.focus({preventScroll: true});
    onChange(key);
  }
  function position() {
    const el = popup.current;
    const trigger = button.current;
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
      className="style-popup" onToggle={e => {
        if (e.currentTarget.matches(":popover-open")) {
          position();
          e.currentTarget.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({preventScroll: true});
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
