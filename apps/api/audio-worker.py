"""Keep the public audio resolver loaded on small servers. One request per line."""
import contextlib
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Lock, local

import yt_dlp

workers = local()
out = sys.stdout
write_lock = Lock()


def send(data):
    with write_lock:
        print(json.dumps(data, separators=(",", ":")), file=out, flush=True)


def resolve(job):
    start = time.monotonic()
    response = {"id": job["id"]}
    try:
        if not hasattr(workers, "ydl"):
            workers.ydl = yt_dlp.YoutubeDL({
                "quiet": True, "no_warnings": True, "cachedir": False,
                "format": "bestaudio", "noplaylist": True, "skip_download": True,
                "socket_timeout": 5, "extractor_retries": 0, "retries": 0,
                "js_runtimes": {}, "remote_components": [], "noprogress": True,
            })
        video = job["video"]
        if not re.fullmatch(r"[\w-]{11}", video, re.ASCII):
            raise ValueError()
        data = workers.ydl.extract_info("https://www.youtube.com/watch?v=" + video, download=False)
        response["formats"] = [
            {k: item.get(k) for k in ("vcodec", "acodec", "protocol", "ext", "abr", "tbr", "url")}
            for item in data.get("formats", [])
            if item.get("vcodec") == "none" and item.get("protocol") == "https" and item.get("url")
        ]
    except Exception as error:
        # Never log provider URLs, cookies, track identifiers or response bodies.
        reason = str(error).lower()
        response["error"] = next((key for key in (
            "sign in", "bot", "unavailable", "timed out", "429", "403",
            "no video formats", "requested format", "certificate", "network",
        ) if key in reason), type(error).__name__)
    response["ms"] = int((time.monotonic() - start) * 1000)
    send(response)


with open("/dev/null", "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
    with ThreadPoolExecutor(max_workers=2) as pool:
        send({"ready": True})
        for line in sys.stdin:
            pool.submit(resolve, json.loads(line))
