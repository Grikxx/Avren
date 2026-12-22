"use client"

import React from "react"
import { Play, Pause, Heart, Flame, Headphones } from "lucide-react"
import { useMusicPlayer, Track } from "@/lib/music-context"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`
}

export default function MusicCards() {
  const { currentTrack, isPlaying, playTrack, togglePlay, toggleLike, likedTrackIds, queue } =
    useMusicPlayer()

  return (
    <div className="w-full rounded-2xl border border-border/40 bg-card/60 p-5 backdrop-blur-md shadow-lg space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-border/30 pb-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
            <Flame className="size-4.5 text-orange-500" />
            Top Community Charts & Trending Drops
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Real-time streams across Web, iOS, Android, and Desktop
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="live" className="text-[10px]">
            Live Sync
          </Badge>
          <Badge variant="tbd" className="text-[10px]">
            Spatial Remix (TBD)
          </Badge>
        </div>
      </div>

      {/* Tracks Table / List */}
      <div className="space-y-1.5">
        {queue.slice(0, 5).map((track: Track, index: number) => {
          const isThisPlaying = currentTrack?.id === track.id && isPlaying
          const isSelected = currentTrack?.id === track.id
          const isLiked = likedTrackIds.has(track.id)

          return (
            <div
              key={track.id}
              onClick={() => {
                if (isSelected) {
                  togglePlay()
                } else {
                  playTrack(track)
                }
              }}
              className={cn(
                "group flex items-center justify-between gap-3 p-2.5 rounded-xl cursor-pointer transition-all duration-200 select-none",
                isSelected
                  ? "bg-primary/15 border border-primary/30 shadow-xs"
                  : "hover:bg-muted/70 border border-transparent"
              )}
            >
              {/* Left: Rank & Artwork & Track Info */}
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {/* Rank / Play Hover Button */}
                <div className="relative size-8 shrink-0 flex items-center justify-center">
                  <span
                    className={cn(
                      "font-mono text-xs font-semibold text-muted-foreground group-hover:opacity-0 transition-opacity",
                      isThisPlaying && "opacity-0"
                    )}
                  >
                    0{index + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={`Play ${track.title}`}
                    className={cn(
                      "absolute inset-0 size-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm opacity-0 group-hover:opacity-100 transition-all scale-90 group-hover:scale-100",
                      isThisPlaying && "opacity-100 scale-100"
                    )}
                  >
                    {isThisPlaying ? (
                      <Pause className="size-3.5 fill-current" />
                    ) : (
                      <Play className="size-3.5 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                {/* Cover Art */}
                <div className="relative size-10 shrink-0 rounded-lg overflow-hidden shadow-xs ring-1 ring-border/40">
                  <img
                    src={track.coverUrl}
                    alt={track.title}
                    className="size-full object-cover"
                  />
                  {isThisPlaying && (
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center gap-0.5">
                      <span className="w-1 bg-primary rounded-full animate-pulse h-3" />
                      <span className="w-1 bg-primary rounded-full animate-pulse h-4" />
                      <span className="w-1 bg-primary rounded-full animate-pulse h-2" />
                    </div>
                  )}
                </div>

                {/* Titles */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p
                      className={cn(
                        "text-xs md:text-sm font-semibold truncate",
                        isSelected ? "text-primary" : "text-foreground"
                      )}
                    >
                      {track.title}
                    </p>
                    {index === 0 && (
                      <Badge variant="default" className="text-[9px] px-1 py-0 bg-primary/80">
                        #1 TRENDING
                      </Badge>
                    )}
                    {index === 1 && (
                      <Badge variant="secondary" className="text-[9px] px-1 py-0">
                        HOT DROP
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">{track.artist}</p>
                </div>
              </div>

              {/* Middle: Genre & Stream Stats */}
              <div className="hidden md:flex items-center gap-4 text-xs text-muted-foreground">
                <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
                  {track.genre || "Electronic"}
                </span>
                <span className="font-mono text-[11px] flex items-center gap-1">
                  <Headphones className="size-3 text-primary/70" />
                  {track.playsCount || "500K"}
                </span>
              </div>

              {/* Right: Like Button & Time & Options */}
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleLike(track.id)
                  }}
                  className={cn(
                    "rounded-full text-muted-foreground hover:text-pink-500",
                    isLiked && "text-pink-500"
                  )}
                >
                  <Heart className={cn("size-3.5", isLiked && "fill-current")} />
                </Button>

                <span className="font-mono text-xs text-muted-foreground w-10 text-right">
                  {formatTime(track.duration)}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
