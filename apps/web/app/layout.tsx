import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Avren",
  description: "Discover music, collect songs and share them with friends.",
  manifest: "/app.webmanifest",
  icons: { icon: "/avren.svg" },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#101012",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://is1-ssl.mzstatic.com" />
        <link rel="preconnect" href="https://c.saavncdn.com" />
        <link rel="preconnect" href="https://cdn-images.dzcdn.net" />
        <link rel="preconnect" href="https://i.ytimg.com" />
        <link rel="preconnect" href="https://lh3.googleusercontent.com" />
      </head>
      <body>{children}</body>
    </html>
  );
}
