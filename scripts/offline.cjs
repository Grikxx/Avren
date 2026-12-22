// Cache only the exported shell and bundled artwork. Do not cache authenticated
// API responses, the event stream or any content returned by YouTube.
const { readdirSync, writeFileSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createHash } = require("node:crypto");
const dir = resolve(__dirname, "../apps/web/out");
const files = ["/", "/chat/", "/avren.svg", "/app.webmanifest", "/icon.png"];
for (const name of readdirSync(dir, { recursive: true })) {
  const path = name.replaceAll("\\", "/");
  if (/^(_next\/static\/|art\/).*\.(js|css|woff2|jpg)$/.test(path))
    files.push("/" + path);
}
const digest = createHash("sha256");
for (const file of files)
  digest.update(
    readFileSync(dir + file + (file.endsWith("/") ? "index.html" : "")),
  );
const key = "avren-shell-" + digest.digest("hex").slice(0, 16);
writeFileSync(
  dir + "/sw.js",
  `
const key=${JSON.stringify(key)}
const files=${JSON.stringify(files)}
self.addEventListener("install",event=>event.waitUntil(caches.open(key).then(cache=>cache.addAll(files))))
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("avren-shell-")&&k!==key).map(k=>caches.delete(k)))).then(()=>clients.claim())))
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url)
  if(event.request.method!=="GET" || url.origin!==location.origin || !files.includes(url.pathname))return
  event.respondWith(caches.open(key).then(c=>c.match(url.pathname)).then(hit=>hit||fetch(event.request)))
})
`,
);
