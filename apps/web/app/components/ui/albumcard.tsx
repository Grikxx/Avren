import React, { useState, MouseEvent } from "react";
import { Play, Pause } from "lucide-react";
import { cn } from "@/lib/utils";

export type AlbumCardRounded = "sm" | "md" | "lg" | "full";

export interface AlbumCardProps {
  /** Album art URL */
  image: string;
  /** Album / track title */
  name: string;
  /** Artist name (shown under title) */
  artist?: string;
  /** Secondary line (e.g. "2024 · Album", genre, blurb) */
  description?: string;
  /** Width/height of the square artwork, in px. Default 200 */
  size?: number;
  /** Controls whether the button shows Play or Pause. Default false */
  isPlaying?: boolean;
  /** Corner radius style for the artwork. Default "md" */
  rounded?: AlbumCardRounded;
  /** Extra classes for the outer wrapper */
  className?: string;

  /** Fired when the play/pause button is clicked */
  onPlay?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Fired when the card body (artwork) is clicked, outside the button */
  onCardClick?: (e: MouseEvent<HTMLDivElement>) => void;
  /** Fired when the title text is clicked */
  onNameClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Fired when the artist text is clicked */
  onArtistClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * AlbumCard
 * A Spotify / Apple Music / YT Music style album card.
 *
 * Square artwork, hover-reveal play button, and callbacks for
 * every interactive region so you can wire it up to a real player.
 */
export default function AlbumCard({
  image,
  name,
  artist,
  description,
  size = 200,
  isPlaying = false,
  rounded = "md",
  onPlay,
  onCardClick,
  onNameClick,
  onArtistClick,
  className,
}: AlbumCardProps) {
  const [hovered, setHovered] = useState(false);

  const roundedMap: Record<AlbumCardRounded, string> = {
    sm: "rounded-md",
    md: "rounded-xl",
    lg: "rounded-2xl",
    full: "rounded-full",
  };

  const handlePlay = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onPlay?.(e);
  };

  return (
    <div
      className={cn(
        "group/card flex flex-col gap-3 p-3 rounded-xl",
        "transition-colors duration-300 hover:bg-white/5",
        "cursor-pointer select-none",
        className
      )}
      style={{ width: size + 24 }}
      onClick={onCardClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Artwork */}
      <div
        className={cn(
          "relative overflow-hidden shadow-lg ring-1 ring-white/10",
          roundedMap[rounded]
        )}
        style={{ width: size, height: size }}
      >
        <img
          src={image}
          alt={name}
          draggable={false}
          className={cn(
            "h-full w-full object-cover transition-transform duration-500 ease-out",
            hovered && "scale-105"
          )}
        />

        {/* Darkening overlay on hover */}
        <div
          className={cn(
            "absolute inset-0 bg-black/0 transition-colors duration-300",
            hovered && "bg-black/30"
          )}
        />

        {/* Play / Pause button */}
        <button
          type="button"
          aria-label={isPlaying ? `Pause ${name}` : `Play ${name}`}
          onClick={handlePlay}
          className={cn(
            "absolute bottom-2 right-2 flex items-center justify-center",
            "h-11 w-11 rounded-full bg-emerald-500 text-black shadow-xl",
            "transition-all duration-300 ease-out",
            "hover:scale-105 hover:bg-emerald-400 active:scale-95",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
            hovered || isPlaying
              ? "opacity-100 translate-y-0"
              : "opacity-0 translate-y-2 pointer-events-none group-focus-within/card:opacity-100 group-focus-within/card:translate-y-0 group-focus-within/card:pointer-events-auto"
          )}
        >
          {isPlaying ? (
            <Pause className="h-5 w-5 fill-current" strokeWidth={0} />
          ) : (
            <Play className="h-5 w-5 fill-current ml-0.5" strokeWidth={0} />
          )}
        </button>
      </div>

      {/* Text block */}
      <div className="flex flex-col gap-0.5" style={{ width: size }}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNameClick?.(e);
          }}
          className="text-left text-sm font-semibold text-white truncate hover:underline underline-offset-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/50 rounded-sm"
          title={name}
        >
          {name}
        </button>

        {artist && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onArtistClick?.(e);
            }}
            className="text-left text-xs text-white/60 truncate hover:text-white/90 hover:underline underline-offset-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/50 rounded-sm"
            title={artist}
          >
            {artist}
          </button>
        )}

        {description && (
          <p className="text-xs text-white/40 truncate" title={description}>
            {description}
          </p>
        )}
      </div>
    </div>
  );
}