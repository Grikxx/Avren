"use client"

import * as React from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar"
import { Badge, type BadgeProps } from "@/components/ui/badge"
import { ChevronRightIcon } from "lucide-react"

export interface NavMainItem {
  title: string
  url: string
  icon: React.ReactNode
  isActive?: boolean
  badge?: string
  badgeVariant?: BadgeProps["variant"]
  items?: {
    title: string
    url: string
    badge?: string
    badgeVariant?: BadgeProps["variant"]
  }[]
}

export function NavMain({
  items,
  label = "Platform",
}: {
  items: NavMainItem[]
  label?: string
}) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => (
          <Collapsible
            key={item.title}
            defaultOpen={item.isActive}
            render={<SidebarMenuItem />}
          >
            <SidebarMenuButton
              tooltip={item.title}
              render={<a href={item.url} />}
            >
              {item.icon}
              <span className="truncate">{item.title}</span>
              {item.badge && (
                <Badge
                  variant={item.badgeVariant || "default"}
                  className="ml-auto shrink-0 text-[9px] px-1.5 py-0"
                >
                  {item.badge}
                </Badge>
              )}
            </SidebarMenuButton>
            {item.items?.length ? (
              <>
                <SidebarMenuAction
                  render={<CollapsibleTrigger />}
                  className="aria-expanded:rotate-90"
                >
                  <ChevronRightIcon />
                  <span className="sr-only">Toggle</span>
                </SidebarMenuAction>
                <CollapsibleContent>
                  <SidebarMenuSub>
                    {item.items?.map((subItem) => (
                      <SidebarMenuSubItem key={subItem.title}>
                        <SidebarMenuSubButton render={<a href={subItem.url} />}>
                          <span className="truncate">{subItem.title}</span>
                          {subItem.badge && (
                            <Badge
                              variant={subItem.badgeVariant || "default"}
                              className="ml-auto shrink-0 text-[9px] px-1.5 py-0"
                            >
                              {subItem.badge}
                            </Badge>
                          )}
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    ))}
                  </SidebarMenuSub>
                </CollapsibleContent>
              </>
            ) : null}
          </Collapsible>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
