// Reuse the device ID when resuming. The API replaces the old stream in its
// existing slot, so an active player can reconnect without giving up its queue.
export function liveEvents(
  url: string,
  listen: (source: EventSource) => void,
  connected: (reconnected: boolean) => void,
  disconnected: (closed: boolean) => void,
  resume: () => void,
) {
  let current: EventSource | undefined;
  let replacement: EventSource | undefined;
  let retry: number | undefined;
  let lastAttempt = 0;
  let attempts = 0;
  let away = 0;
  let opened = false;
  let stopped = false;

  function connect() {
    if (stopped || replacement) return;
    clearTimeout(retry);
    lastAttempt = Date.now();
    const source = new EventSource(url);
    replacement = source;
    listen(source);
    source.onopen = () => {
      if (source !== replacement) return;
      current?.close();
      current = source;
      replacement = undefined;
      attempts = 0;
      connected(opened);
      opened = true;
    };
    source.onerror = () => {
      const closed = source.readyState === EventSource.CLOSED;
      source.close();
      if (stopped) return;
      if (source === current) current = undefined;
      if (source === replacement) replacement = undefined;
      // A superseded stream can close just before its replacement opens.
      if (current || replacement) return;
      disconnected(closed);
      if (navigator.onLine)
        retry = window.setTimeout(connect, Math.min(15000, 500 * 2 ** attempts++));
    };
  }
  function leave() {
    if (!away) away = Date.now();
  }
  function returnToPlayer(event: Event) {
    const elapsed = away ? Date.now() - away : 0;
    away = 0;
    resume();
    const forced = event.type === "online" || event.type === "avren-sync" || event.type === "avren-resume";
    if (!navigator.onLine || (!forced && elapsed < 45000 && current)) return;
    const sinceAttempt = Date.now() - lastAttempt;
    if (event.type !== "online" && sinceAttempt < 1000) return;
    if (replacement && (event.type === "online" || sinceAttempt > 10000)) {
      replacement.close();
      replacement = undefined;
    }
    connect();
  }
  function visibility(event: Event) {
    if (document.hidden) leave();
    else returnToPlayer(event);
  }
  function stop() {
    stopped = true;
    clearTimeout(retry);
    current?.close();
    replacement?.close();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("blur", leave);
    for (const event of restoreEvents)
      window.removeEventListener(event, returnToPlayer);
  }
  const restoreEvents = ["online", "focus", "pageshow", "avren-resume", "avren-sync"];
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("blur", leave);
  for (const event of restoreEvents)
    window.addEventListener(event, returnToPlayer);
  connect();
  return stop;
}
