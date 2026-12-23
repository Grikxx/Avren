package app.avren.music;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

// On-device Spotify public playlist/album extractor for Android WebView.
// Runs on the user's phone & residential IP: $0 Render bandwidth, 0 MB Render RAM,
// extracts past 100 tracks by scrolling the virtualized grid.
final class SpotifyLocal {
  private static final Handler MAIN = new Handler(Looper.getMainLooper());

  static WebResourceResponse extract(Context context, String kind, String id) {
    if ((!"playlist".equals(kind) && !"album".equals(kind)) || id == null || !id.matches("[A-Za-z0-9]{22}")) {
      return json(400, "Bad Request", "{\"error\":\"Invalid Spotify link.\"}");
    }
    final CountDownLatch latch = new CountDownLatch(1);
    final AtomicReference<String> out = new AtomicReference<>(null);
    final AtomicReference<WebView> ref = new AtomicReference<>(null);

    MAIN.post(() -> {
      try {
        final WebView wv = new WebView(context.getApplicationContext());
        ref.set(wv);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBlockNetworkImage(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, false);
        wv.layout(0, 0, 1360, 1800);

        final String js = "(function(){"
            + "if(window.__avrenSpot)return 'BUSY';"
            + "window.__avrenSpot='RUN';window.__avrenRes='';"
            + "(async function(){"
            + "const sleep=ms=>new Promise(r=>setTimeout(r,ms));"
            + "let grid=null;const t0=Date.now()+20000;"
            + "while(Date.now()<t0){grid=document.querySelector('[data-testid=\"playlist-tracklist\"][aria-rowcount],[data-testid=\"album-tracklist\"][aria-rowcount],[role=\"grid\"][aria-rowcount]');"
            + "if(grid&&grid.querySelector('[data-testid=\"tracklist-row\"]'))break;await sleep(300);}"
            + "if(!grid){window.__avrenRes=JSON.stringify({error:'Spotify track list did not load.'});window.__avrenSpot='DONE';return;}"
            + "const h1=document.querySelector('h1');"
            + "const name=(h1&&h1.textContent||document.title||'Spotify').replace(/\\s*[|-]\\s*Spotify.*$/i,'').trim().slice(0,50);"
            + "const rc=Number(grid.getAttribute('aria-rowcount'))||0;const total=rc>1?rc-1:0;"
            + "const map=new Map();let last=0,lastAt=Date.now(),stall=0,end=Date.now()+75000;"
            + "while(Date.now()<end&&(!total||map.size<total)){"
            + "const rows=Array.from(grid.querySelectorAll('[data-testid=\"tracklist-row\"]'));"
            + "for(const row of rows){"
            + "const ri=row.closest('[aria-rowindex]');const k=ri?Number(ri.getAttribute('aria-rowindex'))-1:map.size+1;"
            + "const tl=row.querySelector('a[href^=\"/track/\"]');const title=tl&&tl.textContent?tl.textContent.trim():'';"
            + "const artist=Array.from(row.querySelectorAll('a[href^=\"/artist/\"]')).map(a=>a.textContent.trim()).filter(Boolean).join(', ');"
            + "const gc=row.querySelector('[role=\"gridcell\"]:last-child');const time=gc&&gc.textContent?gc.textContent.trim():'';"
            + "const m=tl&&tl.getAttribute('href')?tl.getAttribute('href').match(/\\/track\\/([A-Za-z0-9]{22})/):null;"
            + "if(title&&artist&&!map.has(k))map.set(k,{i:k,title:title.slice(0,150),artist:artist.slice(0,100),time,st:m?m[1]:undefined});"
            + "}"
            + "if(rows.length)rows[rows.length-1].scrollIntoView({block:'center',behavior:'instant'});"
            + "if(stall>0){let n=grid;while(n){if(n.scrollHeight>n.clientHeight+20)n.scrollTop+=Math.max(450,n.clientHeight*0.85);n=n.parentElement;}window.scrollBy(0,900);}"
            + "if(map.size>last){last=map.size;lastAt=Date.now();stall=0;}else stall++;"
            + "if(Date.now()-lastAt>11000&&map.size>0)break;"
            + "await sleep(stall>2?340:180);"
            + "}"
            + "const arr=Array.from(map.values()).sort((a,b)=>a.i-b.i);"
            + "if(!arr.length){window.__avrenRes=JSON.stringify({error:'No public songs found.'});window.__avrenSpot='DONE';return;}"
            + "const credits=arr.map(x=>({title:x.title,artist:x.artist,duration:/^\\d+(:[0-5]\\d){1,2}$/.test(x.time)?x.time.split(':').reduce((s,n)=>s*60+Number(n),0):0,...(x.st?{spotifyTrack:x.st}:{})}));"
            + "window.__avrenRes=JSON.stringify({source:'spotify:" + kind + ":" + id + "',name,credits,missing:[],duplicates:0,truncated:false});"
            + "window.__avrenSpot='DONE';"
            + "})();return 'OK';})()";

        final Runnable[] poll = new Runnable[1];
        final long deadline = System.currentTimeMillis() + 90_000L;
        poll[0] = () -> {
          if (latch.getCount() == 0) return;
          if (System.currentTimeMillis() > deadline) {
            out.set("{\"error\":\"Spotify local import timed out.\"}");
            latch.countDown();
            return;
          }
          wv.evaluateJavascript("window.__avrenSpot==='DONE'?window.__avrenRes:''", val -> {
            if (val != null && val.length() > 4 && !"\"\"".equals(val) && !"null".equals(val)) {
              String decoded = unquoteJs(val);
              if (decoded.startsWith("{")) {
                out.set(decoded);
                latch.countDown();
                return;
              }
            }
            MAIN.postDelayed(poll[0], 600);
          });
        };

        wv.setWebViewClient(new WebViewClient() {
          @Override
          public void onPageFinished(WebView view, String url) {
            view.evaluateJavascript(js, null);
            MAIN.postDelayed(poll[0], 900);
          }
        });
        wv.loadUrl("https://open.spotify.com/" + kind + "/" + id);
      } catch (Throwable t) {
        out.set("{\"error\":\"Local Spotify import failed.\"}");
        latch.countDown();
      }
    });

    try {
      latch.await(95, TimeUnit.SECONDS);
    } catch (InterruptedException ignored) {
      Thread.currentThread().interrupt();
    } finally {
      MAIN.post(() -> {
        WebView wv = ref.get();
        if (wv != null) {
          wv.stopLoading();
          wv.destroy();
        }
      });
    }
    String body = out.get();
    if (body == null || body.contains("\"error\":")) {
      return json(502, "Bad Gateway", body != null ? body : "{\"error\":\"Spotify import unavailable.\"}");
    }
    return json(200, "OK", body);
  }

  private static String unquoteJs(String s) {
    if (s == null || s.length() < 2 || s.charAt(0) != '"' || s.charAt(s.length() - 1) != '"') return s == null ? "" : s;
    StringBuilder b = new StringBuilder(s.length());
    for (int i = 1; i < s.length() - 1; i++) {
      char c = s.charAt(i);
      if (c == '\\' && i + 1 < s.length() - 1) {
        char n = s.charAt(++i);
        if (n == '"') b.append('"');
        else if (n == '\\') b.append('\\');
        else if (n == 'n') b.append('\n');
        else if (n == 'r') b.append('\r');
        else if (n == 't') b.append('\t');
        else if (n == '/') b.append('/');
        else if (n == 'u' && i + 4 < s.length() - 1) {
          try {
            b.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16));
            i += 4;
          } catch (NumberFormatException e) {
            b.append(n);
          }
        } else b.append(n);
      } else {
        b.append(c);
      }
    }
    return b.toString();
  }

  private static WebResourceResponse json(int code, String reason, String body) {
    return new WebResourceResponse(
        "application/json",
        "UTF-8",
        code,
        reason,
        Collections.singletonMap("Cache-Control", "no-store"),
        new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }
}
