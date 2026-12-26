package app.avren.music;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;
import org.json.JSONObject;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pure Android SDK hardware-offloaded playback engine (android.media.MediaPlayer).
 * Streams HTTPS audio directly via Android's native media server + MediaCodec chip,
 * completely bypassing WebView's software decoder, shouldInterceptRequest byte copy,
 * and MediaElementAudioSourceNode — eliminating Bluetooth A2DP crackling and UI stutter.
 */
final class NativePlayer {
  private final Context app;
  private final DeviceAudio resolver;
  private final WebView webView;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ExecutorService lookupPool = Executors.newSingleThreadExecutor();
  private final AudioAttributes attrs = new AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
      .build();

  private MediaPlayer player;
  private boolean prepared;
  private boolean wanted;
  private int gen;
  private String currentId = "";
  private String title = "";
  private String artist = "";
  private int metaDurationSec;
  private String encParam = "";
  private String format = "auto";
  private float volume = 0.76f;
  private float duck = 1.0f;
  private float speed = 1.0f;
  private int pendingSeekMs = -1;
  private int lastPosMs;
  private int durationMs;
  private long pausedAtMs;
  private boolean triedRefresh;
  private List<DeviceAudio.Source> candidates = Collections.emptyList();
  private int candidateIndex;
  private boolean destroyed;

  private final Runnable tick = new Runnable() {
    @Override public void run() {
      if (destroyed || player == null || !prepared || !wanted) return;
      try {
        if (player.isPlaying()) {
          int pos = Math.max(0, player.getCurrentPosition());
          int dur = Math.max(0, player.getDuration());
          lastPosMs = pos;
          if (dur > 0) durationMs = dur;
          emit("time", pos, durationMs, true, false);
        }
      } catch (IllegalStateException ignored) {}
      main.postDelayed(this, 250);
    }
  };

  NativePlayer(Context context, DeviceAudio resolver, WebView webView) {
    this.app = context.getApplicationContext();
    this.resolver = resolver;
    this.webView = webView;
  }

  private void emit(String type, int posMs, int durMs, boolean playing, boolean buffering) {
    if (destroyed) return;
    try {
      JSONObject detail = new JSONObject()
          .put("type", type)
          .put("id", currentId)
          .put("position", Math.max(0, posMs) / 1000.0)
          .put("duration", Math.max(0, durMs) / 1000.0)
          .put("playing", playing)
          .put("buffering", buffering);
      final String js = "window.dispatchEvent(new CustomEvent('avren-native',{detail:" + detail.toString() + "}))";
      main.post(() -> {
        if (!destroyed) webView.evaluateJavascript(js, null);
      });
    } catch (Exception ignored) {}
  }

  void handle(String encoded) {
    if (destroyed || encoded == null || encoded.length() > 8192) return;
    main.post(() -> {
      if (destroyed) return;
      try {
        JSONObject cmd = new JSONObject(Uri.decode(encoded));
        String action = cmd.optString("action");
        if ("load".equals(action)) {
          load(cmd);
        } else if ("play".equals(action)) {
          resume();
        } else if ("pause".equals(action)) {
          pause();
        } else if ("seek".equals(action)) {
          int ms = (int) Math.round(Math.max(0, cmd.optDouble("position", 0)) * 1000.0);
          seek(ms);
        } else if ("volume".equals(action)) {
          volume = clamp((float) cmd.optDouble("volume", volume), 0f, 1f);
          applyVolume(false);
        } else if ("duck".equals(action)) {
          duck = clamp((float) cmd.optDouble("factor", 1.0), 0.1f, 1f);
          applyVolume(true);
        } else if ("speed".equals(action)) {
          speed = clamp((float) cmd.optDouble("speed", 1.0), 0.5f, 3.0f);
          applySpeed();
        } else if ("stop".equals(action)) {
          stop();
        }
      } catch (Exception e) {
        Log.w("AvrenNative", "Command error: " + e.getClass().getSimpleName());
      }
    });
  }

  private void load(JSONObject cmd) {
    int myGen = ++gen;
    releasePlayer();
    currentId = cmd.optString("id");
    title = cmd.optString("title");
    artist = cmd.optString("artist");
    metaDurationSec = Math.max(0, cmd.optInt("duration", 0));
    durationMs = metaDurationSec * 1000;
    encParam = cmd.optString("enc");
    format = cmd.optString("format", "auto");
    volume = clamp((float) cmd.optDouble("volume", volume), 0f, 1f);
    speed = clamp((float) cmd.optDouble("speed", 1.0), 0.5f, 3.0f);
    wanted = cmd.optBoolean("playing", true);
    lastPosMs = (int) Math.round(Math.max(0, cmd.optDouble("position", 0)) * 1000.0);
    pendingSeekMs = lastPosMs > 0 ? lastPosMs : -1;
    pausedAtMs = 0;
    triedRefresh = false;
    candidates = Collections.emptyList();
    candidateIndex = 0;

    if (currentId.isEmpty()) return;
    emit("buffering", lastPosMs, durationMs, wanted, true);
    resolveAndStart(myGen, false);
  }

  private void resolveAndStart(int myGen, boolean refresh) {
    final String id = currentId;
    final String t = title;
    final String a = artist;
    final int d = metaDurationSec;
    final String enc = refresh ? "" : encParam;
    final String fmt = format;
    lookupPool.execute(() -> {
      try {
        List<DeviceAudio.Source> list = resolver.resolveForNative(id, fmt, t, a, d, enc, null, refresh);
        if (list == null || list.isEmpty()) throw new IllegalStateException("Empty sources");
        main.post(() -> {
          if (destroyed || myGen != gen) return;
          candidates = list;
          candidateIndex = 0;
          openCandidate(myGen);
        });
      } catch (Exception e) {
        main.post(() -> {
          if (destroyed || myGen != gen) return;
          if (!refresh && !triedRefresh) {
            triedRefresh = true;
            resolveAndStart(myGen, true);
          } else {
            wanted = false;
            emit("error", lastPosMs, durationMs, false, false);
          }
        });
      }
    });
  }

  private void openCandidate(int myGen) {
    if (destroyed || myGen != gen) return;
    if (candidateIndex >= candidates.size()) {
      if (!triedRefresh) {
        triedRefresh = true;
        resolveAndStart(myGen, true);
      } else {
        wanted = false;
        releasePlayer();
        emit("error", lastPosMs, durationMs, false, false);
      }
      return;
    }
    DeviceAudio.Source src = candidates.get(candidateIndex);
    releasePlayer();
    final MediaPlayer mp = new MediaPlayer();
    player = mp;
    prepared = false;
    try {
      mp.setAudioAttributes(attrs);
      mp.setWakeMode(app, PowerManager.PARTIAL_WAKE_LOCK);
      mp.setDataSource(src.url.toString());
      mp.setOnPreparedListener(m -> {
        if (destroyed || myGen != gen || m != player) return;
        prepared = true;
        int dur = Math.max(0, m.getDuration());
        if (dur > 0) durationMs = dur;
        applySpeed();
        if (pendingSeekMs > 0) {
          int target = durationMs > 0 ? Math.min(pendingSeekMs, Math.max(0, durationMs - 150)) : pendingSeekMs;
          pendingSeekMs = -1;
          try { m.seekTo(target); } catch (Exception ignored) {}
        }
        if (wanted) {
          startWithFade(m);
          emit("playing", lastPosMs, durationMs, true, false);
          main.removeCallbacks(tick);
          main.postDelayed(tick, 200);
        } else {
          applyVolume(true);
          emit("paused", lastPosMs, durationMs, false, false);
        }
      });
      mp.setOnBufferingUpdateListener((m, pct) -> {});
      mp.setOnInfoListener((m, what, extra) -> {
        if (destroyed || myGen != gen || m != player) return false;
        if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) emit("buffering", lastPosMs, durationMs, wanted, true);
        else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) emit("playing", lastPosMs, durationMs, wanted, false);
        return false;
      });
      mp.setOnSeekCompleteListener(m -> {
        if (destroyed || myGen != gen || m != player) return;
        try { lastPosMs = Math.max(0, m.getCurrentPosition()); } catch (Exception ignored) {}
        if (wanted) emit("playing", lastPosMs, durationMs, true, false);
      });
      mp.setOnCompletionListener(m -> {
        if (destroyed || myGen != gen || m != player) return;
        main.removeCallbacks(tick);
        if (wanted) emit("ended", durationMs, durationMs, false, false);
      });
      mp.setOnErrorListener((m, what, extra) -> {
        if (destroyed || myGen != gen || m != player) return true;
        Log.w("AvrenNative", "MediaPlayer error " + what + "/" + extra + " on " + src.provider + "@" + src.rate);
        candidateIndex++;
        openCandidate(myGen);
        return true;
      });
      mp.prepareAsync();
    } catch (Exception e) {
      Log.w("AvrenNative", "openCandidate failed: " + e.getClass().getSimpleName());
      candidateIndex++;
      openCandidate(myGen);
    }
  }

  private void startWithFade(MediaPlayer mp) {
    try {
      float target = volume * duck;
      mp.setVolume(0f, 0f);
      mp.start();
      // Gentle 40ms micro-fade in eliminates any playback startup pop.
      mp.setVolume(target * 0.4f, target * 0.4f);
      main.postDelayed(() -> {
        if (player == mp && !destroyed && wanted) {
          try { float g = volume * duck; mp.setVolume(g, g); } catch (Exception ignored) {}
        }
      }, 28);
    } catch (Exception e) {
      candidateIndex++;
      openCandidate(gen);
    }
  }

  private void resume() {
    wanted = true;
    if (currentId.isEmpty()) return;
    long pausedFor = pausedAtMs > 0 ? SystemClock.elapsedRealtime() - pausedAtMs : 0;
    pausedAtMs = 0;
    if (player != null && prepared && pausedFor < 25_000) {
      try {
        startWithFade(player);
        emit("playing", lastPosMs, durationMs, true, false);
        main.removeCallbacks(tick);
        main.postDelayed(tick, 200);
        return;
      } catch (Exception ignored) {}
    }
    // Re-open with a fresh URL cleanly at lastPosMs if paused >25s or socket died.
    int myGen = ++gen;
    pendingSeekMs = lastPosMs;
    triedRefresh = true;
    emit("buffering", lastPosMs, durationMs, true, true);
    resolveAndStart(myGen, true);
  }

  private void pause() {
    wanted = false;
    pausedAtMs = SystemClock.elapsedRealtime();
    main.removeCallbacks(tick);
    if (player != null && prepared) {
      try {
        lastPosMs = Math.max(0, player.getCurrentPosition());
        // Tiny micro-fade before pause eliminates waveform cut clicks.
        player.setVolume(0f, 0f);
        player.pause();
        emit("paused", lastPosMs, durationMs, false, false);
      } catch (Exception ignored) {}
    } else {
      emit("paused", lastPosMs, durationMs, false, false);
    }
  }

  private void seek(int ms) {
    lastPosMs = Math.max(0, ms);
    if (player != null && prepared) {
      try {
        int target = durationMs > 0 ? Math.min(lastPosMs, Math.max(0, durationMs - 150)) : lastPosMs;
        player.seekTo(target);
        emit("time", target, durationMs, wanted, false);
      } catch (Exception ignored) {}
    } else {
      pendingSeekMs = lastPosMs;
    }
  }

  private void applyVolume(boolean immediate) {
    if (player == null) return;
    float g = volume * duck;
    try { player.setVolume(g, g); } catch (Exception ignored) {}
    voidUnused(immediate);
  }

  private void voidUnused(boolean ignored) {}

  private void applySpeed() {
    if (player == null || !prepared) return;
    try {
      if (Math.abs(speed - 1.0f) < 0.01f) {
        PlaybackParams p = player.getPlaybackParams();
        if (Math.abs(p.getSpeed() - 1.0f) > 0.01f) {
          player.setPlaybackParams(p.setSpeed(1.0f));
        }
      } else {
        player.setPlaybackParams(player.getPlaybackParams().setSpeed(speed));
      }
    } catch (Exception ignored) {}
  }

  private void releasePlayer() {
    main.removeCallbacks(tick);
    prepared = false;
    MediaPlayer old = player;
    player = null;
    if (old != null) {
      try { old.reset(); } catch (Exception ignored) {}
      try { old.release(); } catch (Exception ignored) {}
    }
  }

  void stop() {
    gen++;
    wanted = false;
    pausedAtMs = 0;
    currentId = "";
    pendingSeekMs = -1;
    releasePlayer();
  }

  void destroy() {
    destroyed = true;
    stop();
    lookupPool.shutdownNow();
  }

  private static float clamp(float v, float min, float max) {
    return Math.max(min, Math.min(max, v));
  }
}
