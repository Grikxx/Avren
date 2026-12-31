package app.avren.music;

import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

// Only allow fixed metadata endpoints. WebView does not expose POST bodies to shouldInterceptRequest.
final class MetaProxy {
  static WebResourceResponse handle(String path, String query) {
    if (path == null) return json(404, "Not Found", "{\"error\":\"Not found\"}");
    String target = null;
    String body = null;
    String q = query == null ? "" : query;
    if ("/__avren/meta/saavn".equals(path)) {
      target = "https://www.jiosaavn.com/api.php" + (q.isEmpty() ? "" : "?" + q);
    } else if ("/__avren/meta/itunes".equals(path)) {
      target = "https://itunes.apple.com/search" + (q.isEmpty() ? "" : "?" + q);
    } else if ("/__avren/meta/lyrics".equals(path)) {
      target = "https://lrclib.net/api/search?" + q;
    } else if ("/__avren/meta/audius".equals(path)) {
      target = "https://api.audius.co/v1/tracks/search?" + q;
    } else if (path.matches("/__avren/meta/track/[a-zA-Z0-9]{22}")) {
      target = "https://open.spotify.com/embed/track/" + path.substring(path.lastIndexOf('/') + 1);
    } else if (path.matches("/__avren/meta/youtube/info/[a-zA-Z0-9_-]{11}")) {
      target = "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D" + path.substring(path.lastIndexOf('/') + 1);
    } else if (path.matches("/__avren/meta/segments/[a-zA-Z0-9_-]{11}")) {
      target = "https://sponsor.ajay.app/api/skipSegments?videoID=" + path.substring(path.lastIndexOf('/') + 1) + "&categories=%5B%22music_offtopic%22%5D";
    } else if (path.matches("/__avren/meta/youtube/(browse|search|next)")) {
      body = Uri.parse("https://localhost/?" + q).getQueryParameter("body");
      if (body == null || body.length() > 16000) return json(400, "Bad Request", "{}");
      target = "https://www.youtube.com/youtubei/v1/" + path.substring(path.lastIndexOf('/') + 1) + "?prettyPrint=false";
    } else if (path.startsWith("/__avren/meta/deezer/")) {
      String sub = path.substring("/__avren/meta/deezer/".length());
      if (sub.matches("(?:search|search/artist|search/album|album/[0-9]+(?:/tracks)?|artist/[0-9]+(?:/top|/albums|/related)?)")) {
        target = "https://api.deezer.com/" + sub + (q.isEmpty() ? "" : "?" + q);
      }
    }
    if (target == null) return json(403, "Forbidden", "{\"error\":\"Disallowed metadata path\"}");

    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(target).openConnection();
      conn.setRequestMethod(body == null ? "GET" : "POST");
      conn.setConnectTimeout(4000);
      conn.setReadTimeout(body == null ? 5000 : 12000);
      conn.setInstanceFollowRedirects(false);
      conn.setRequestProperty("User-Agent", "/__avren/meta/lyrics".equals(path)
          ? "Avren (https://github.com/Grikxx/Avren)" : "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
      if (body != null) {
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Origin", "https://www.youtube.com");
        try (OutputStream out = conn.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
      }
      int code = conn.getResponseCode();
      InputStream in = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
      byte[] bytes = readAll(in, body != null ? 12_000_000 : 2_000_000);
      Map<String, String> headers = new HashMap<>();
      headers.put("Cache-Control", "private, max-age=120");
      return new WebResourceResponse(
          path.startsWith("/__avren/meta/track/") ? "text/plain" : "application/json",
          "UTF-8",
          code >= 200 && code < 600 ? code : 502,
          code == 200 ? "OK" : "Upstream",
          headers,
          new ByteArrayInputStream(bytes));
    } catch (Throwable t) {
      return json(502, "Bad Gateway", "{\"error\":\"Metadata unavailable\"}");
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  static byte[] readAll(InputStream in, int max) throws Exception {
    if (in == null) return new byte[0];
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int n;
    int total = 0;
    while ((n = in.read(buf)) != -1) {
      total += n;
      if (total > max) throw new java.io.IOException("Metadata too large");
      out.write(buf, 0, n);
    }
    return out.toByteArray();
  }

  private static WebResourceResponse json(int code, String reason, String body) {
    Map<String, String> headers = new HashMap<>();
    headers.put("Cache-Control", "no-store");
    return new WebResourceResponse(
        "application/json",
        "UTF-8",
        code,
        reason,
        headers,
        new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }
}
