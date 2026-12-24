import { useState } from "react";
import {
  ArrowLeft, AudioLines, Check, Heart, House, Library, Play,
  RotateCcw, Search, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Volume2,
} from "lucide-react";
import { choices, defaults, designPresets, type Choice } from "@/lib/appearance";
import { lead, picks } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";
import { Artwork, RecordDisc } from "./artwork";

const groups = {
  Presets: [] as readonly (readonly [Choice, string])[],
  Player: [
    ["player", "Player bar style"],
    ["controls", "Play button shape"],
    ["seek", "Progress bar"],
    ["artwork", "Now playing artwork"],
    ["miniArt", "Mini player cover"],
    ["ambient", "Ambient glow"],
    ["spinSpeed", "Vinyl spin speed"],
    ["lyricsSize", "Lyrics text size"],
  ],
  Style: [
    ["accent", "Accent color"],
    ["backdrop", "Background style"],
    ["surface", "Card surface"],
    ["contrast", "Contrast"],
    ["saturation", "Color intensity"],
    ["shadows", "Elevation shadows"],
    ["borders", "Borders & dividers"],
  ],
  Type: [
    ["titles", "Heading font"],
    ["bodyFont", "Body font"],
    ["headingWeight", "Heading weight"],
    ["caseStyle", "Heading case"],
    ["text", "Song text size"],
    ["spacing", "Letter spacing"],
  ],
  Layout: [
    ["navigation", "Navigation style"],
    ["corners", "Corner radius"],
    ["dialogs", "Pop-ups & sheets"],
    ["width", "Content width"],
    ["gap", "Section spacing"],
    ["header", "Top header"],
  ],
  Motion: [
    ["transition", "Page transitions"],
    ["searching", "Search animation"],
    ["animSpeed", "Animation speed"],
    ["hoverEffect", "Button hover feel"],
    ["blurQuality", "Glass blur"],
  ],
  Home: [
    ["spotlight", "Top spotlight"],
    ["shortcuts", "Quick access"],
    ["first", "First section"],
    ["recent", "Recently played"],
  ],
  Library: [
    ["library", "Collections view"],
    ["density", "Song spacing"],
    ["thumbnails", "Song thumbnails"],
    ["numbers", "Track numbers"],
    ["plays", "Play counts"],
    ["cardHover", "Card hover effect"],
  ],
} as const satisfies Record<string, readonly (readonly [Choice, string])[]>;
type Group = keyof typeof groups;

export function CustomizeButton() {
  const { open } = useStudio();
  return (
    <button className="customize-link" onClick={() => open("customize")}>
      <SlidersHorizontal /> Customize interface
    </button>
  );
}

function Preview({ group }: { group: Group }) {
  const { design, music } = useStudio();
  const track = music.state.track.id ? music.state.track : lead;
  const home = group === "Home";
  return (
    <div className="design-preview" aria-hidden="true">
      {group === "Library" ? (
        <>
          <div className="sample-collection">
            {picks.slice(0, 4).map((t) => (
              <Artwork key={t.id} track={t} />
            ))}
          </div>
          <div className="sample-library">
            {[lead, picks[0]!].map((t, i) => (
              <div key={t.id}>
                <span className="track-no">
                  {design.numbers === "Animated" && i === 0 ? <AudioLines /> : i + 1}
                </span>
                <span className="thumbnail">
                  <Artwork track={t} />
                </span>
                <span className="labels">
                  <b>{t.title}</b>
                  <small>{t.artist}</small>
                </span>
                {design.plays === "Visible" && <span className="sample-plays">Plays</span>}
                <Heart />
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="sample-page">
            {group === "Layout" && (
              <div className="sample-nav">
                <House />
                <span>Home</span>
                <Library />
                <span>Library</span>
              </div>
            )}
            {group === "Motion" || group === "Layout" ? (
              <div className="sample-search" key={design.transition + design.animSpeed}>
                <Search />
                <div className="search-signal">
                  {[6, 14, 10, 22, 8, 17, 5].map((h, i) => (
                    <i key={i} style={{ height: h, animationDelay: -i * 0.1 + "s" }} />
                  ))}
                </div>
                <i />
              </div>
            ) : (
              <>
                <div className="sample-title">
                  <small>{home ? "Home" : "Now playing"}</small>
                  <b>
                    {home
                      ? design.first === "Likes"
                        ? "Liked songs"
                        : design.first === "Recent"
                          ? "Recently played"
                          : "Your playlists"
                      : track.title}
                  </b>
                  {home ? (
                    design.shortcuts !== "Hidden" && (
                      <span className="sample-tiles">
                        <i />
                        <i />
                        <i />
                      </span>
                    )
                  ) : (
                    <span>{track.artist}</span>
                  )}
                </div>
                {home ? (
                  <div className="sample-home">
                    {design.spotlight !== "Hidden" && (
                      <img src="/art/horizon.jpg" alt="" draggable={false} />
                    )}
                    {design.recent !== "Hidden" && (
                      <div>
                        {picks.slice(0, 3).map((t) => (
                          <Artwork key={t.id} track={t} />
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="sample-art">
                    {design.artwork !== "Cover" && <RecordDisc track={track} />}
                    {design.artwork !== "Vinyl" && (
                      <Artwork className="record-cover" track={track} />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          {(group === "Player" || group === "Style" || group === "Presets" || group === "Type") && (
            <div className="sample-bar">
              {design.miniArt !== "Hidden" && <Artwork track={track} />}
              <Heart />
              <SkipBack />
              <span className="sample-play">
                <Play fill="currentColor" />
              </span>
              <SkipForward />
              <span className="sample-progress" />
              <Volume2 />
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Customize() {
  const { open, design, customize, motion, animate } = useStudio();
  const [group, setGroup] = useState<Group>("Presets");
  const changed = (Object.keys(choices) as Choice[]).some((k) => design[k] !== defaults[k]);
  const totalOptions = Object.values(choices).reduce((sum, list) => sum + list.length, 0);
  return (
    <section className="designer">
      <h2>
        <button title="Back to settings" onClick={() => open("settings")}>
          <ArrowLeft />
        </button>
        Customize interface
        <small className="design-count">{Object.keys(choices).length} settings · {totalOptions} styles</small>
      </h2>
      <div className="design-groups" role="group" aria-label="Interface sections">
        {(Object.keys(groups) as Group[]).map((section) => (
          <button
            key={section}
            aria-pressed={section === group}
            onClick={() => setGroup(section)}
          >
            {section}
          </button>
        ))}
      </div>
      <Preview group={group} />
      <div className="design-options" key={group}>
        {group === "Presets" ? (
          <div className="preset-grid">
            {designPresets.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="preset-card"
                onClick={() => customize({ ...defaults, ...preset.patch })}
              >
                <span className="preset-dot" style={{ background: preset.swatch }} />
                <b>{preset.name}</b>
                <small>{preset.note}</small>
                <Sparkles size={13} />
              </button>
            ))}
          </div>
        ) : (
          groups[group].map(([key, label]) => (
            <fieldset key={key}>
              <legend>{label}</legend>
              <div className={"choose-" + key + (choices[key].length > 5 ? " wrap" : "")}>
                {choices[key].map((value) => (
                  <button
                    key={value}
                    aria-label={value}
                    title={value}
                    aria-pressed={design[key] === value}
                    className={key === "accent" ? "accent-" + value.toLowerCase() : undefined}
                    onClick={() => customize({ [key]: value })}
                  >
                    {key === "accent" && value !== "Theme" ? (
                      <i>{design[key] === value && <Check />}</i>
                    ) : (
                      value
                    )}
                  </button>
                ))}
              </div>
            </fieldset>
          ))
        )}
        {group === "Motion" && (
          <button
            className="action suggest-toggle motion-toggle"
            role="switch"
            aria-checked={motion}
            onClick={() => animate(!motion)}
          >
            Animations
            <span />
          </button>
        )}
      </div>
      <div className="design-footer">
        <button disabled={!changed} onClick={() => customize(defaults)}>
          <RotateCcw />
          Reset all
        </button>
        <button className="primary" onClick={() => open("")}>
          Done
        </button>
      </div>
    </section>
  );
}
