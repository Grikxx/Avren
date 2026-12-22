import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

const dev = process.env.NODE_ENV === "development";
const config: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: Object.values(networkInterfaces()).flatMap(
    (entries) =>
      entries
        ?.filter((ip) => ip.family === "IPv4" && !ip.internal)
        .map((ip) => ip.address) ?? [],
  ),
  ...(dev
    ? {
        // Reading long public playlists can outlast the default rewrite timeout.
        experimental: { proxyTimeout: 150_000 },
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination:
                "http://127.0.0.1:" +
                (process.env.AVREN_API_PORT || "5002") +
                "/api/:path*",
            },
          ];
        },
      }
    : { output: "export", trailingSlash: true }),
};
export default config;
