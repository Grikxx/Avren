"use client"

import React, { createContext, useContext, useState, useEffect, useRef } from "react"

export interface Track {
  id: string | number
  title: string
  artist: string
  album?: string
  coverUrl: string
  duration: number // in seconds
  genre?: string
  audioSrc?: string
  likesCount?: number
  playsCount?: string
  socialSharedBy?: {
    name: string
    avatar: string
    comment: string
    timeAgo: string
  }
}

export const INITIAL_TRACKS: Track[] = [
  {
    id: 1,
    title: "Midnight Chroma",
    artist: "Neon Mirage",
    album: "Synth Odyssey",
    coverUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600&auto=format&fit=crop&q=80",
    duration: 224,
    genre: "Synthwave",
    playsCount: "1.4M",
    likesCount: 84200,
    socialSharedBy: {
      name: "Elena Rostova",
      avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=96&h=96&fit=crop",
      comment: "Night driving through Tokyo with this on repeat! 💜✨",
      timeAgo: "12m ago"
    }
  },
  {
    id: 2,
    title: "Resonance Void",
    artist: "Aetheria",
    album: "Parallel Horizons",
    coverUrl: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80",
    duration: 198,
    genre: "Ambient",
    playsCount: "890K",
    likesCount: 62100,
    socialSharedBy: {
      name: "Marcus Vance",
      avatar: "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      comment: "Headphones recommended. The spatial bass on this is unreal.",
      timeAgo: "45m ago"
    }
  },
  {
    id: 3,
    title: "Solitude in Berlin",
    artist: "Klangwerk",
    album: "Underground 04",
    coverUrl: "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80",
    duration: 275,
    genre: "Melodic Techno",
    playsCount: "2.1M",
    likesCount: 145000,
    socialSharedBy: {
      name: "Sophia Chen",
      avatar: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=96&h=96&fit=crop",
      comment: "Dropping this in the Berghain jam room right now 🔥",
      timeAgo: "2h ago"
    }
  },
  {
    id: 4,
    title: "Afterglow Protocol",
    artist: "Subterranean",
    album: "Dark Matter EP",
    coverUrl: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=600&auto=format&fit=crop&q=80",
    duration: 210,
    genre: "Future Garage",
    playsCount: "640K",
    likesCount: 41200,
  },
  {
    id: 5,
    title: "Velvet Horizon",
    artist: "Luna Sol",
    album: "Ethereal Echoes",
    coverUrl: "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80",
    duration: 242,
    genre: "Lo-Fi Beats",
    playsCount: "3.7M",
    likesCount: 289000,
  },
  {
    id: 6,
    title: "Quantum Drift",
    artist: "Hyperion FX",
    album: "Singularity",
    coverUrl: "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=600&auto=format&fit=crop&q=80",
    duration: 185,
    genre: "Cyberpunk",
    playsCount: "920K",
    likesCount: 58000,
  }
]

export interface MusicPlayerContextType {
  currentTrack: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  isShuffle: boolean
  repeatMode: "off" | "all" | "one"
  queue: Track[]
  likedTrackIds: Set<string | number>
  activeDevice: string
  isDrawerOpen: boolean
  playTrack: (track: Track) => void
  togglePlay: () => void
  nextTrack: () => void
  prevTrack: () => void
  seekTo: (time: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  toggleRepeat: () => void
  toggleLike: (trackId: string | number) => void
  setActiveDevice: (device: string) => void
  setIsDrawerOpen: (open: boolean) => void
  addToQueue: (track: Track) => void
}

const MusicPlayerContext = createContext<MusicPlayerContextType | null>(null)

export function MusicPlayerProvider({ children }: { children: React.ReactNode }) {
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null)
  const [isPlaying, setIsPlaying] = useState<boolean>(false)
  const [currentTime, setCurrentTime] = useState<number>(0)
  const [duration, setDuration] = useState<number>(224)
  const [volume, setVolumeState] = useState<number>(80)
  const [isMuted, setIsMuted] = useState<boolean>(false)
  const [isShuffle, setIsShuffle] = useState<boolean>(false)
  const [repeatMode, setRepeatMode] = useState<"off" | "all" | "one">("all")
  const [queue, setQueue] = useState<Track[]>(INITIAL_TRACKS)
  const [likedTrackIds, setLikedTrackIds] = useState<Set<string | number>>(new Set([1, 3]))
  const [activeDevice, setActiveDevice] = useState<string>("Web Player (Active)")
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false)

  const progressTimerRef = useRef<NodeJS.Timeout | null>(null)
  const nextTrackRef = useRef<() => void>(() => {})

  // Manage simulated playback timer with looping
  useEffect(() => {
    if (isPlaying) {
      progressTimerRef.current = setInterval(() => {
        setCurrentTime((prev) => {
          if (prev >= duration) {
            if (repeatMode === "one") {
              return 0
            }
            // Advance to next
            nextTrackRef.current()
            return 0
          }
          return prev + 1
        })
      }, 1000)
    } else {
      if (progressTimerRef.current) {
        clearInterval(progressTimerRef.current)
      }
    }
    return () => {
      if (progressTimerRef.current) {
        clearInterval(progressTimerRef.current)
      }
    }
  }, [isPlaying, duration, repeatMode])

  const playTrack = (track: Track) => {
    setCurrentTrack(track)
    setDuration(track.duration || 200)
    setCurrentTime(0)
    setIsPlaying(true)
  }

  const togglePlay = () => {
    if (!currentTrack) {
      const fallback = queue[0] ?? INITIAL_TRACKS[0]!
      playTrack(fallback)
      return
    }
    setIsPlaying((prev) => !prev)
  }

  const nextTrack = () => {
    if (!queue.length) return
    const currentIndex = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : -1
    let nextIndex = 0
    if (isShuffle) {
      nextIndex = Math.floor(Math.random() * queue.length)
    } else if (currentIndex >= 0 && currentIndex < queue.length - 1) {
      nextIndex = currentIndex + 1
    }
    const next = queue[nextIndex] ?? queue[0] ?? INITIAL_TRACKS[0]!
    setCurrentTrack(next)
    setDuration(next.duration || 200)
    setCurrentTime(0)
    setIsPlaying(true)
  }
  nextTrackRef.current = nextTrack

  const prevTrack = () => {
    if (!queue.length) return
    if (currentTime > 4) {
      // Restart current track if played more than 4s
      setCurrentTime(0)
      return
    }
    const currentIndex = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : 0
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : queue.length - 1
    const prev = queue[prevIndex] ?? queue[0] ?? INITIAL_TRACKS[0]!
    setCurrentTrack(prev)
    setDuration(prev.duration || 200)
    setCurrentTime(0)
    setIsPlaying(true)
  }

  const seekTo = (time: number) => {
    setCurrentTime(time)
  }

  const setVolume = (newVol: number) => {
    setVolumeState(newVol)
    if (newVol > 0 && isMuted) {
      setIsMuted(false)
    }
  }

  const toggleMute = () => {
    setIsMuted((prev) => !prev)
  }

  const toggleShuffle = () => {
    setIsShuffle((prev) => !prev)
  }

  const toggleRepeat = () => {
    setRepeatMode((prev) => {
      if (prev === "off") return "all"
      if (prev === "all") return "one"
      return "off"
    })
  }

  const toggleLike = (trackId: string | number) => {
    setLikedTrackIds((prev) => {
      const next = new Set(prev)
      if (next.has(trackId)) {
        next.delete(trackId)
      } else {
        next.add(trackId)
      }
      return next
    })
  }

  const addToQueue = (track: Track) => {
    setQueue((prev) => [...prev, track])
  }

  return (
    <MusicPlayerContext.Provider
      value={{
        currentTrack,
        isPlaying,
        currentTime,
        duration,
        volume: isMuted ? 0 : volume,
        isMuted,
        isShuffle,
        repeatMode,
        queue,
        likedTrackIds,
        activeDevice,
        isDrawerOpen,
        playTrack,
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
        addToQueue,
      }}
    >
      {children}
    </MusicPlayerContext.Provider>
  )
}

export function useMusicPlayer() {
  const context = useContext(MusicPlayerContext)
  if (!context) {
    throw new Error("useMusicPlayer must be used within a MusicPlayerProvider")
  }
  return context
}
