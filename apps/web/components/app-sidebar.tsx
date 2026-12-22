"use client"

import * as React from "react"
import Link from "next/link"
import {
  Compass,
  Flame,
  Radio,
  Library,
  Users,
  MessageSquare,
  Sparkles,
  Laptop,
  Smartphone,
  Monitor,
  Headphones,
  Sliders,
  Wallet,
  Mic,
  Tv,
  Music2,
  Share2,
} from "lucide-react"

import { NavMain, type NavMainItem } from "@/components/nav-main"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar"
import { Badge } from "@/components/ui/badge"

const musicNavData: {
  user: {
    name: string
    email: string
    avatar: string
  }
  listenItems: NavMainItem[]
  socialItems: NavMainItem[]
  platformItems: NavMainItem[]
  creatorItems: NavMainItem[]
} = {
  user: {
    name: "Grikxx",
    email: "grikxx@avren.audio",
    avatar: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=96&h=96&fit=crop",
  },
  listenItems: [
    {
      title: "Discover Weekly",
      url: "/",
      icon: <Compass className="size-4" />,
      isActive: true,
    },
    {
      title: "Trending Charts",
      url: "#charts",
      icon: <Flame className="size-4 text-orange-400" />,
      badge: "Top 50",
      badgeVariant: "secondary",
    },
    {
      title: "Radio & Moods",
      url: "#radio",
      icon: <Radio className="size-4" />,
      items: [
        { title: "Deep Focus Ambient", url: "#radio-ambient" },
        { title: "Cyberpunk & Synthwave", url: "#radio-synth" },
        { title: "Melodic Techno 128", url: "#radio-techno" },
      ],
    },
    {
      title: "Your Library",
      url: "#library",
      icon: <Library className="size-4" />,
      items: [
        { title: "Liked Songs", url: "#liked", badge: "28" },
        { title: "Downloaded (Offline)", url: "#offline", badge: "TBD", badgeVariant: "tbd" },
        { title: "Collaborative Playlists", url: "#collabs" },
      ],
    },
  ],
  socialItems: [
    {
      title: "Live Jam Rooms",
      url: "/chat",
      icon: <Users className="size-4 text-emerald-400" />,
      isActive: true,
      badge: "LIVE",
      badgeVariant: "live",
      items: [
        { title: "Neo Tokyo Chill (#1)", url: "/chat", badge: "1.2k", badgeVariant: "secondary" },
        { title: "Berghain Virtual Hall (#2)", url: "/chat", badge: "840", badgeVariant: "secondary" },
        { title: "Ambient Dreams Lounge (#3)", url: "/chat", badge: "310", badgeVariant: "secondary" },
      ],
    },
    {
      title: "Community Feed",
      url: "#feed",
      icon: <Share2 className="size-4 text-primary" />,
    },
    {
      title: "Friend Chat & Drops",
      url: "/chat",
      icon: <MessageSquare className="size-4" />,
      badge: "3 New",
      badgeVariant: "default",
    },
    {
      title: "Vibe Radar",
      url: "#radar",
      icon: <Sparkles className="size-4 text-yellow-400" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
  ],
  platformItems: [
    {
      title: "Web Player",
      url: "/",
      icon: <Laptop className="size-4 text-emerald-400" />,
      badge: "ACTIVE",
      badgeVariant: "live",
    },
    {
      title: "iOS & iPadOS App",
      url: "#ios",
      icon: <Smartphone className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Android Client",
      url: "#android",
      icon: <Smartphone className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Desktop App (macOS/Win)",
      url: "#desktop",
      icon: <Monitor className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Multi-Room Cast",
      url: "#cast",
      icon: <Tv className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
  ],
  creatorItems: [
    {
      title: "AI Stem Splitter",
      url: "#stems",
      icon: <Sliders className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Spatial 3D Engine",
      url: "#spatial",
      icon: <Headphones className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Live Streamer Stage",
      url: "#streamer",
      icon: <Mic className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
    {
      title: "Royalty Ledger",
      url: "#royalty",
      icon: <Wallet className="size-4" />,
      badge: "TBD",
      badgeVariant: "tbd",
    },
  ],
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  return (
    <Sidebar
      className="top-(--header-height) h-[calc(100svh-var(--header-height))]! border-r border-border/40 bg-sidebar"
      {...props}
    >
      <SidebarHeader className="border-b border-border/30 pb-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/" />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-md shadow-primary/25">
                <Music2 className="size-4.5" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-bold tracking-tight text-foreground">Avren</span>
                  <Badge variant="platform" className="text-[9px] px-1 py-0 font-mono">
                    PRO
                  </Badge>
                </div>
                <span className="truncate text-[11px] text-muted-foreground">
                  Music & Social Studio
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="space-y-1">
        <NavMain items={musicNavData.listenItems} label="Listen & Discover" />
        <SidebarSeparator className="mx-2 opacity-50" />
        <NavMain items={musicNavData.socialItems} label="Social & Community" />
        <SidebarSeparator className="mx-2 opacity-50" />
        <NavMain items={musicNavData.platformItems} label="Multi-Platform (TBD)" />
        <SidebarSeparator className="mx-2 opacity-50" />
        <NavMain items={musicNavData.creatorItems} label="Creator Labs (TBD)" />
      </SidebarContent>

      <SidebarFooter className="border-t border-border/30 pt-2">
        <NavUser user={musicNavData.user} />
      </SidebarFooter>
    </Sidebar>
  )
}
export default AppSidebar
