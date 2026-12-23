package app.avren.music;

import android.app.*;
import android.content.*;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import android.util.Log;
import org.json.JSONObject;

/** Owns the local player while music is running, even with no Activity attached.
 * All entry points (including PlayerHost updates) run on the main looper. */
public final class PlaybackService extends Service {
  private static final String CHANNEL = "playback";
  private static final int ID = 100;
  private static PlayerHost host;
  private static PlaybackService running;
  private static JSONObject latest;
  private final Handler main = new Handler(Looper.getMainLooper());
  private MediaSession session;
  private PowerManager.WakeLock wake;
  private String displayed = "";
  private final Runnable expire = () -> release(host);

  static PlayerHost retained() { return host; }

  static void update(Context context, PlayerHost source, JSONObject state) {
    if (state.optString("id").isEmpty()) {
      release(source);
      return;
    }
    if (host == source) {
      latest = state;
      if (running != null) running.refresh();
      return;
    }
    // Never start a service for a restored paused queue or a remote player.
    if (!state.optBoolean("playing")) return;
    if (host != null) release(host);
    try {
      context.startForegroundService(new Intent(context, PlaybackService.class));
      host = source;
      latest = state;
    } catch (IllegalStateException | SecurityException denied) {
      Log.w("Avren", "Cannot start background playback right now", denied);
    }
  }

  static void release(PlayerHost source) {
    if (host == null || host != source) return;
    host = null;
    latest = null;
    if (running != null) {
      running.main.removeCallbacks(running.expire);
      running.stopForeground(STOP_FOREGROUND_REMOVE);
      running.stopSelf();
    }
    source.closeIfUnused();
  }

  private void control(String action, long positionMs) {
    if (host == null) return;
    host.player.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('avren-transport',{detail:{action:" +
        JSONObject.quote(action) + ",position:" + Math.max(0, positionMs) / 1000.0 + "}}))", null);
  }
  private final BroadcastReceiver noisy = new BroadcastReceiver() {
    @Override public void onReceive(Context c, Intent intent) {
      if (latest != null && latest.optBoolean("playing")) control("pause", 0);
    }
  };
  @Override public void onCreate() {
    super.onCreate();
    running = this;
    getSystemService(NotificationManager.class).createNotificationChannel(
        new NotificationChannel(CHANNEL, "Music playback", NotificationManager.IMPORTANCE_LOW));
    wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Avren:Playback");
    wake.setReferenceCounted(false);
    session = new MediaSession(this, "Avren");
    session.setCallback(new MediaSession.Callback() {
      @Override public void onPlay() { control("play", 0); }
      @Override public void onPause() { control("pause", 0); }
      @Override public void onSkipToNext() { control("next", 0); }
      @Override public void onSkipToPrevious() { control("previous", 0); }
      @Override public void onSeekTo(long pos) { control("seek", pos); }
      @Override public void onStop() { control("pause", 0); release(host); }
    });
    session.setSessionActivity(open());
    IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, RECEIVER_NOT_EXPORTED);
    else registerReceiver(noisy, filter);
  }
  private PendingIntent open() {
    return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
  private Notification.Action action(int icon, String label, String command) {
    Intent intent = new Intent(this, PlaybackService.class).setAction(command);
    return new Notification.Action.Builder(icon, label,
        PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)).build();
  }
  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    if (latest == null || host == null) {
      stopSelf(startId);
      return START_NOT_STICKY;
    }
    String action = intent == null ? null : intent.getAction();
    if (action == null) refresh();
    else control(action, 0);
    return START_NOT_STICKY;
  }

  private void refresh() {
    boolean playing = latest.optBoolean("playing");
    boolean waiting = playing && latest.optBoolean("buffering");
    String title = latest.optString("title");
    String artist = latest.optString("artist");
    long duration = (long)(latest.optDouble("duration", 0) * 1000);
    int status = !playing ? PlaybackState.STATE_PAUSED :
        waiting ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PLAYING;
    long actions = PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY |
        PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SEEK_TO |
        PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SKIP_TO_NEXT;
    session.setPlaybackState(new PlaybackState.Builder().setActions(actions)
        .setState(status, (long)(latest.optDouble("position", 0) * 1000),
          playing && !waiting ? (float)latest.optDouble("speed", 1) : 0).build());
    // The playback clock renews this lease. A stalled renderer cannot leave
    // the CPU awake forever, and paused controls get a short resume window.
    main.removeCallbacks(expire);
    if (playing) wake.acquire(120000);
    else if (wake.isHeld()) wake.release();
    main.postDelayed(expire, playing ? 120000 : 300000);
    String display = title + "\n" + artist + "\n" + duration + "/" + playing;
    if (display.equals(displayed)) return;
    displayed = display;
    session.setMetadata(new MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, title)
        .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
        .putLong(MediaMetadata.METADATA_KEY_DURATION, duration).build());
    session.setActive(true);
    Notification.Builder note = new Notification.Builder(this, CHANNEL)
        .setSmallIcon(getResources().getIdentifier("mark", "drawable", getPackageName()))
        .setContentTitle(title).setContentText(artist).setContentIntent(open())
        .setCategory(Notification.CATEGORY_TRANSPORT).setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true).setShowWhen(false).setOngoing(playing)
        .addAction(action(android.R.drawable.ic_media_previous, "Previous", "previous"))
        .addAction(playing ? action(android.R.drawable.ic_media_pause, "Pause", "pause") :
            action(android.R.drawable.ic_media_play, "Play", "play"))
        .addAction(action(android.R.drawable.ic_media_next, "Next", "next"))
        .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken())
            .setShowActionsInCompactView(0, 1, 2));
    if (Build.VERSION.SDK_INT >= 31)
      note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    startForeground(ID, note.build());
  }
  @Override public void onDestroy() {
    running = null;
    main.removeCallbacks(expire);
    unregisterReceiver(noisy);
    if (wake.isHeld()) wake.release();
    session.release();
    PlayerHost previous = host;
    host = null;
    latest = null;
    if (previous != null) previous.closeIfUnused();
    super.onDestroy();
  }
  @Override public IBinder onBind(Intent intent) { return null; }
}
