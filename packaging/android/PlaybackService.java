package app.avren.music;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.media.AudioAttributes;
import android.view.KeyEvent;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import android.util.Log;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/** Owns the local player while music is running, even with no Activity attached.
 * Renders a vibrant album-tinted media notification with crisp custom transport icons. */
public final class PlaybackService extends Service {
  private static final String CHANNEL = "playback";
  private static final int ID = 100;
  private static final long PAUSED_TIMEOUT_MS = 60 * 60 * 1000L;
  private static final Set<String> ART_HOSTS = new HashSet<>(Arrays.asList(
      "i.ytimg.com",
      "lh3.googleusercontent.com",
      "yt3.googleusercontent.com",
      "yt3.ggpht.com",
      "c.saavncdn.com",
      "c.sop.saavncdn.com",
      "cdn-images.dzcdn.net",
      "e-cdns-images.dzcdn.net",
      "is1-ssl.mzstatic.com"));
  private static PlayerHost host;
  private static PlaybackService running;
  private static JSONObject latest;
  private static PlaybackMonitor monitor;
  private static long commandRevision;
  private static long sampledAt;
  private final Handler main = new Handler(Looper.getMainLooper());
  private MediaSession session;
  private PowerManager.WakeLock wake;
  private String displayed = "";
  private String artUrl = "";
  private String loadingArtUrl = "";
  private Bitmap artBitmap;
  private Bitmap roundedArt;
  private int artColor = 0xFF1D1528;
  private Icon iconPrev, iconNext, iconPlay, iconPause, iconRew, iconFwd;
  private final Runnable expire = () -> release(host);
  private final Runnable checkProgress = () -> {
    if (running != this || host == null) return;
    if (monitor.expire(SystemClock.elapsedRealtime())) {
      control("timeout", 0);
      refresh();
    } else scheduleCheck();
  };

  private void scheduleCheck() {
    main.removeCallbacks(checkProgress);
    if (monitor.deadline > 0)
      main.postDelayed(checkProgress, Math.max(0, monitor.deadline - SystemClock.elapsedRealtime()));
  }

  static PlayerHost retained() { return host; }

  static void update(Context context, PlayerHost source, JSONObject state) {
    if (state.optString("id").isEmpty()) {
      release(source);
      return;
    }
    if (host == source) {
      if (!observe(state)) return;
      if (running != null) running.refresh();
      return;
    }
    // Never start a service for a restored paused queue or a remote player.
    if (!state.optBoolean("playing")) return;
    if (host != null) release(host);
    try {
      context.startForegroundService(new Intent(context, PlaybackService.class));
      host = source;
      monitor = new PlaybackMonitor();
      observe(state);
    } catch (IllegalStateException | SecurityException denied) {
      Log.w("Avren", "Cannot start background playback right now", denied);
    }
  }

  private static boolean observe(JSONObject state) {
    long now = SystemClock.elapsedRealtime();
    if (!monitor.observe(state.optString("id"), state.optLong("commandId"),
        state.optBoolean("playing"), state.optBoolean("buffering"), state.optLong("progress"), now))
      return false;
    latest = state;
    sampledAt = now;
    return true;
  }

  static void release(PlayerHost source) {
    if (host == null || host != source) return;
    host = null;
    latest = null;
    if (running != null) {
      running.main.removeCallbacks(running.expire);
      running.main.removeCallbacks(running.checkProgress);
      running.stopForeground(STOP_FOREGROUND_REMOVE);
      running.stopSelf();
    }
    source.closeIfUnused();
  }

  private void control(String action, long positionMs) {
    if (host == null || latest == null) return;
    if (!monitor.active() &&
        ("play".equals(action) || "next".equals(action) || "previous".equals(action))) {
      // The screen may have been off for minutes. Cover the gap between
      // the media key and the WebView publishing its first playing state.
      // If the renderer never answers, the CPU lease expires on its own.
      wake.acquire(25000);
      main.removeCallbacks(expire);
      main.postDelayed(expire, PAUSED_TIMEOUT_MS);
      host.player.onResume();
    }
    final long revision = ++commandRevision;
    final PlayerHost target = host;
    final PlaybackMonitor pending = monitor;
    pending.issue(revision, action, SystemClock.elapsedRealtime());
    // A handled cancelable event returns false. Arm the retry before the
    // renderer replies, since even the evaluateJavascript callback can be lost.
    final String script =
        "window.dispatchEvent(new CustomEvent('avren-transport',{cancelable:true,detail:{action:" +
        JSONObject.quote(action) + ",commandId:" + revision +
        ",trackId:" + JSONObject.quote(latest.optString("id")) + ",progress:" + pending.progress +
        ",position:" + Math.max(0, positionMs) / 1000.0 + "}}))";
    if ("play".equals(action) || "pause".equals(action)) {
      refresh();
      main.postDelayed(() -> {
        if (running == this && target == host && pending == monitor && pending.retry(revision))
          target.player.evaluateJavascript(script, null);
      }, PlaybackMonitor.RETRY_MS);
    }
    target.player.evaluateJavascript(script, result -> {
      if ("false".equals(result)) pending.acknowledge(revision);
    });
  }

  private void seekBy(long deltaMs) {
    if (latest == null) return;
    long cur = (long)(latest.optDouble("position", 0) * 1000);
    if (monitor.state == PlaybackMonitor.State.PLAYING)
      cur += (long)((SystemClock.elapsedRealtime() - sampledAt) * latest.optDouble("speed", 1));
    long dur = (long)(latest.optDouble("duration", 0) * 1000);
    long target = Math.max(0, dur > 0 ? Math.min(dur, cur + deltaMs) : cur + deltaMs);
    control("seek", target);
  }

  private final BroadcastReceiver noisy = new BroadcastReceiver() {
    @Override public void onReceive(Context c, Intent intent) {
      if (latest != null && monitor.active()) control("pause", 0);
    }
  };

  private static Icon drawIcon(String kind) {
    int size = 96;
    Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
    Canvas c = new Canvas(bmp);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    p.setColor(Color.WHITE);
    p.setStyle(Paint.Style.FILL);
    p.setStrokeCap(Paint.Cap.ROUND);
    p.setStrokeJoin(Paint.Join.ROUND);

    if ("play".equals(kind)) {
      Path tri = new Path();
      tri.moveTo(31, 20);
      tri.lineTo(76, 48);
      tri.lineTo(31, 76);
      tri.close();
      p.setStyle(Paint.Style.FILL_AND_STROKE);
      p.setStrokeWidth(7);
      c.drawPath(tri, p);
    } else if ("pause".equals(kind)) {
      c.drawRoundRect(new RectF(26, 20, 42, 76), 7, 7, p);
      c.drawRoundRect(new RectF(54, 20, 70, 76), 7, 7, p);
    } else if ("prev".equals(kind)) {
      c.drawRoundRect(new RectF(22, 24, 31, 72), 4, 4, p);
      Path tri = new Path();
      tri.moveTo(72, 24);
      tri.lineTo(36, 48);
      tri.lineTo(72, 72);
      tri.close();
      p.setStyle(Paint.Style.FILL_AND_STROKE);
      p.setStrokeWidth(6);
      c.drawPath(tri, p);
    } else if ("next".equals(kind)) {
      c.drawRoundRect(new RectF(65, 24, 74, 72), 4, 4, p);
      Path tri = new Path();
      tri.moveTo(24, 24);
      tri.lineTo(60, 48);
      tri.lineTo(24, 72);
      tri.close();
      p.setStyle(Paint.Style.FILL_AND_STROKE);
      p.setStrokeWidth(6);
      c.drawPath(tri, p);
    } else if ("rew".equals(kind) || "fwd".equals(kind)) {
      boolean fwd = "fwd".equals(kind);
      p.setStyle(Paint.Style.STROKE);
      p.setStrokeWidth(6.5f);
      RectF arc = new RectF(21, 21, 75, 75);
      c.drawArc(arc, fwd ? -60 : 240, fwd ? 290 : -290, false, p);
      Path head = new Path();
      if (fwd) {
        head.moveTo(57, 14);
        head.lineTo(72, 25);
        head.lineTo(57, 34);
      } else {
        head.moveTo(39, 14);
        head.lineTo(24, 25);
        head.lineTo(39, 34);
      }
      c.drawPath(head, p);
      p.setStyle(Paint.Style.FILL);
      p.setTextAlign(Paint.Align.CENTER);
      p.setTextSize(26);
      p.setFakeBoldText(true);
      c.drawText("10", 48, 58, p);
    }
    return Icon.createWithBitmap(bmp);
  }

  private static Bitmap makeRoundedSquare(Bitmap src) {
    int side = Math.min(src.getWidth(), src.getHeight());
    int x = (src.getWidth() - side) / 2;
    int y = (src.getHeight() - side) / 2;
    int target = Math.min(512, side);
    Bitmap out = Bitmap.createBitmap(target, target, Bitmap.Config.ARGB_8888);
    Canvas c = new Canvas(out);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    float r = target * 0.14f;
    c.drawRoundRect(new RectF(0, 0, target, target), r, r, p);
    p.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
    c.drawBitmap(src, new android.graphics.Rect(x, y, x + side, y + side), new RectF(0, 0, target, target), p);
    return out;
  }

  @Override public void onCreate() {
    super.onCreate();
    running = this;
    iconPrev = drawIcon("prev");
    iconNext = drawIcon("next");
    iconPlay = drawIcon("play");
    iconPause = drawIcon("pause");
    iconRew = drawIcon("rew");
    iconFwd = drawIcon("fwd");
    getSystemService(NotificationManager.class).createNotificationChannel(
        new NotificationChannel(CHANNEL, "Music playback", NotificationManager.IMPORTANCE_LOW));
    wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Avren:Playback");
    wake.setReferenceCounted(false);
    session = new MediaSession(this, "Avren");
    // WebView owns audio focus for its media renderer. Requesting another
    // focus lease from the service would pause that renderer on some devices.
    session.setPlaybackToLocal(new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
    session.setCallback(new MediaSession.Callback() {
      @Override public boolean onMediaButtonEvent(Intent intent) {
        KeyEvent key = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
        if (key == null) return super.onMediaButtonEvent(intent);
        int code = key.getKeyCode();
        if (code != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE && code != KeyEvent.KEYCODE_HEADSETHOOK)
          return super.onMediaButtonEvent(intent);
        // Resolve once, including pending intent. Never toggle twice on retry.
        if (key.getAction() == KeyEvent.ACTION_DOWN && key.getRepeatCount() == 0 && host != null)
          control(monitor.active() ? "pause" : "play", 0);
        return true;
      }
      @Override public void onPlay() { control("play", 0); }
      @Override public void onPause() { control("pause", 0); }
      @Override public void onSkipToNext() { control("next", 0); }
      @Override public void onSkipToPrevious() { control("previous", 0); }
      @Override public void onSeekTo(long pos) { control("seek", pos); }
      @Override public void onFastForward() { seekBy(10000); }
      @Override public void onRewind() { seekBy(-10000); }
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

  private Notification.Action action(int code, Icon icon, String label, String command) {
    Intent intent = new Intent(this, PlaybackService.class).setAction(command);
    PendingIntent pi = PendingIntent.getService(
        this, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    return new Notification.Action.Builder(icon, label, pi).build();
  }

  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    if (latest == null || host == null) {
      stopSelf(startId);
      return START_NOT_STICKY;
    }
    String action = intent == null ? null : intent.getAction();
    if (action == null) refresh();
    else if ("rew".equals(action)) seekBy(-10000);
    else if ("fwd".equals(action)) seekBy(10000);
    else control(action, 0);
    return START_NOT_STICKY;
  }

  private static boolean allowedArtUrl(String raw) {
    if (raw == null || !raw.startsWith("https://")) return false;
    try {
      URL u = new URL(raw);
      return "https".equals(u.getProtocol()) && u.getPort() == -1 && ART_HOSTS.contains(u.getHost());
    } catch (Exception ignored) {
      return false;
    }
  }

  // Pick the richest saturated swatch from the cover art (Spotify-style tinting).
  private static int sampleVibrantColor(Bitmap bmp) {
    try {
      int w = bmp.getWidth(), h = bmp.getHeight();
      int stepX = Math.max(1, w / 14), stepY = Math.max(1, h / 14);
      float[] hsv = new float[3];
      int bestColor = 0xFF1D1528;
      float bestScore = -1f;
      long rSum = 0, gSum = 0, bSum = 0, count = 0;
      for (int y = 0; y < h; y += stepY) {
        for (int x = 0; x < w; x += stepX) {
          int px = bmp.getPixel(x, y);
          rSum += Color.red(px);
          gSum += Color.green(px);
          bSum += Color.blue(px);
          count++;
          Color.colorToHSV(px, hsv);
          float sat = hsv[1];
          float val = hsv[2];
          if (val < 0.22f || val > 0.92f) continue;
          float score = sat * 2.2f + (1f - Math.abs(val - 0.56f));
          if (score > bestScore) {
            bestScore = score;
            hsv[1] = Math.min(0.78f, Math.max(0.28f, sat));
            hsv[2] = Math.min(0.46f, Math.max(0.22f, val * 0.62f));
            bestColor = Color.HSVToColor(hsv);
          }
        }
      }
      if (bestScore < 0 && count > 0) {
        return Color.rgb((int)((rSum / count) * 0.48), (int)((gSum / count) * 0.48), (int)((bSum / count) * 0.48));
      }
      return bestColor;
    } catch (Exception ignored) {
      return 0xFF1D1528;
    }
  }

  private void fetchArtAsync(String url) {
    if (!allowedArtUrl(url) || url.equals(artUrl) || url.equals(loadingArtUrl)) return;
    loadingArtUrl = url;
    new Thread(() -> {
      HttpURLConnection conn = null;
      Bitmap decoded = null;
      try {
        conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(4500);
        conn.setReadTimeout(6000);
        conn.setInstanceFollowRedirects(false);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
        if (conn.getResponseCode() == 200) {
          try (InputStream in = conn.getInputStream()) {
            byte[] bytes = MetaProxy.readAll(in, 2_000_000);
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            int sample = 1;
            while (Math.max(bounds.outWidth, bounds.outHeight) / sample > 512) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
          }
        }
      } catch (Exception ignored) {
      } finally {
        if (conn != null) conn.disconnect();
      }
      final Bitmap finalArt = decoded;
      final Bitmap finalRounded = decoded != null ? makeRoundedSquare(decoded) : null;
      final int finalColor = decoded != null ? sampleVibrantColor(decoded) : 0xFF1D1528;
      main.post(() -> {
        if (running != this) return;
        if (url.equals(loadingArtUrl)) loadingArtUrl = "";
        if (finalArt == null || latest == null) return;
        String currentCover = latest.optString("coverUrl");
        if (!url.equals(currentCover)) return;
        artUrl = url;
        artBitmap = finalArt;
        roundedArt = finalRounded;
        artColor = finalColor;
        displayed = "";
        refresh();
      });
    }, "avren-art").start();
  }

  private void refresh() {
    scheduleCheck();
    boolean playing = monitor.active();
    boolean waiting = monitor.state == PlaybackMonitor.State.BUFFERING;
    boolean error = monitor.state == PlaybackMonitor.State.ERROR;
    String title = latest.optString("title");
    String artist = latest.optString("artist");
    String album = latest.optString("album");
    String coverUrl = latest.optString("coverUrl");
    long duration = (long)(latest.optDouble("duration", 0) * 1000);
    if (!coverUrl.isEmpty() && !coverUrl.equals(artUrl)) {
      fetchArtAsync(coverUrl);
    }
    Bitmap currentArt = coverUrl.equals(artUrl) ? artBitmap : null;
    Bitmap currentRounded = coverUrl.equals(artUrl) ? roundedArt : null;
    int status = error ? PlaybackState.STATE_ERROR : !playing ? PlaybackState.STATE_PAUSED :
        waiting ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PLAYING;
    long actions = PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY |
        PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SEEK_TO |
        PlaybackState.ACTION_REWIND | PlaybackState.ACTION_FAST_FORWARD |
        PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SKIP_TO_NEXT;
    PlaybackState.Builder playback = new PlaybackState.Builder().setActions(actions)
        .setState(status, (long)(latest.optDouble("position", 0) * 1000),
          playing && !waiting ? (float)latest.optDouble("speed", 1) : 0, sampledAt);
    String retry = "Playback stalled. Press play to retry.";
    if (error) playback.setErrorMessage(retry);
    session.setPlaybackState(playback.build());
    // The playback clock renews this lease. A stalled renderer cannot leave
    // the CPU awake forever. Paused controls retain no CPU lease.
    main.removeCallbacks(expire);
    if (playing) wake.acquire(120000);
    else if (wake.isHeld()) wake.release();
    main.postDelayed(expire, playing ? 120000 : PAUSED_TIMEOUT_MS);
    String display = title + "\n" + artist + "\n" + album + "\n" + duration + "/" + playing + "/" + error + "/" + (currentArt != null ? artUrl : "");
    if (display.equals(displayed)) return;
    displayed = display;
    MediaMetadata.Builder meta = new MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, title)
        .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
        .putString(MediaMetadata.METADATA_KEY_ALBUM, album.isEmpty() ? "Avren" : album)
        .putLong(MediaMetadata.METADATA_KEY_DURATION, duration);
    if (currentArt != null) {
      meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentArt)
          .putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, currentRounded != null ? currentRounded : currentArt);
    }
    session.setMetadata(meta.build());
    session.setActive(true);
    Notification.Builder note = new Notification.Builder(this, CHANNEL)
        .setSmallIcon(getResources().getIdentifier("mark", "drawable", getPackageName()))
        .setContentTitle(title)
        .setContentText(error ? retry : artist)
        .setSubText(album.isEmpty() ? "Avren" : album)
        .setContentIntent(open())
        .setCategory(Notification.CATEGORY_TRANSPORT)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        .setOngoing(playing)
        .setColor(currentArt != null ? artColor : 0xFF1D1528)
        .setColorized(true)
        .addAction(action(4, iconRew, "Back 10s", "rew"))
        .addAction(action(1, iconPrev, "Previous", "previous"))
        .addAction(playing ? action(2, iconPause, "Pause", "pause") : action(2, iconPlay, "Play", "play"))
        .addAction(action(3, iconNext, "Next", "next"))
        .addAction(action(5, iconFwd, "Forward 10s", "fwd"))
        .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken())
            .setShowActionsInCompactView(1, 2, 3));
    if (currentRounded != null) note.setLargeIcon(currentRounded);
    if (Build.VERSION.SDK_INT >= 31)
      note.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    startForeground(ID, note.build());
  }

  @Override public void onDestroy() {
    running = null;
    main.removeCallbacks(expire);
    main.removeCallbacks(checkProgress);
    unregisterReceiver(noisy);
    if (wake.isHeld()) wake.release();
    session.release();
    PlayerHost previous = host;
    host = null;
    latest = null;
    artBitmap = null;
    roundedArt = null;
    if (previous != null) previous.closeIfUnused();
    super.onDestroy();
  }

  @Override public IBinder onBind(Intent intent) { return null; }
}
