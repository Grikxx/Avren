import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Run the workspace binaries directly. The system pnpm may require a newer
// Node runtime than the project, even with the correct dependencies installed.
const services = [
  ["api", "tsx/cli", "watch", "src/index.ts"],
  [
    "web",
    "next/dist/bin/next",
    "dev",
    "--port",
    process.env.WEB_PORT || "3000",
  ],
];
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
}

for (const [name, bin, ...args] of services) {
  const dir = new URL(`../apps/${name}/`, import.meta.url);
  const resolve = createRequire(new URL("package.json", dir)).resolve;
  try {
    const child = spawn(process.execPath, [resolve(bin), ...args], {
      cwd: fileURLToPath(dir),
      env: {
        ...process.env,
        AVREN_API_PORT: process.env.AVREN_API_PORT || "5002",
      },
      stdio: "inherit",
    });
    children.push(child);
    child.on("exit", (code) => stop(code ?? 1));
    child.on("error", () => stop(1));
  } catch (error) {
    console.error(
      error.message,
      "\nInstall dependencies with npx pnpm@9.0.0 install",
    );
    stop(1);
    break;
  }
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
