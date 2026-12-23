import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { HttpError } from "./db";

type Job = {
  finish: (raw: string) => void;
  fail: (reason: Error) => void;
  timer: NodeJS.Timeout;
};
function startWorker() {
  const process = spawn(
    resolve(__dirname, "../.venv/bin/python"),
    ["-u", resolve(__dirname, "../audio-worker.py")],
    {
      stdio: ["pipe", "pipe", "ignore"],
      env: { PATH: "/usr/local/bin:/usr/bin:/bin" },
    },
  );
  const jobs = new Map<number, Job>();
  let next = 0;
  const stop = () => {
    if (worker === run) worker = undefined;
    for (const job of jobs.values()) {
      clearTimeout(job.timer);
      job.fail(
        new HttpError(503, "The audio server is restarting. Try again."),
      );
    }
    jobs.clear();
    process.kill("SIGKILL");
  };
  process.once("error", stop);
  process.once("exit", stop);
  process.stdin.once("error", stop);
  createInterface({ input: process.stdout }).on("line", (line) => {
    try {
      const result = JSON.parse(line);
      if (result.ready) return;
      const job = jobs.get(result.id);
      if (!job) return;
      jobs.delete(result.id);
      clearTimeout(job.timer);
      if (!result.formats?.length) {
        console.warn("No audio", result.error || "no formats", result.ms, "ms");
        job.fail(new HttpError(424, "Audio unavailable from this provider."));
      } else job.finish(JSON.stringify(result.formats));
    } catch {
      stop();
    }
  });
  function run(video: string) {
    return new Promise<string>((finish, fail) => {
      if (jobs.size >= 2)
        return fail(new HttpError(503, "Audio is busy. Try again."));
      const id = ++next;
      const timer = setTimeout(() => {
        console.warn("Audio resolver timed out");
        stop();
      }, 14000);
      jobs.set(id, { finish, fail, timer });
      process.stdin.write(JSON.stringify({ id, video }) + "\n");
    });
  }
  return run;
}

let worker: ReturnType<typeof startWorker> | undefined;
export function hostedAudio(video: string) {
  worker ??= startWorker();
  return worker(video);
}
