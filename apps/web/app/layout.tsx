import type { Metadata } from "next";
import "./globals.css";

import BottomNav from "./components/layout/bottomnav";
import { AppSidebar } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
export const iframeHeight = "800px"

export const description = "A sidebar with a header and a search form."
export const metadata: Metadata = {
  title: "Avren",
  description: "a music social media webapp",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <div className="[--header-height:calc(--spacing(14))]">
          <SidebarProvider className="flex flex-col">
            <SiteHeader />
            <div className="flex flex-1 overflow-hidden"> 
              <AppSidebar />
              <SidebarInset className="min-w-0"> 
                  <div className="min-w-0 flex-1">{children}</div>
              </SidebarInset>
            </div>
          </SidebarProvider>
        </div>
        <BottomNav />
      </body>
    </html>
  );
}
