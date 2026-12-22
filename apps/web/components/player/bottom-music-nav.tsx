"use client"

import React, { useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { motion, AnimatePresence } from "framer-motion"
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  ListMusic,
  Maximize2,
  Minimize2,
  Laptop,
  Smartphone,
  Radio,
  Sparkles,
  Compass,
  Users,
  Flame,
  ChevronUp,
} from "lucide-react"

import { useMusicPlayer } from "@/lib/music-context"
import { Slider } from "@/components/ui/slider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`
}

export function BottomMusicNav() {
  const pathname = usePathname()
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    queue,
    likedTrackIds,
    activeDevice,
    isDrawerOpen,
    togglePlay,
    nextTrack,
    prevTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleShuffle,
    toggleRepeat,
    toggleLike,
    setActiveDevice,
    setIsDrawerOpen,
    playTrack,
  } = useMusicPlayer()

  const [showDeviceMenu, setShowDeviceMenu] = useState(false)
  const [showQueueMenu, setShowQueueMenu] = useState(false)

  const isCurrentLiked = currentTrack ? likedTrackIds.has(currentTrack.id) : false

  // Fallback if no track has been picked yet
  const hasActiveTrack = currentTrack !== null

  return (
    <>
      {/* ========================================================================= */}
      {/* EXPANDED FULL NOW-PLAYING DRAWER                                         */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isDrawerOpen && currentTrack && (
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 220 }}
            className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-2xl p-6 md:p-12 overflow-y-auto"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-border/40 pb-4">
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setIsDrawerOpen(false)}
                  className="rounded-full"
                >
                  <ChevronUp className="size-5 rotate-180" />
                </Button>
                <div>
                  <h3 className="font-semibold text-lg flex items-center gap-2">
                    Now Playing
                    <Badge variant="live" className="text-[10px]">
                      Live Session
                    </Badge>
                  </h3>
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Laptop className="size-3 text-primary" /> {activeDevice}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Badge variant="tbd">Multi-Platform Handoff (TBD)</Badge>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsDrawerOpen(false)}
                  className="rounded-full text-xs"
                >
                  <Minimize2 className="size-3.5 mr-1" /> Close
                </Button>
              </div>
            </div>

            {/* Drawer Body Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 my-auto py-8 max-w-6xl mx-auto w-full">
              {/* Artwork & Visualizer */}
              <div className="lg:col-span-5 flex flex-col items-center justify-center text-center">
                <div className="relative group size-64 md:size-80 rounded-3xl overflow-hidden shadow-2xl ring-1 ring-primary/30">
                  <img
                    src={currentTrack.coverUrl}
                    alt={currentTrack.title}
                    className={cn(
                      "size-full object-cover transition-transform duration-700",
                      isPlaying ? "scale-105" : "scale-100"
                    )}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  
                  {/* Dynamic Visualizer Overlay */}
                  <div className="absolute bottom-4 inset-x-0 flex items-end justify-center gap-1 px-4 h-12">
                    {[40, 75, 55, 90, 65, 80, 45, 95, 60, 85, 50, 70, 40].map((h, i) => (
                      <span
                        key={i}
                        className={cn(
                          "w-1.5 rounded-full bg-primary transition-all duration-300",
                          isPlaying ? "animate-pulse" : "h-2"
                        )}
                        style={{
                          height: isPlaying ? `${h}%` : "15%",
                          animationDelay: `${i * 120}ms`,
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-6 flex flex-col items-center">
                  <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
                    {currentTrack.title}
                  </h2>
                  <p className="text-base text-muted-foreground mt-1">{currentTrack.artist}</p>
                  <div className="flex items-center gap-2 mt-3">
                    <Badge variant="secondary">{currentTrack.genre || "Electronic"}</Badge>
                    <Badge variant="outline">{currentTrack.album || "Single"}</Badge>
                  </div>
                </div>
              </div>

              {/* Social Activity & Live Lyrics / TBD Hub */}
              <div className="lg:col-span-7 flex flex-col gap-6 justify-center">
                {/* Social Vibes Banner */}
                {currentTrack.socialSharedBy && (
                  <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 backdrop-blur-xs flex items-center gap-4">
                    <img
                      src={currentTrack.socialSharedBy.avatar}
                      alt={currentTrack.socialSharedBy.name}
                      className="size-12 rounded-full ring-2 ring-primary/40 object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">
                          {currentTrack.socialSharedBy.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {currentTrack.socialSharedBy.timeAgo}
                        </span>
                      </div>
                      <p className="text-xs text-foreground/90 mt-0.5 italic">
                        &ldquo;{currentTrack.socialSharedBy.comment}&rdquo;
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleLike(currentTrack.id)}
                      className={cn(
                        "rounded-full gap-1.5",
                        isCurrentLiked && "text-pink-500 hover:text-pink-600"
                      )}
                    >
                      <Heart
                        className={cn("size-4", isCurrentLiked && "fill-current")}
                      />
                      <span className="text-xs">{currentTrack.likesCount}</span>
                    </Button>
                  </div>
                )}

                {/* Lyrics & AI Stems (Marked TBD) */}
                <div className="rounded-2xl border border-border/40 bg-card/40 p-6 flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-sm flex items-center gap-2">
                      <Sparkles className="size-4 text-primary" />
                      Synchronized Lyrics & Stems
                    </h4>
                    <Badge variant="tbd">TBD • In Labs</Badge>
                  </div>
                  <div className="space-y-3 py-4 text-center">
                    <p className="text-muted-foreground/60 text-sm italic">
                      Time-synced lyric karaoke, vocal isolation, and stem remixing are being calibrated.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                      <Badge variant="outline" className="text-xs">
                        Vocals (TBD)
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        Bassline (TBD)
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        Drums (TBD)
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        Synths (TBD)
                      </Badge>
                    </div>
                  </div>
                </div>

                {/* Scrubber & Controls inside Drawer */}
                <div className="rounded-2xl border border-border/40 bg-card/60 p-6 space-y-4">
                  <div className="space-y-1.5">
                    <Slider
                      value={currentTime}
                      max={duration}
                      onChange={seekTo}
                      className="w-full"
                    />
                    <div className="flex justify-between text-xs text-muted-foreground font-mono">
                      <span>{formatTime(currentTime)}</span>
                      <span>{formatTime(duration)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-6 pt-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggleShuffle}
                      className={cn("rounded-full", isShuffle && "text-primary")}
                    >
                      <Shuffle className="size-5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={prevTrack}
                      className="rounded-full"
                    >
                      <SkipBack className="size-6" />
                    </Button>
                    <Button
                      size="icon"
                      onClick={togglePlay}
                      className="size-14 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/25 scale-105 active:scale-95 transition-all"
                    >
                      {isPlaying ? (
                        <Pause className="size-7 fill-current" />
                      ) : (
                        <Play className="size-7 fill-current ml-1" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={nextTrack}
                      className="rounded-full"
                    >
                      <SkipForward className="size-6" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggleRepeat}
                      className={cn("rounded-full", repeatMode !== "off" && "text-primary")}
                    >
                      {repeatMode === "one" ? (
                        <Repeat1 className="size-5" />
                      ) : (
                        <Repeat className="size-5" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* POPUP: MULTI-PLATFORM DEVICE SWITCHER                                     */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showDeviceMenu && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            className="fixed bottom-24 right-4 md:right-12 z-40 w-72 rounded-2xl border border-border/60 bg-card/95 backdrop-blur-xl p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-border/40 pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Radio className="size-3.5 text-primary" /> Connected Devices
              </span>
              <Badge variant="tbd" className="text-[9px]">
                Sync TBD
              </Badge>
            </div>

            <div className="space-y-1.5 text-sm">
              <button
                type="button"
                onClick={() => {
                  setActiveDevice("Web Player (Active)")
                  setShowDeviceMenu(false)
                }}
                className={cn(
                  "w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors text-left",
                  activeDevice.includes("Web")
                    ? "bg-primary/15 text-primary font-medium"
                    : "hover:bg-muted text-muted-foreground"
                )}
              >
                <div className="flex items-center gap-2.5">
                  <Laptop className="size-4" />
                  <span>Web Player</span>
                </div>
                <Badge variant="live" className="text-[9px]">
                  Listening
                </Badge>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveDevice("iPhone 16 Pro")
                  setShowDeviceMenu(false)
                }}
                className={cn(
                  "w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors text-left",
                  activeDevice.includes("iPhone")
                    ? "bg-primary/15 text-primary font-medium"
                    : "hover:bg-muted text-muted-foreground"
                )}
              >
                <div className="flex items-center gap-2.5">
                  <Smartphone className="size-4" />
                  <span>iPhone 16 Pro</span>
                </div>
                <span className="text-[10px] text-muted-foreground">Nearby</span>
              </button>

              <div className="flex items-center justify-between px-3 py-2 rounded-xl text-muted-foreground/60 cursor-not-allowed">
                <div className="flex items-center gap-2.5">
                  <Laptop className="size-4" />
                  <span>MacBook Studio</span>
                </div>
                <Badge variant="tbd" className="text-[9px]">
                  TBD
                </Badge>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* POPUP: UP NEXT QUEUE                                                      */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showQueueMenu && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            className="fixed bottom-24 right-4 md:right-16 z-40 w-80 max-h-96 overflow-y-auto rounded-2xl border border-border/60 bg-card/95 backdrop-blur-xl p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between border-b border-border/40 pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <ListMusic className="size-3.5 text-primary" /> Up Next Queue
              </span>
              <span className="text-xs text-muted-foreground">{queue.length} songs</span>
            </div>

            <div className="space-y-1.5">
              {queue.map((track, i) => {
                const isThisCurrent = currentTrack?.id === track.id
                return (
                  <div
                    key={track.id}
                    onClick={() => {
                      playTrack(track)
                      setShowQueueMenu(false)
                    }}
                    className={cn(
                      "flex items-center gap-3 p-2 rounded-xl cursor-pointer transition-colors group",
                      isThisCurrent ? "bg-primary/15 border border-primary/25" : "hover:bg-muted"
                    )}
                  >
                    <span className="text-xs text-muted-foreground w-4 text-center">
                      {isThisCurrent && isPlaying ? (
                        <span className="size-2 rounded-full bg-primary animate-ping inline-block" />
                      ) : (
                        i + 1
                      )}
                    </span>
                    <img
                      src={track.coverUrl}
                      alt={track.title}
                      className="size-9 rounded-lg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "text-xs font-medium truncate",
                          isThisCurrent ? "text-primary" : "text-foreground"
                        )}
                      >
                        {track.title}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">{track.artist}</p>
                    </div>
                    <span className="text-[10px] text-muted-foreground font-mono">
                      {formatTime(track.duration)}
                    </span>
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* MASTER DYNAMIC BOTTOM BAR: MORPHS BETWEEN NAV PILL & FULL MUSIC DOCK     */}
      {/* ========================================================================= */}
      <div className="fixed inset-x-0 bottom-3 z-30 flex justify-center px-3 pointer-events-none">
        <motion.div
          layout
          transition={{
            type: "spring",
            stiffness: 320,
            damping: 28,
            mass: 0.9,
          }}
          className={cn(
            "pointer-events-auto rounded-full border border-primary/25 bg-card/90 dark:bg-card/90 backdrop-blur-2xl shadow-2xl shadow-primary/10 transition-shadow duration-300",
            hasActiveTrack
              ? "w-full max-w-5xl px-3 md:px-5 py-2 md:py-2.5 h-auto"
              : "w-auto px-2 py-1.5 h-[54px]"
          )}
        >
          {hasActiveTrack ? (
            /* ======================================================================= */
            /* 1. EXPANDED MUSIC CONTROLLER DOCK (WHEN PLAYING / ACTIVE)               */
            /* ======================================================================= */
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.25 }}
              className="flex flex-col md:flex-row items-center justify-between gap-2 md:gap-6"
            >
              {/* Left: Track Details & Album Art */}
              <div className="flex items-center gap-3 w-full md:w-1/4 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsDrawerOpen(true)}
                  className="relative group shrink-0 size-11 md:size-12 rounded-xl overflow-hidden shadow-md ring-1 ring-primary/30 cursor-pointer"
                  title="Open Now Playing drawer"
                >
                  <img
                    src={currentTrack.coverUrl}
                    alt={currentTrack.title}
                    className={cn(
                      "size-full object-cover transition-transform duration-500 group-hover:scale-110",
                      isPlaying && "animate-spin-slow"
                    )}
                  />
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Maximize2 className="size-4 text-white" />
                  </div>
                </button>

                <div className="min-w-0 flex-1 cursor-pointer" onClick={() => setIsDrawerOpen(true)}>
                  <p className="font-semibold text-xs md:text-sm text-foreground truncate hover:text-primary transition-colors">
                    {currentTrack.title}
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">{currentTrack.artist}</p>
                </div>

                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => toggleLike(currentTrack.id)}
                  className={cn(
                    "rounded-full text-muted-foreground hover:text-pink-500",
                    isCurrentLiked && "text-pink-500"
                  )}
                  title="Like Track"
                >
                  <Heart
                    className={cn("size-4 transition-transform active:scale-125", isCurrentLiked && "fill-current")}
                  />
                </Button>
              </div>

              {/* Center: Playback Controls & Scrubber */}
              <div className="flex flex-col items-center justify-center w-full md:w-2/4 max-w-md">
                <div className="flex items-center gap-3 md:gap-4">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={toggleShuffle}
                    className={cn(
                      "rounded-full text-muted-foreground hover:text-foreground hidden sm:inline-flex",
                      isShuffle && "text-primary"
                    )}
                    title="Shuffle"
                  >
                    <Shuffle className="size-3.5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={prevTrack}
                    className="rounded-full text-foreground hover:text-primary"
                    title="Previous"
                  >
                    <SkipBack className="size-4" />
                  </Button>

                  <Button
                    size="icon"
                    onClick={togglePlay}
                    className="size-9 md:size-10 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground shadow-md shadow-primary/30 transition-transform active:scale-95"
                    title={isPlaying ? "Pause" : "Play"}
                  >
                    {isPlaying ? (
                      <Pause className="size-4 fill-current" />
                    ) : (
                      <Play className="size-4 fill-current ml-0.5" />
                    )}
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={nextTrack}
                    className="rounded-full text-foreground hover:text-primary"
                    title="Next"
                  >
                    <SkipForward className="size-4" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={toggleRepeat}
                    className={cn(
                      "rounded-full text-muted-foreground hover:text-foreground hidden sm:inline-flex",
                      repeatMode !== "off" && "text-primary"
                    )}
                    title="Repeat"
                  >
                    {repeatMode === "one" ? (
                      <Repeat1 className="size-3.5" />
                    ) : (
                      <Repeat className="size-3.5" />
                    )}
                  </Button>
                </div>

                {/* Scrubber Slider with Timestamps */}
                <div className="w-full flex items-center gap-2.5 px-2 mt-0.5">
                  <span className="text-[10px] text-muted-foreground font-mono w-7 text-right">
                    {formatTime(currentTime)}
                  </span>
                  <Slider
                    value={currentTime}
                    max={duration}
                    onChange={seekTo}
                    className="flex-1"
                  />
                  <span className="text-[10px] text-muted-foreground font-mono w-7">
                    {formatTime(duration)}
                  </span>
                </div>
              </div>

              {/* Right: Volume & Multi-Platform Device Switcher */}
              <div className="hidden md:flex items-center justify-end gap-2.5 w-1/4">
                {/* Multi-Platform Device Button */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowDeviceMenu(!showDeviceMenu)}
                  className="rounded-full h-7 px-2.5 text-[11px] gap-1.5 border-primary/30 bg-primary/5 hover:bg-primary/10"
                >
                  <Laptop className="size-3 text-primary" />
                  <span className="truncate max-w-[80px]">Web</span>
                  <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                </Button>

                {/* Queue Toggle */}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setShowQueueMenu(!showQueueMenu)}
                  className={cn("rounded-full text-muted-foreground", showQueueMenu && "text-primary")}
                  title="Queue"
                >
                  <ListMusic className="size-4" />
                </Button>

                {/* Volume Slider */}
                <div className="flex items-center gap-1.5 w-24">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={toggleMute}
                    className="rounded-full text-muted-foreground hover:text-foreground"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="size-3.5 text-destructive" />
                    ) : (
                      <Volume2 className="size-3.5" />
                    )}
                  </Button>
                  <Slider
                    value={volume}
                    max={100}
                    onChange={setVolume}
                    className="w-16"
                  />
                </div>

                {/* Drawer Maximize */}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setIsDrawerOpen(true)}
                  className="rounded-full text-muted-foreground hover:text-primary"
                  title="Expand to Fullscreen"
                >
                  <Maximize2 className="size-3.5" />
                </Button>
              </div>
            </motion.div>
          ) : (
            /* ======================================================================= */
            /* 2. DEFAULT FLOATING NAVIGATION PILL (WHEN IDLE)                         */
            /* ======================================================================= */
            <motion.nav
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.2 }}
              className="flex items-center gap-1 px-1 h-full"
            >
              {[
                { label: "Discover", href: "/", icon: Compass },
                { label: "Feed", href: "#feed", icon: Flame },
                { label: "Rooms", href: "/chat", icon: Users },
                { label: "Platforms", href: "#platform", icon: Laptop },
              ].map((item) => {
                const Icon = item.icon
                const isActive = pathname === item.href
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors select-none",
                      isActive
                        ? "bg-primary/15 text-primary"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted"
                    )}
                  >
                    <Icon className="size-4" />
                    <span>{item.label}</span>
                  </Link>
                )
              })}

              {/* Quick Play Trigger Pill */}
              <div className="h-4 w-px bg-border/60 mx-1" />
              <Button
                size="sm"
                onClick={togglePlay}
                className="rounded-full h-8 px-3 text-xs gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm"
              >
                <Play className="size-3.5 fill-current" />
                <span>Play Avren Mix</span>
              </Button>
            </motion.nav>
          )}
        </motion.div>
      </div>
    </>
  )
}

export default BottomMusicNav
