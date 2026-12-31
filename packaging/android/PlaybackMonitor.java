package app.avren.music;

/** Main-thread transport state. A command receipt says nothing about the decoder.
 * Only a new progress counter from the active renderer renews the playing clock. */
final class PlaybackMonitor {
  static final long RETRY_MS = 250;
  static final long RESUME_MS = 6000;
  static final long STALL_MS = 5000;
  // Leave the existing cold resolver and offline reconnect window intact.
  static final long LOAD_MS = 55000;

  enum State { PAUSED, BUFFERING, PLAYING, ERROR }
  State state = State.PAUSED;
  long deadline;
  long progress;
  private String track = "";
  private long command;
  private boolean received;
  private boolean retryable;

  boolean active() { return state == State.PLAYING || state == State.BUFFERING; }

  void issue(long id, String action, long now) {
    received = false;
    retryable = "play".equals(action) || "pause".equals(action);
    command = retryable ? id : 0;
    if (retryable) {
      state = "play".equals(action) ? State.BUFFERING : State.PAUSED;
      deadline = now + RESUME_MS;
    }
  }

  void acknowledge(long id) {
    if (id == command) received = true;
  }

  boolean retry(long id) {
    if (id != command || received || !retryable) return false;
    retryable = false;
    return true;
  }

  boolean observe(String trackId, long id, boolean playing, boolean buffering, long tick, long now) {
    if (!track.equals(trackId)) {
      track = trackId;
      command = 0;
      retryable = false;
      state = State.PAUSED;
      deadline = 0;
    }
    // A snapshot already in flight before a notification Pause or Play
    // cannot reverse it or count as confirmation of the new command.
    if (id < command) return false;
    acknowledge(id);
    boolean advanced = tick > progress;
    progress = Math.max(progress, tick);
    if (!playing) {
      if (state != State.ERROR) state = State.PAUSED;
      deadline = 0;
    } else if (!buffering && advanced) {
      state = State.PLAYING;
      deadline = now + STALL_MS;
    } else if (buffering || state != State.PLAYING) {
      if (state != State.BUFFERING) deadline = now + LOAD_MS;
      state = State.BUFFERING;
    }
    return true;
  }

  boolean expire(long now) {
    if (deadline == 0 || now < deadline) return false;
    state = State.ERROR;
    command = 0;
    retryable = false;
    deadline = 0;
    return true;
  }
}
