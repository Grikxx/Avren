import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { existsSync } from "node:fs";

const windows = process.platform === "win32";
const env = fileURLToPath(new URL("../apps/api/.venv/", import.meta.url));
const bin = join(env, windows ? "Scripts" : "bin");
const local = join(bin, windows ? "yt-dlp.exe" : "yt-dlp");
const configured = process.env.AVREN_AUDIO_BIN;
const binary = configured || (existsSync(local) ? local : "yt-dlp");
const version = "2026.12.12";
const check = spawnSync(binary, ["--ignore-config", "--version"], {
  encoding: "utf8",
  timeout: 10000,
});
if (check.status === 0 && (configured || check.stdout.trim() >= version)) {
  console.log("Audio resolver ready", check.stdout.trim());
  process.exit(0);
}
if (configured) {
  console.error(
    "AVREN_AUDIO_BIN does not point to a working yt-dlp executable.",
  );
  process.exit(1);
}
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(
      "Install yt-dlp on PATH or install Python 3 with venv and re-run npm run setup.",
    );
    process.exit(1);
  }
}
run(windows ? "python" : "python3", ["-m", "venv", env]);
run(join(bin, windows ? "python.exe" : "python"), [
  "-m",
  "pip",
  "install",
  "yt-dlp==" + version,
]);
