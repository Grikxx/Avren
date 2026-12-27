package app.avren.music;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.JSONArray;
import org.json.JSONObject;
import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

// Handles only the player's internal audio and quality requests.
// Avren 2.1.0: L3 pure-Java JioSaavn -> L4 Audius -> L7 Piped -> L9 yt-dlp.
final class DeviceAudio {
  private final Context app;
  private final File bin, runtime;
  private final ExecutorService pool = Executors.newFixedThreadPool(4);
  private final LinkedHashMap<String, Lookup> pending = new LinkedHashMap<>();
  private final LinkedHashMap<String, List<Source>> cache = new LinkedHashMap<>();
  private static final String[] PIPED_INSTANCES = {
    "https://pipedapi.kavin.rocks",
    "https://api.piped.private.coffee",
    "https://pipedapi.adminforge.de"
  };
  private final Map<String, Integer> pipedFails = new ConcurrentHashMap<>();
  private final Map<String, Long> pipedOpenUntil = new ConcurrentHashMap<>();
  private volatile int audiusFails = 0;
  private volatile long audiusOpenUntil = 0;
  private static final String[] QUALIFIERS = {
    "live","remix","cover","karaoke","instrumental","slowed","reverb","sped up","8d","acoustic","lofi","demo","unplugged","mashup"
  };

  DeviceAudio(Context context) {
    app = context.getApplicationContext();
    bin = new File(app.getApplicationInfo().nativeLibraryDir);
    runtime = new File(app.getNoBackupFilesDir(), "python-0.18.1-2026.12.12-r1");
    // Unpack Python/yt-dlp lazily off the UI thread so L3 fallback stays ready.
    pool.execute(() -> {
      try { prepare(); } catch (IOException ignored) { /* retry on L3 fallback */ }
    });
  }

  void close() {
    synchronized(cache) {
      for (Lookup job : pending.values()) job.cancel();
      pending.clear();
      pool.shutdownNow();
    }
  }

  private synchronized void prepare() throws IOException {
    File ready = new File(runtime, "ready");
    File program = new File(runtime, "yt-dlp");
    File lib = new File(runtime, "usr/lib");
    if (ready.isFile() && program.length() > 0 &&
        new File(lib, "libandroid-support.so").length() > 0 &&
        new File(lib, "libpython3.12.so.1.0").length() > 0 &&
        new File(lib, "libz.so.1").length() > 0) return;
    Files.deleteIfExists(ready.toPath());
    Files.createDirectories(runtime.toPath());
    String root = runtime.getCanonicalPath() + File.separator;
    try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(
        new FileInputStream(new File(bin, "libpython.zip.so"))))) {
      ZipEntry entry;
      byte[] buffer = new byte[65536];
      while ((entry = zip.getNextEntry()) != null) {
        File dest = new File(runtime, entry.getName());
        if (!dest.getCanonicalPath().startsWith(root)) throw new IOException();
        if (entry.isDirectory()) continue;
        Files.createDirectories(dest.getParentFile().toPath());
        if (Files.isSymbolicLink(dest.toPath())) Files.delete(dest.toPath());
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(dest))) {
          int n;
          while ((n = zip.read(buffer)) != -1) out.write(buffer, 0, n);
        }
      }
    }
    File[] libraries = lib.listFiles();
    if (libraries == null) throw new IOException();
    for (File link : libraries) {
      if (!link.isFile() || link.length() >= 64 || !link.getName().startsWith("lib")) continue;
      String target = new String(Files.readAllBytes(link.toPath()), StandardCharsets.US_ASCII);
      if (!target.matches("lib[a-zA-Z0-9_+.-]+[.]so([.][0-9]+)*") ||
          !new File(lib, target).isFile()) throw new IOException();
      Files.delete(link.toPath());
      Files.createSymbolicLink(link.toPath(), new File(target).toPath());
    }
    try (InputStream stream = app.getAssets().open("yt-dlp")) {
      Files.copy(stream, program.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
    }
    ready.createNewFile();
  }

  private static class Source {
    final URL url;
    final String ext;
    final String provider;
    final String agent;
    final int rate;
    final long expires = android.os.SystemClock.elapsedRealtime() + 20 * 60 * 1000;
    Source(URL u, String e, int r, String p) { this(u, e, r, p, ""); }
    Source(URL u, String e, int r, String p, String userAgent) {
      url = u; ext = e; rate = r; provider = p;
      agent = userAgent.matches("[ -~]{1,512}") ? userAgent : null;
    }
  }

  private static URL validate(URL u) throws IOException {
    String host = u.getHost();
    if (!"https".equals(u.getProtocol()) || u.getUserInfo() != null || u.getPort() != -1
        || !(host.endsWith(".googlevideo.com")
          || host.endsWith(".saavncdn.com")
          || host.equals("api.audius.co")
          || host.endsWith(".audius.co")
          || host.endsWith(".audius.org")
          || host.endsWith(".audius-content.org")
          || host.endsWith(".kavin.rocks")
          || host.endsWith(".private.coffee")
          || host.endsWith(".adminforge.de")))
      throw new IOException();
    return u;
  }

  private static String decodeHtml(String s) {
    return s == null ? "" : s
      .replace("&quot;", "\"").replace("&#039;", "'").replace("&#39;", "'")
      .replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">");
  }

  private static String cleanText(String value) {
    String s = decodeHtml(value).toLowerCase(Locale.ROOT);
    s = s.replaceAll("\\s*[\\[(]\\s*(?:official\\s+)?(?:music\\s+)?(?:video|audio|lyrics?|visualizer|hd|4k|hq|mv|full\\s+song|from\\s+[^)\\]]*)\\s*[\\])]", " ");
    s = s.replaceAll("\\s*(?:feat\\.?|ft\\.?|featuring)\\s+.*$", " ");
    s = s.replaceAll("\\s*-\\s*(?:topic|vevo)\\s*$", " ");
    s = s.replaceAll("[^\\p{L}\\p{N}\\s]+", " ");
    return s.replaceAll("\\s+", " ").trim();
  }

  private static String leadArtist(String artist) {
    String[] parts = decodeHtml(artist).split("\\s*(?:,|&|\\bfeat\\.?|\\bft\\.?|\\bx\\b)\\s*", 2);
    return cleanText(parts.length > 0 ? parts[0] : artist);
  }

  private static double tokenOverlap(String a, String b) {
    Set<String> sa = new HashSet<>(Arrays.asList(a.split(" ")));
    Set<String> sb = new HashSet<>(Arrays.asList(b.split(" ")));
    sa.remove(""); sb.remove("");
    if (sa.isEmpty() || sb.isEmpty()) return 0;
    int common = 0;
    for (String tok : sa) if (sb.contains(tok)) common++;
    return (double) common / Math.max(sa.size(), sb.size());
  }

  private static boolean hasQualifier(String lower, String q) {
    return Pattern.compile("\\b" + q.replace(" ", "\\s+") + "\\b", Pattern.CASE_INSENSITIVE).matcher(lower).find();
  }

  private static double matchScore(String qTitle, String qArtist, int qDur, String cTitle, String cArtist, int cDur) {
    String qt = cleanText(qTitle), ct = cleanText(cTitle);
    if (qt.isEmpty() || ct.isEmpty()) return 0;
    String ql = decodeHtml(qTitle).toLowerCase(Locale.ROOT);
    String cl = decodeHtml(cTitle).toLowerCase(Locale.ROOT);
    for (String q : QUALIFIERS) {
      if (hasQualifier(ql, q) != hasQualifier(cl, q)) return 0;
    }
    double titleScore = qt.equals(ct) ? 1.0 : tokenOverlap(qt, ct);
    if (titleScore < 0.72) return 0;
    String qa = leadArtist(qArtist), ca = leadArtist(cArtist);
    double artistScore = (qa.isEmpty() || ca.isEmpty()) ? 0.5
      : (ca.contains(qa) || qa.contains(ca)) ? 1.0 : tokenOverlap(qa, ca);
    if (!qa.isEmpty() && !ca.isEmpty() && artistScore < 0.6) return 0;
    double durScore = 0.7;
    if (qDur > 10 && cDur > 10) {
      int diff = Math.abs(qDur - cDur);
      if (diff > 6) return 0;
      durScore = 1.0 - (diff / 10.0);
    }
    return titleScore * 0.5 + artistScore * 0.35 + durScore * 0.15;
  }

  private static String decryptSaavn(String encryptedBase64) throws Exception {
    byte[] raw = Base64.decode(encryptedBase64.trim(), Base64.DEFAULT);
    SecretKeySpec key = new SecretKeySpec("38346591".getBytes(StandardCharsets.UTF_8), "DES");
    Cipher cipher = Cipher.getInstance("DES/ECB/PKCS5Padding");
    cipher.init(Cipher.DECRYPT_MODE, key);
    return new String(cipher.doFinal(raw), StandardCharsets.UTF_8);
  }

  private List<Source> resolveSaavn(String title, String artist, int duration) {
    if (title == null || title.trim().isEmpty() || artist == null || artist.trim().isEmpty()) return null;
    HttpURLConnection http = null;
    try {
      String query = (cleanText(title) + " " + leadArtist(artist)).trim();
      if (query.isEmpty()) return null;
      String endpoint = "https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web64&p=1&n=6&q="
        + URLEncoder.encode(query.length() > 140 ? query.substring(0, 140) : query, "UTF-8");
      http = (HttpURLConnection) new URL(endpoint).openConnection();
      http.setConnectTimeout(3500);
      http.setReadTimeout(4000);
      http.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36");
      if (http.getResponseCode() != 200) return null;
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      try (InputStream in = http.getInputStream()) {
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
          if (out.size() + n > 1_000_000) return null;
          out.write(buf, 0, n);
        }
      }
      JSONArray results = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).optJSONArray("results");
      if (results == null) return null;
      double bestScore = 0;
      String bestEnc = null;
      for (int i = 0; i < results.length(); i++) {
        JSONObject item = results.optJSONObject(i);
        if (item == null) continue;
        JSONObject more = item.optJSONObject("more_info");
        if (more == null) continue;
        String enc = more.optString("encrypted_media_url", "");
        if (enc.isEmpty()) continue;
        String cTitle = item.optString("title", "");
        int cDur = more.optInt("duration", 0);
        StringBuilder artists = new StringBuilder();
        JSONObject amap = more.optJSONObject("artistMap");
        JSONArray primaries = amap != null ? amap.optJSONArray("primary_artists") : null;
        if (primaries != null) {
          for (int j = 0; j < primaries.length(); j++) {
            JSONObject a = primaries.optJSONObject(j);
            if (a != null) {
              if (artists.length() > 0) artists.append(", ");
              artists.append(decodeHtml(a.optString("name", "")));
            }
          }
        }
        double score = matchScore(title, artist, duration, cTitle, artists.toString(), cDur);
        if (score > bestScore) { bestScore = score; bestEnc = enc; }
      }
      if (bestEnc == null || bestScore < 0.72) return null;
      String base = decryptSaavn(bestEnc);
      if (!base.startsWith("https://") || !new URL(base).getHost().endsWith(".saavncdn.com")) return null;
      List<Source> list = new ArrayList<>();
      int[] rates = {96, 160, 320};
      for (int rate : rates) {
        String candidate = base.replaceAll("_(?:96|160|320)\\.(?:mp4|m4a)$", "_" + rate + ".mp4");
        list.add(new Source(validate(new URL(candidate)), "m4a", rate, "saavn"));
      }
      return list;
    } catch (Exception ignored) {
      return null;
    } finally {
      if (http != null) http.disconnect();
    }
  }

  private List<Source> buildSaavnFromEnc(String encryptedBase64) {
    try {
      String base = decryptSaavn(encryptedBase64);
      if (!base.startsWith("https://") || !new URL(base).getHost().endsWith(".saavncdn.com")) return null;
      List<Source> list = new ArrayList<>();
      int[] rates = {96, 160, 320};
      for (int rate : rates) {
        String candidate = base.replaceAll("_(?:96|160|320)\\.(?:mp4|m4a)$", "_" + rate + ".mp4");
        list.add(new Source(validate(new URL(candidate)), "m4a", rate, "saavn"));
      }
      return list;
    } catch (Exception ignored) {
      return null;
    }
  }

  private List<Source> resolvePiped(String id, long deadline) {
    long now = android.os.SystemClock.elapsedRealtime();
    for (String base : PIPED_INSTANCES) {
      int remaining = (int)(deadline - android.os.SystemClock.elapsedRealtime());
      if (remaining < 250 || Thread.currentThread().isInterrupted()) break;
      Long until = pipedOpenUntil.get(base);
      if (until != null && until > now) continue;
      HttpURLConnection http = null;
      try {
        http = (HttpURLConnection) new URL(base + "/streams/" + id).openConnection();
        http.setConnectTimeout(Math.min(2200, remaining));
        http.setReadTimeout(Math.min(2500, remaining));
        http.setRequestProperty("User-Agent", "Avren/2.0.1");
        if (http.getResponseCode() != 200) {
          recordPipedFail(base, now);
          continue;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = http.getInputStream()) {
          byte[] buf = new byte[8192];
          int n;
          while ((n = in.read(buf)) != -1) {
            if (out.size() + n > 1_000_000) break;
            out.write(buf, 0, n);
          }
        }
        JSONArray streams = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).optJSONArray("audioStreams");
        if (streams == null) { recordPipedFail(base, now); continue; }
        List<Source> list = new ArrayList<>();
        for (int i = 0; i < streams.length(); i++) {
          JSONObject s = streams.optJSONObject(i);
          if (s == null || s.optBoolean("videoOnly", false)) continue;
          String mime = s.optString("mimeType", "");
          String ext = mime.startsWith("audio/mp4") ? "m4a" : mime.startsWith("audio/webm") ? "webm" : null;
          String u = s.optString("url", "");
          int rate = (int) Math.round(s.optDouble("bitrate", 0) / 1000.0);
          if (ext == null || u.isEmpty() || rate <= 0) continue;
          try {
            list.add(new Source(validate(new URL(u)), ext, rate, "piped"));
          } catch (IOException ignored) {}
        }
        if (!list.isEmpty()) {
          pipedFails.put(base, 0);
          pipedOpenUntil.remove(base);
          list.sort(Comparator.comparingInt(s -> s.rate));
          return list;
        }
        recordPipedFail(base, now);
      } catch (Exception ignored) {
        recordPipedFail(base, now);
      } finally {
        if (http != null) http.disconnect();
      }
    }
    return null;
  }

  private void recordPipedFail(String base, long now) {
    int fails = pipedFails.getOrDefault(base, 0) + 1;
    pipedFails.put(base, fails);
    if (fails >= 3) pipedOpenUntil.put(base, now + 5 * 60 * 1000L);
  }

  private List<Source> resolveAudius(String title, String artist, int duration) {
    long now = android.os.SystemClock.elapsedRealtime();
    if (audiusOpenUntil > now || title == null || title.trim().isEmpty()) return null;
    HttpURLConnection http = null;
    try {
      String query = (cleanText(title) + " " + leadArtist(artist)).trim();
      if (query.isEmpty()) return null;
      String endpoint = "https://api.audius.co/v1/tracks/search?app_name=avren&query="
        + URLEncoder.encode(query.length() > 120 ? query.substring(0, 120) : query, "UTF-8");
      http = (HttpURLConnection) new URL(endpoint).openConnection();
      http.setConnectTimeout(3000);
      http.setReadTimeout(3500);
      http.setRequestProperty("User-Agent", "Avren/2.1.0");
      if (http.getResponseCode() != 200) {
        if (++audiusFails >= 3) audiusOpenUntil = now + 5 * 60 * 1000L;
        return null;
      }
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      try (InputStream in = http.getInputStream()) {
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
          if (out.size() + n > 1_000_000) return null;
          out.write(buf, 0, n);
        }
      }
      audiusFails = 0;
      JSONArray data = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).optJSONArray("data");
      if (data == null) return null;
      double bestScore = 0;
      String bestId = null;
      for (int i = 0; i < Math.min(8, data.length()); i++) {
        JSONObject item = data.optJSONObject(i);
        if (item == null || !item.optBoolean("is_streamable", true)) continue;
        String tid = item.optString("id", "");
        if (!tid.matches("[A-Za-z0-9]{4,20}")) continue;
        JSONObject user = item.optJSONObject("user");
        String cArtist = user != null ? user.optString("name", user.optString("handle", "")) : "";
        double score = matchScore(title, artist, duration, item.optString("title", ""), cArtist, item.optInt("duration", 0));
        if (score > bestScore) { bestScore = score; bestId = tid; }
      }
      if (bestId == null || bestScore < 0.72) return null;
      URL streamUrl = validate(new URL("https://api.audius.co/v1/tracks/" + bestId + "/stream?app_name=avren"));
      return Collections.singletonList(new Source(streamUrl, "mp3", 320, "audius"));
    } catch (Exception ignored) {
      if (++audiusFails >= 3) audiusOpenUntil = now + 5 * 60 * 1000L;
      return null;
    } finally {
      if (http != null) http.disconnect();
    }
  }

  private final class Lookup {
    volatile Process process;
    final Future<List<Source>> result;
    final int resolverSeconds;
    Lookup(String id, String title, String artist, int duration, boolean allowSaavn, boolean allowAudius, boolean allowPiped) {
      // The direct retry has no other providers competing for its deadline.
      resolverSeconds = !allowSaavn && !allowAudius && !allowPiped ? 30 : 14;
      result = pool.submit(() -> {
        // Reserve time for the local resolver instead of waiting for every
        // unavailable Piped mirror until the entire lookup times out.
        long mirrorDeadline = android.os.SystemClock.elapsedRealtime() + 4000;
        if (allowSaavn) {
          List<Source> saavn = resolveSaavn(title, artist, duration);
          if (saavn != null && !saavn.isEmpty()) return saavn;
        }
        if (allowAudius) {
          List<Source> audius = resolveAudius(title, artist, duration);
          if (audius != null && !audius.isEmpty()) return audius;
        }
        if (syntheticId(id)) throw new IOException("No matching source");
        if (allowPiped) {
          List<Source> piped = resolvePiped(id, mirrorDeadline);
          if (piped != null && !piped.isEmpty()) return piped;
        }
        return resolveYtDlp(id, this);
      });
    }
    void cancel() {
      result.cancel(true);
      Process running = process;
      if (running != null) running.destroyForcibly();
    }
  }

  private List<Source> resolveYtDlp(String id, Lookup job) throws Exception {
    prepare();
    if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
    ProcessBuilder command = new ProcessBuilder(
      new File(bin, "libpython.so").getAbsolutePath(), "-B", "-s",
      new File(runtime, "yt-dlp").getAbsolutePath(),
      "--ignore-config", "--no-plugin-dirs", "--no-cache-dir", "--no-js-runtimes",
      "--js-runtimes", "quickjs:" + new File(bin, "libqjs.so").getAbsolutePath(),
      "--no-remote-components", "--no-warnings", "--no-playlist", "--skip-download",
      "--extractor-args", "youtube:skip=hls,dash",
      "--socket-timeout", "6", "--extractor-retries", "1", "--format", "bestaudio",
      "--print", "%(formats.:.{vcodec,acodec,protocol,ext,abr,tbr,url,http_headers})j", "--",
      "https://www.youtube.com/watch?v=" + id);
    String home = new File(runtime, "usr").getAbsolutePath();
    Map<String, String> env = command.environment();
    env.put("LD_LIBRARY_PATH", home + "/lib");
    env.put("PYTHONHOME", home);
    env.put("SSL_CERT_FILE", home + "/etc/tls/cert.pem");
    env.put("TMPDIR", app.getCacheDir().getAbsolutePath());
    env.put("HOME", runtime.getAbsolutePath());
    command.directory(runtime);
    command.redirectError(new File("/dev/null"));
    Process child = command.start();
    job.process = child;
    if (Thread.currentThread().isInterrupted()) {
      child.destroyForcibly();
      throw new InterruptedException();
    }
    ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    timer.schedule(child::destroyForcibly, job.resolverSeconds, TimeUnit.SECONDS);
    try (InputStream input = child.getInputStream();
         ByteArrayOutputStream output = new ByteArrayOutputStream()) {
      byte[] data = new byte[8192];
      int size;
      while ((size = input.read(data)) != -1) {
        if (output.size() + size > 2_000_000) throw new IOException();
        output.write(data, 0, size);
      }
      if (child.waitFor() != 0) throw new IOException("Resolver failed");
      JSONArray formats = new JSONArray(new String(output.toByteArray(), StandardCharsets.UTF_8));
      List<Source> sources = new ArrayList<>();
      for (int i = 0; i < formats.length(); i++) {
        JSONObject f = formats.optJSONObject(i);
        if (f == null) continue;
        String ext = f.optString("ext");
        int rate = (int) Math.round(f.optDouble("abr", f.optDouble("tbr", 0)));
        if (!"https".equals(f.optString("protocol")) || !"none".equals(f.optString("vcodec"))
            || f.isNull("acodec") || "none".equals(f.optString("acodec"))
            || !("m4a".equals(ext) || "webm".equals(ext)) || rate <= 0) continue;
        try {
          URL url = validate(new URL(f.optString("url")));
          if (!url.getHost().endsWith(".googlevideo.com")) continue;
          JSONObject headers = f.optJSONObject("http_headers");
          String agent = headers == null ? "" : headers.optString("User-Agent", "");
          sources.add(new Source(url, ext, rate, "youtube", agent));
        } catch (IOException ignored) { /* Discard only the invalid format. */ }
      }
      if (sources.isEmpty()) throw new IOException("No audio");
      sources.sort(Comparator.comparingInt(s -> s.rate));
      return sources;
    } finally {
      timer.shutdownNow();
      child.destroyForcibly();
    }
  }

  private List<Source> sources(String id, boolean warm, boolean refresh, String title, String artist, int duration, boolean allowSaavn, boolean allowAudius, boolean allowPiped) throws Exception {
    String key = id + "|" + (allowSaavn ? "s" : "") + (allowAudius ? "a" : "") + (allowPiped ? "p" : "y");
    Lookup job;
    synchronized(cache) {
      if (refresh) cache.remove(key);
      List<Source> hit = cache.get(key);
      if (hit != null && hit.get(0).expires > android.os.SystemClock.elapsedRealtime()) {
        cache.remove(key);
        cache.put(key, hit);
        return hit;
      }
      job = pending.get(key);
      if (job == null) {
        if (warm && pending.size() >= 4) throw new IOException("Busy");
        if (pending.size() >= 4) {
          String oldest = pending.keySet().iterator().next();
          pending.remove(oldest).cancel();
        }
        job = new Lookup(id, title, artist, duration, allowSaavn, allowAudius, allowPiped);
        pending.put(key, job);
      }
    }
    try {
      List<Source> result = job.result.get(job.resolverSeconds + 2, TimeUnit.SECONDS);
      synchronized(cache) {
        if (pending.get(key) == job) {
          if (cache.size() >= 128) cache.remove(cache.keySet().iterator().next());
          cache.put(key, result);
        }
      }
      return result;
    } finally {
      synchronized(cache) {
        if (pending.remove(key, job) && !job.result.isDone()) job.cancel();
      }
    }
  }

  private static Source choose(List<Source> list, String format) throws IOException {
    Source best = list.get(list.size() - 1);
    if (format == null || "auto".equals(format) || "high".equals(format)) {
      for (Source source : list) if ("m4a".equals(source.ext)) best = source;
    } else if ("saver".equals(format) || "normal".equals(format)) {
      best = list.get(0);
      if ("normal".equals(format)) for (Source source : list) if (source.rate <= 98) best = source;
    } else if ("m4a".equals(format) || "webm".equals(format)) {
      best = null;
      for (Source source : list) if (source.ext.equals(format)) best = source;
      if (best == null) throw new IOException();
    } else if (!"best".equals(format)) throw new IOException();
    return best;
  }

  private static WebResourceResponse json(int status, String body) {
    return new WebResourceResponse("application/json", "UTF-8", status, status == 200 ? "OK" : "Unavailable",
      Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }

  private static boolean syntheticId(String id) {
    return id.startsWith("sv_") || id.startsWith("au_") || id.startsWith("dz_") ||
        id.startsWith("lc_") || id.startsWith("ar_");
  }

  WebResourceResponse serve(WebResourceRequest request) {
    Uri uri = request.getUrl();
    String id = uri.getLastPathSegment();
    String cookie = CookieManager.getInstance().getCookie(Hosts.API + "/");
    if (cookie == null || !cookie.contains("__Host-avren=")) return json(401, "{}");
    if (!"GET".equals(request.getMethod()) || id == null || !id.matches("[a-zA-Z0-9_-]{11}"))
      return json(400, "{}");
    try {
      String range = null;
      for (Map.Entry<String, String> h : request.getRequestHeaders().entrySet())
        if ("range".equalsIgnoreCase(h.getKey())) range = h.getValue();
      if (range != null && !range.matches("bytes=[0-9]{1,12}-[0-9]{0,12}")) return json(416, "{}");
      // Seeking reuses the URL of the first request, including refresh=1.
      // Keep later ranges on the representation selected at byte zero.
      boolean refresh = "1".equals(uri.getQueryParameter("refresh")) &&
        (range == null || range.startsWith("bytes=0-"));
      String format = uri.getQueryParameter("format");
      String skip = uri.getQueryParameter("skipSource");
      String title = uri.getQueryParameter("title");
      String artist = uri.getQueryParameter("artist");
      int duration = 0;
      try {
        String dur = uri.getQueryParameter("duration");
        if (dur != null) duration = Math.max(0, Integer.parseInt(dur));
      } catch (NumberFormatException ignored) {}
      boolean synthetic = syntheticId(id);
      boolean allowSaavn = !"webm".equals(format)
        && (skip == null || !skip.contains("saavn"))
        && title != null && !title.isEmpty()
        && artist != null && !artist.isEmpty();
      boolean allowAudius = !"webm".equals(format)
        && (skip == null || !skip.contains("audius"))
        && title != null && !title.isEmpty();
      boolean allowPiped = !synthetic && (skip == null || !skip.contains("piped"));

      // L3 Zero-Lookup Direct Decrypt: if Search/Recs/Import passed encrypted_media_url,
      // decrypt locally in <1ms and hit aac.saavncdn.com with ZERO search API call!
      String encParam = uri.getQueryParameter("enc");
      List<Source> list = null;
      if (encParam != null && encParam.matches("[A-Za-z0-9+/=]{16,512}")
          && !"webm".equals(format) && (skip == null || !skip.contains("saavn"))) {
        list = buildSaavnFromEnc(encParam);
      }
      if (list == null || list.isEmpty()) {
        list = sources(id, "1".equals(uri.getQueryParameter("warm")), refresh, title, artist, duration, allowSaavn, allowAudius, allowPiped);
      }
      if (uri.getPath().startsWith("/__avren/quality/")) {
        JSONObject rates = new JSONObject();
        for (String key : new String[]{"saver", "normal", "high", "best"}) {
          Source item = choose(list, key);
          rates.put(key, new JSONObject().put("ext", item.ext).put("rate", item.rate));
        }
        return json(200, new JSONObject().put("flac", false).put("source", list.get(0).provider).put("rates", rates).toString());
      }
      Source item = choose(list, format);
      try {
        return stream(item, range);
      } catch (IOException e) {
        synchronized(cache) { cache.remove(id + "|" + (allowSaavn ? "s" : "") + (allowAudius ? "a" : "") + (allowPiped ? "p" : "y"), list); }
        throw e;
      }
    } catch (Exception e) {
      android.util.Log.w("AvrenAudio", "Local playback unavailable: " + e.getClass().getSimpleName());
      return json(502, "{\"error\":\"Audio unavailable on this device.\"}");
    }
  }

  private WebResourceResponse stream(Source source, String range) throws IOException {
    URL current = source.url;
    for (int i = 0; i < 4; i++) {
      HttpURLConnection http = (HttpURLConnection) validate(current).openConnection();
      http.setInstanceFollowRedirects(false);
      http.setConnectTimeout(6000);
      http.setReadTimeout(12000);
      http.setUseCaches(false);
      http.setRequestProperty("Accept-Encoding", "identity");
      if (source.agent != null) http.setRequestProperty("User-Agent", source.agent);
      if (range != null) http.setRequestProperty("Range", range);
      boolean returned = false;
      try {
        int status = http.getResponseCode();
        if (status >= 300 && status < 400 && http.getHeaderField("Location") != null) {
          current = new URL(current, http.getHeaderField("Location"));
          continue;
        }
        String mime = http.getContentType();
        if (status != 200 && status != 206) throw new IOException();
        if (mime == null) throw new IOException();
        mime = mime.split(";")[0].trim().toLowerCase(Locale.ROOT);
        if ("audio/x-m4a".equals(mime) || "audio/m4a".equals(mime)) mime = "audio/mp4";
        if (!mime.matches("audio/(webm|mp4|mpeg)")) throw new IOException();
        // Never feed bytes from a different offset into a live decoder.
        if (range != null) {
          String start = range.substring(6, range.indexOf('-'));
          String returnedRange = http.getHeaderField("Content-Range");
          if (status == 206 && (returnedRange == null || !returnedRange.startsWith("bytes " + start + "-")))
            throw new IOException("Mismatched byte range");
          if (status == 200 && !"0".equals(start)) throw new IOException("Range unsupported");
        }
        Map<String, String> headers = new HashMap<>();
        for (String key : new String[]{"Content-Length", "Content-Range", "Accept-Ranges"}) {
          String val = http.getHeaderField(key);
          if (val != null) headers.put(key, val);
        }
        headers.put("Cache-Control", "no-store");
        headers.put("X-Avren-Kbps", String.valueOf(source.rate));
        headers.put("X-Avren-Source", source.provider);
        InputStream body = new AudioBody(http, source.agent);
        WebResourceResponse response = new WebResourceResponse(mime, null, status,
          status == 206 ? "Partial Content" : "OK", headers, body);
        returned = true;
        return response;
      } finally { if (!returned) http.disconnect(); }
    }
    throw new IOException();
  }
}
