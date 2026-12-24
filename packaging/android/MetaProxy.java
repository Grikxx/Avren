package app.avren.music;

import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

// Strict-allowlist on-device metadata proxy for JioSaavn, Apple Music/iTunes, and Deezer.
// Runs directly on the user's phone -> 0ms Render hop, $0 Render bandwidth.
final class MetaProxy {
  static WebResourceResponse handle(String path, String query) {
    if (path == null) return json(404, "Not Found", "{\"error\":\"Not found\"}");
    String target = null;
    String q = query == null ? "" : query;
    if ("/__avren/meta/saavn".equals(path)) {
      target = "https://www.jiosaavn.com/api.php" + (q.isEmpty() ? "" : "?" + q);
    } else if ("/__avren/meta/itunes".equals(path)) {
      target = "https://itunes.apple.com/search" + (q.isEmpty() ? "" : "?" + q);
    } else if (path.startsWith("/__avren/meta/deezer/")) {
      String sub = path.substring("/__avren/meta/deezer/".length());
      if (sub.matches("(?:search|search/artist|search/album|artist/[0-9]+(?:/top|/albums|/related)?)")) {
        target = "https://api.deezer.com/" + sub + (q.isEmpty() ? "" : "?" + q);
      }
    }
    if (target == null) return json(403, "Forbidden", "{\"error\":\"Disallowed metadata path\"}");

    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(target).openConnection();
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(4000);
      conn.setReadTimeout(5000);
      conn.setInstanceFollowRedirects(false);
      conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
      int code = conn.getResponseCode();
      InputStream in = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
      byte[] bytes = readAll(in, 2_000_000);
      Map<String, String> headers = new HashMap<>();
      headers.put("Cache-Control", "private, max-age=120");
      return new WebResourceResponse(
          "application/json",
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

  private static byte[] readAll(InputStream in, int max) throws Exception {
    if (in == null) return new byte[0];
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int n;
    int total = 0;
    while ((n = in.read(buf)) != -1) {
      total += n;
      if (total > max) break;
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
