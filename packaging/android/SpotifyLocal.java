package app.avren.music;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.json.JSONTokener;

final class SpotifyLocal {
  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static final String DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

  // WebView's page-finished callback runs after the first playlist response.
  // Install the same reader as Electron before any of the page scripts execute.
  private static WebResourceResponse page(Context context, String target) throws Exception {
    HttpURLConnection connection = (HttpURLConnection) new URL(target).openConnection();
    connection.setInstanceFollowRedirects(false);
    connection.setConnectTimeout(7000);
    connection.setReadTimeout(10000);
    connection.setRequestProperty("User-Agent", DESKTOP);
    connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
    try (InputStream input = connection.getInputStream();
         InputStream script = context.getAssets().open("spotify-preload.cjs")) {
      String html = new String(MetaProxy.readAll(input, 5000000), StandardCharsets.UTF_8);
      String reader = new String(MetaProxy.readAll(script, 100000), StandardCharsets.UTF_8);
      int start = html.indexOf("<head>");
      if (start < 0) throw new IllegalStateException("Spotify page unavailable");
      start += 6;
      String injected = html.substring(0, start) + "<script>" + reader + "</script>" + html.substring(start);
      return new WebResourceResponse("text/html", "UTF-8", new ByteArrayInputStream(injected.getBytes(StandardCharsets.UTF_8)));
    } finally {
      connection.disconnect();
    }
  }

  static WebResourceResponse extract(Context context, String kind, String id) {
    if (!("playlist".equals(kind) || "album".equals(kind)) || !id.matches("[A-Za-z0-9]{22}"))
      return json(400, "{\"error\":\"Invalid Spotify link.\"}");
    String target = "https://open.spotify.com/" + kind + "/" + id;
    CountDownLatch latch = new CountDownLatch(1);
    AtomicReference<String> out = new AtomicReference<>();
    AtomicReference<WebView> ref = new AtomicReference<>();
    MAIN.post(() -> {
      try {
        WebView view = new WebView(context.getApplicationContext());
        ref.set(view);
        WebSettings settings = view.getSettings();
        settings.setUserAgentString(DESKTOP);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setBlockNetworkImage(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        view.layout(0, 0, 1360, 1800);
        view.setWebViewClient(new WebViewClient() {
          @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return r.isForMainFrame() && !target.equals(r.getUrl().toString());
          }
          @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            String host = r.getUrl().getHost();
            if (r.isForMainFrame() && target.equals(r.getUrl().toString())) {
              try { return page(context, target); }
              catch (Exception e) { latch.countDown(); }
            } else if (!r.isForMainFrame() && "https".equals(r.getUrl().getScheme()) && host != null &&
                host.matches("([a-zA-Z0-9-]+\\.)*(spotify\\.com|spotifycdn\\.com|scdn\\.co)")) return null;
            return json(403, "{}");
          }
        });
        view.loadUrl(target);
        MAIN.postDelayed(new Runnable() {
          final StringBuilder body = new StringBuilder();
          @Override public void run() {
            if (latch.getCount() == 0) return;
            // Keep individual WebView messages small for multi-thousand-song lists.
            int pos = body.length();
            view.evaluateJavascript("window.__avrenResult && (window.__avrenJSON ||= JSON.stringify(window.__avrenResult)).slice("
                + pos + "," + (pos + 65536) + ")", value -> {
              if (latch.getCount() == 0) return;
              try {
                if (value != null && value.startsWith("\"")) {
                  String part = (String) new JSONTokener(value).nextValue();
                  body.append(part);
                  if (part.length() < 65536) {
                    out.set(body.toString());
                    latch.countDown();
                    return;
                  }
                }
                MAIN.postDelayed(this, body.length() == 0 ? 350 : 0);
              } catch (Exception e) { latch.countDown(); }
            });
          }
        }, 800);
      } catch (RuntimeException e) { latch.countDown(); }
    });
    try {
      latch.await(125, TimeUnit.SECONDS);
      String body = out.get();
      if (body != null) return json(new JSONObject(body).has("error") ? 502 : 200, body);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    } catch (org.json.JSONException ignored) {
    } finally {
      latch.countDown();
      MAIN.post(() -> {
        WebView view = ref.get();
        if (view != null) { view.stopLoading(); view.destroy(); }
      });
    }
    return json(502, "{\"error\":\"Could not read this public Spotify playlist on this device. Please retry.\"}");
  }

  private static WebResourceResponse json(int code, String body) {
    return new WebResourceResponse("application/json", "UTF-8", code, code == 200 ? "OK" : "Error",
        Collections.singletonMap("Cache-Control", "no-store"),
        new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }
}
