package app.avren.music;

import static app.avren.music.PlaybackMonitor.State.*;

/** Deterministic service-clock tests without a WebView or Android framework. */
public final class CheckPlaybackMonitor {
  private static void check(boolean value, String message) {
    if (!value) throw new AssertionError(message);
  }

  public static void main(String[] args) {
    PlaybackMonitor m = new PlaybackMonitor();
    m.observe("a", 0, true, true, 0, 0);
    check(m.state == BUFFERING, "Intent is not playback");
    m.observe("a", 0, true, false, 0, 60);
    check(m.state == BUFFERING, "No proof from playing flag alone");
    m.observe("a", 0, true, false, 1, 100);
    check(m.state == PLAYING, "First advancement");
    m.observe("a", 0, true, false, 2, 1500);
    m.observe("a", 0, true, false, 2, 6000);
    check(!m.expire(6499) && m.expire(6500) && !m.active(), "Frozen heartbeats cannot renew playback");
    check(m.state == ERROR && !m.expire(7000), "One timeout");

    m.issue(1, "play", 8000);
    check(m.retry(1) && !m.retry(1), "Retry once even if the callback was lost");
    m.acknowledge(1);
    check(m.state == BUFFERING, "Receipt is not advancement");
    m.observe("a", 1, true, true, 2, 8500);
    m.observe("a", 1, true, false, 2, 13000);
    check(m.state == BUFFERING && m.expire(14000), "Silent resume has one deadline");
    m.issue(2, "play", 15000);
    m.acknowledge(2);
    check(!m.retry(2), "Do not repeat a received Play");
    m.observe("a", 2, true, false, 3, 15100);
    check(m.state == PLAYING, "Recovered play");
    m.issue(3, "pause", 16000);
    check(!m.observe("a", 2, true, false, 4, 16010) && m.state == PAUSED, "Old progress after Pause");
    m.observe("a", 3, false, false, 4, 16020);
    check(!m.retry(3) && !m.expire(90000) && !m.active(), "Paused session is idle");
    m.issue(4, "play", 91000);
    m.issue(5, "pause", 91100);
    m.acknowledge(4);
    check(!m.retry(4) && m.retry(5), "Only latest command can retry");
    m.observe("a", 5, false, false, 4, 91500);
    m.issue(6, "play", 92000);
    m.observe("b", 5, true, true, 4, 92050);
    check(!m.retry(6) && !m.expire(98000), "Track change cancels a pending resume");
    m.issue(7, "next", 99000);
    check(!m.retry(7), "Never repeat a skip");
    System.out.println("Android notification receipts, stale commands and playback timeouts passed.");
  }
}
