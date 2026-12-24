// Release dependencies stay outside Git. Verify downloaded and cached copies.
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../release/tools/", import.meta.url));
mkdirSync(root, { recursive: true });
const yt = "https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/";
const python =
  "https://repo.maven.apache.org/maven2/io/github/junkfood02/youtubedl-android/library/0.18.1/library-0.18.1.aar";
const notices = {
  "yt-dlp-licenses": "yt-dlp/yt-dlp/2026.12.12/THIRD_PARTY_LICENSES.txt",
  "yt-dlp-license": "yt-dlp/yt-dlp/2026.12.12/LICENSE",
  "Android-library-license": "yausername/youtubedl-android/0.18.1/LICENSE",
  "Python-3.12.11-license": "python/cpython/v3.12.11/LICENSE",
  "Next-license": "vercel/next.js/v16.5.3/license.md",
};
const artifacts = {
  "yt-dlp-licenses":
    "510233b06ab5222b087d3384ac82ee3f369fde9991fb71e08175d88b72383584",
  "yt-dlp-license":
    "7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c",
  "Android-library-license":
    "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986",
  "Python-3.12.11-license":
    "3b2f81fe21d181c499c59a256c8e1968455d6689d269aa85373bfb6af41da3bf",
  "Next-license":
    "ee765244e2d59f5234d474f62e0766fa0c8b99af967fdd4c0cb8dcb0c76ea224",
  "yt-dlp_linux":
    "57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a",
  "yt-dlp.exe":
    "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6",
  "yt-dlp": "64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf",
  "python.aar":
    "579b5fb480892b1abc2b218c2089699d52759cc8d7ba256bf876453f0365faef",
};
const files =
  process.argv[2] === "android"
    ? ["python.aar", "yt-dlp"]
    : ["yt-dlp_linux", "yt-dlp.exe"];
for (const name of [...files, ...Object.keys(notices)]) {
  const path = join(root, name);
  let bytes;
  if (existsSync(path)) bytes = readFileSync(path);
  else {
    const url = notices[name]
      ? "https://raw.githubusercontent.com/" + notices[name]
      : name === "python.aar"
        ? python
        : yt + name;
    const r = await fetch(url, {
      signal: AbortSignal.timeout(180000),
    });
    if (!r.ok)
      throw Error("Could not download " + name + " (" + r.status + ")");
    bytes = Buffer.from(await r.arrayBuffer());
  }
  if (createHash("sha256").update(bytes).digest("hex") !== artifacts[name])
    throw Error("Invalid release file: " + name);
  if (!existsSync(path)) writeFileSync(path, bytes);
  if (name.endsWith("_linux")) chmodSync(path, 0o755);
}

const texts = [
  readFileSync(new URL("../packaging/THIRD_PARTY.md", import.meta.url), "utf8"),
];
for (const name of Object.keys(notices))
  texts.push(name, readFileSync(join(root, name), "utf8"));
for (const license of [
  "react/LICENSE",
  "react-dom/LICENSE",
  "@fontsource-variable/inter/LICENSE",
  "lucide-react/LICENSE",
  "csv-parse/LICENSE",
  "music-metadata/LICENSE.txt",
  "youtubei.js/LICENSE",
])
  texts.push(
    license,
    readFileSync(
      new URL("../apps/web/node_modules/" + license, import.meta.url),
      "utf8",
    ),
  );
writeFileSync(join(root, "THIRD_PARTY.txt"), texts.join("\n\n"));
