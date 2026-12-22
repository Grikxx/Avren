"use client";

import Link from "next/link";
import { SearchForm } from "@/components/search-form";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useSidebar } from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { useMusicPlayer } from "@/lib/music-context";
import {
  PanelLeftIcon,
  Laptop,
  Bell,
  Radio,
  Music,
} from "lucide-react";

export function SiteHeader() {
  const { toggleSidebar } = useSidebar();
  const { currentTrack, isPlaying, activeDevice, setIsDrawerOpen } = useMusicPlayer();

  return (
    <header className="sticky top-0 z-40 flex w-full items-center border-b border-border/40 bg-background/90 backdrop-blur-xl">
      <div className="flex h-(--header-height) w-full items-center justify-between gap-3 px-4">
        {/* Left: Sidebar Toggle + Avren Brand */}
        <div className="flex items-center gap-3">
          <Button
            className="h-8 w-8 rounded-lg"
            variant="ghost"
            size="icon"
            onClick={toggleSidebar}
          >
            <PanelLeftIcon className="size-4" />
          </Button>

          <Separator
            orientation="vertical"
            className="h-4 self-center opacity-50"
          />

          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="size-7 rounded-lg bg-primary/20 border border-primary/40 flex items-center justify-center text-primary group-hover:scale-105 transition-transform shadow-xs">
              <Music className="size-4" />
            </div>
            <div className="flex flex-col">
              <span className="font-extrabold tracking-tight text-base text-foreground flex items-center gap-1.5 leading-none">
                AVREN
                <span className="size-1.5 rounded-full bg-primary animate-pulse" />
              </span>
              <span className="text-[10px] text-muted-foreground font-mono tracking-wider">
                AUDIO // SOCIAL
              </span>
            </div>
          </Link>
        </div>

        {/* Center: Search Bar */}
        <div className="flex-1 max-w-md hidden md:block">
          <SearchForm className="w-full" />
        </div>

        {/* Right: Multi-Platform Device status + Actions */}
        <div className="flex items-center gap-2">
          {/* Active Music Mini-Indicator (If playing) */}
          {currentTrack && (
            <button
              type="button"
              onClick={() => setIsDrawerOpen(true)}
              className="hidden lg:flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/25 text-xs text-primary hover:bg-primary/20 transition-all cursor-pointer"
            >
              <span className="flex items-center gap-0.5">
                {[12, 18, 14].map((h, i) => (
                  <span
                    key={i}
                    className="w-1 bg-primary rounded-full animate-pulse"
                    style={{
                      height: isPlaying ? `${h}px` : "6px",
                      animationDelay: `${i * 150}ms`,
                    }}
                  />
                ))}
              </span>
              <span className="font-medium truncate max-w-[140px]">
                {currentTrack.title}
              </span>
            </button>
          )}

          {/* Multi-Platform Device Badge */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border/60 bg-card/60 text-xs text-muted-foreground">
            <Laptop className="size-3.5 text-primary" />
            <span className="font-mono text-[11px]">{activeDevice.split(" ")[0]}</span>
            <span className="size-1.5 rounded-full bg-emerald-500" />
          </div>

          {/* Social Notifications */}
          <Button
            variant="ghost"
            size="icon"
            className="size-8 rounded-full relative"
            title="Notifications"
          >
            <Bell className="size-4" />
            <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-background" />
          </Button>

          {/* Jam Room Quick Action */}
          <Button
            size="sm"
            variant="outline"
            className="rounded-full h-8 px-3 text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10 hidden sm:inline-flex"
            onClick={() => window.location.href = "/chat"}
          >
            <Radio className="size-3.5 animate-pulse text-emerald-400" />
            <span>Join Jam</span>
            <Badge variant="live" className="text-[8px] px-1 py-0">
              3 LIVE
            </Badge>
          </Button>
        </div>
      </div>
    </header>
  );
}

export default SiteHeader;
