import { useEffect } from "react";
import { automatic } from "@/lib/audio-cache";
import { isLocal } from "@/lib/local-audio";
import { upcomingTracks } from "@/lib/playback";
import { useStudio } from "@/lib/studio";

export function BackgroundLookups() {
  const { music, owner, user, incognito, recent, preloads } = useStudio();
  const { state, remote, sound } = music;
  const { track, playing, buffering } = state;
  const enabled = !!user && !incognito && sound.preload && !remote &&
    sound.quality !== "saver" && !buffering && !isLocal(track);

  useEffect(() => {
    if (!enabled || !navigator.onLine || automatic() !== "auto") return;
    const timers: number[] = [];
    if (track.id && playing) {
      const { next } = upcomingTracks(state);
      const warm = (song: typeof track, delay: number) => {
        timers.push(window.setTimeout(() => {
          if (!localStorage.getItem("lyrics-" + owner + "-" + song.id))
            void preloads.sheet(song, owner).catch(() => {});
        }, delay));
      };
      warm(track, 2200);
      if (next) warm(next, 5500);
    }
    return () => timers.forEach(clearTimeout);
  }, [enabled, track, playing, owner, preloads, state]);

  useEffect(() => {
    if (!enabled || !recent.length || !navigator.onLine || automatic() !== "auto") return;
    const timers = recent.slice(0, 2).map((term, i) => window.setTimeout(() => {
      void preloads.search(term, "song").catch(() => {});
    }, (playing ? 3800 : 1500) + i * 900));
    return () => timers.forEach(clearTimeout);
  }, [enabled, playing, preloads, recent]);
  return null;
}
