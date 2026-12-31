import type { Playback } from "./use-player";
import type { AudioEngine } from "./local-audio";
import { trackCoverUrl } from "./cover";

let revision = 0;
export function nativeSession() {
  return navigator.userAgent.includes("AvrenPlayback/");
}

export function setBarIcons(lightBackground: boolean) {
  void fetch("/__avren/bars?light=" + Number(lightBackground), { cache: "no-store" }).catch(() => {});
}

// Intercepted in the APK before network dispatch. No native JavaScript object
// is exposed to the page, and track metadata stays out of URLs and server logs.
export function publishSession(state: Playback | null, commandId = 0, sample?: AudioEngine["playbackSample"]) {
  if (!nativeSession()) return;
  const coverUrl = state?.track.id ? trackCoverUrl(state.track, 512) : "";
  const advancing = !!state?.playing && !state.buffering && sample?.advancing;
  const info = {
    revision: ++revision,
    commandId,
    progress: sample?.progress ?? 0,
    id: state?.track.id ?? "",
    title: state?.track.title.slice(0, 180),
    artist: state?.track.artist.slice(0, 180),
    album: state?.track.album?.slice(0, 120) ?? "",
    coverUrl: coverUrl.startsWith("https://") ? coverUrl.slice(0, 512) : "",
    duration: state?.track.duration,
    position: advancing ? sample.position : state?.position,
    speed: state?.speed,
    playing: state?.playing,
    buffering: !!state?.playing && !advancing,
  };
  void fetch("/__avren/session", {
    cache: "no-store",
    keepalive: true,
    headers: { "X-Avren-Session": encodeURIComponent(JSON.stringify(info)) },
  }).catch(() => {});
}
