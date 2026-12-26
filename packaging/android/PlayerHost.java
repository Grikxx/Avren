package app.avren.music;

import android.app.Activity;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.webkit.*;
import android.widget.Toast;
import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

// The foreground service retains just the player if Android discards the UI.
// A recreated Activity reattaches to the same queue, audio elements and cookie jar.
final class PlayerHost {
  final WebView player;
  private final DeviceAudio audio;
  private final NativePlayer nativePlayer;
  private final MutableContextWrapper context;
  private MainActivity activity;
  private boolean closed;
  private long revision;
  private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
  boolean loaded;

  PlayerHost(MainActivity owner) {
    context = new MutableContextWrapper(owner);
    activity = owner;
    audio = new DeviceAudio(context);
    player = new WebView(context);
    nativePlayer = new NativePlayer(context, audio, player);
    player.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
    connect();
  }
  void attach(MainActivity owner) {
    context.setBaseContext(owner);
    activity = owner;
  }
  void detach(MainActivity owner) {
    if (owner != activity) return;
    if (player.getParent() instanceof android.view.ViewGroup)
      ((android.view.ViewGroup) player.getParent()).removeView(player);
    activity = null;
    context.setBaseContext(owner.getApplicationContext());
    closeIfUnused();
  }
  void closeIfUnused() {
    if (closed || activity != null || PlaybackService.retained() == this) return;
    closed = true;
    nativePlayer.destroy();
    player.destroy();
    audio.close();
  }
  private AssetManager getAssets() { return context.getAssets(); }
  private void sync(String encoded) {
    if (closed || encoded == null || encoded.length() > 8192) return;
    try {
      org.json.JSONObject state = new org.json.JSONObject(Uri.decode(encoded));
      long version = state.getLong("revision");
      if (version <= revision) return;
      revision = version;
      PlaybackService.update(context, this, state);
    } catch (org.json.JSONException ignored) {}
  }
  private static final String POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com https://lh3.googleusercontent.com https://yt3.googleusercontent.com https://yt3.ggpht.com https://c.saavncdn.com https://c.sop.saavncdn.com https://cdn-images.dzcdn.net https://e-cdns-images.dzcdn.net https://is1-ssl.mzstatic.com; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'";
  void openPlayer() {
    // Read the entry document directly from the APK. The base origin lets
    // same-origin fetch, EventSource and audio use the API's HttpOnly cookie.
    try (InputStream input = getAssets().open("index.html");
         ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
      byte[] chunk = new byte[8192];
      int n;
      while ((n = input.read(chunk)) != -1) buffer.write(chunk,0,n);
      String html = new String(buffer.toByteArray(), StandardCharsets.UTF_8)
        .replace("<head>", "<head><meta http-equiv='Content-Security-Policy' content=\"" + POLICY + "\">");
      player.loadDataWithBaseURL(Hosts.API + "/", html, "text/html", "UTF-8", Hosts.API + "/");
    } catch (java.io.IOException error) {
      Toast.makeText(context, "Player files are missing. Reinstall Avren.", Toast.LENGTH_LONG).show();
      if (activity != null) activity.finish();
    }
  }

  private static String contentType(String path){
    if(path.endsWith(".html"))return "text/html";
    if(path.endsWith(".js"))return "text/javascript";
    if(path.endsWith(".css"))return "text/css";
    if(path.endsWith(".woff2"))return "font/woff2";
    if(path.endsWith(".svg"))return "image/svg+xml";
    if(path.endsWith(".png"))return "image/png";
    if(path.endsWith(".jpg"))return "image/jpeg";
    if(path.endsWith(".ico"))return "image/x-icon";
    if(path.endsWith(".webmanifest"))return "application/manifest+json";
    return "text/plain";
  }
  private WebResourceResponse unavailable(){
    return new WebResourceResponse("application/json","UTF-8",503,"Unavailable",Collections.emptyMap(),
      new ByteArrayInputStream("{\"error\":\"Player resource unavailable.\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
  }
  private WebResourceResponse asset(String path){
    if(path==null || !path.matches("/[a-zA-Z0-9_./~-]*") || path.contains(".."))return unavailable();
    if(path.endsWith("/"))path+="index.html";
    try{
      InputStream data=getAssets().open(path.substring(1));
      return new WebResourceResponse(contentType(path),null,200,"OK",Collections.singletonMap("Content-Security-Policy",POLICY),data);
    }catch(java.io.IOException missing){return unavailable();}
  }
  private void connect(){
    WebSettings s=player.getSettings();
    final String origin=Hosts.API;
    s.setUserAgentString(s.getUserAgentString()+" AvrenLocal/2 AvrenPlayback/1 AvrenNative/1");
    player.setBackgroundColor(Color.rgb(13,13,15));
    s.setJavaScriptEnabled(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(player, false);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    // The user starts a queue. Subsequent tracks can start on the preloaded
    // element even after the original tap's transient activation has expired.
    s.setMediaPlaybackRequiresUserGesture(false);
    player.setWebChromeClient(new WebChromeClient(){
      @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams options){
        if(activity==null || activity.pendingFile!=null)return false;
        java.util.List<String> types=java.util.Arrays.asList(options.getAcceptTypes());
        boolean audio=types.contains("audio/*");
        boolean text=types.contains("text/plain")||types.contains(".lrc")||types.contains(".csv")||types.contains("text/csv");
        Intent picker=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(audio?"audio/*":text?"*/*":"application/json").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,audio);
        if(text)picker.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"text/plain","text/csv","application/json","application/octet-stream","application/x-lrc"});
        try{activity.startActivityForResult(picker,12);activity.pendingFile=callback;return true;}
        catch(android.content.ActivityNotFoundException e){return false;}
      }
    });
    player.setWebViewClient(new WebViewClient(){
      @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail details) {
        PlaybackService.release(PlayerHost.this);
        if (activity != null) activity.recreate();
        return true;
      }
      @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
        Uri uri=request.getUrl();
        if(origin.equals(uri.getScheme()+"://"+uri.getEncodedAuthority())){
          String path=uri.getPath();
          if ("/__avren/session".equals(path) && !request.isForMainFrame()) {
            for (java.util.Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
              if ("X-Avren-Session".equalsIgnoreCase(header.getKey())) {
                main.post(() -> sync(header.getValue()));
                break;
              }
            }
            return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
          }
          if ("/__avren/native".equals(path) && !request.isForMainFrame()) {
            String cookie = CookieManager.getInstance().getCookie(origin + "/");
            if (cookie == null || !cookie.contains("__Host-avren=")) {
              return new WebResourceResponse("text/plain", "UTF-8", 401, "Unauthorized", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
            for (java.util.Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
              if ("X-Avren-Native".equalsIgnoreCase(header.getKey())) {
                nativePlayer.handle(header.getValue());
                break;
              }
            }
            return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
          }
          if(!request.isForMainFrame() && path!=null && path.matches("/__avren/(audio|quality)/[a-zA-Z0-9_-]{11}"))
            return audio.serve(request);
          if(!request.isForMainFrame() && path!=null && path.startsWith("/__avren/meta/")){
            return MetaProxy.handle(path, uri.getEncodedQuery());
          }
          if(!request.isForMainFrame() && path!=null && path.matches("/__avren/spotify/(playlist|album)/[A-Za-z0-9]{22}")){
            String[] parts = path.split("/");
            return SpotifyLocal.extract(context, parts[3], parts[4]);
          }
          if(path!=null && (path.startsWith("/api/") || "/hi".equals(path)) && !request.isForMainFrame())
            return null;
          return asset(path);
        }
        if(!request.isForMainFrame() && "https".equals(uri.getScheme()) &&
            java.util.Arrays.asList(
              "i.ytimg.com",
              "lh3.googleusercontent.com",
              "yt3.googleusercontent.com",
              "yt3.ggpht.com",
              "c.saavncdn.com",
              "c.sop.saavncdn.com",
              "cdn-images.dzcdn.net",
              "e-cdns-images.dzcdn.net",
              "is1-ssl.mzstatic.com"
            ).contains(uri.getHost()))return null;
        return unavailable();
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
        if(!req.isForMainFrame())return false;
        if(activity==null)return true;
        Uri dest=req.getUrl();
        if(origin.equals(dest.getScheme()+"://"+dest.getEncodedAuthority())){
          if("/__avren/share".equals(dest.getPath()) && req.hasGesture()){
            String link=dest.getQueryParameter("url");
            if(link!=null && (link.matches("https://youtu[.]be/[a-zA-Z0-9_-]{11}") ||
              (link.startsWith(Hosts.WEB+"/#share-") && link.substring(Hosts.WEB.length()+1).matches("#share-[a-zA-Z0-9_-]{43}")))){
              Intent send=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,link);
              activity.startActivity(Intent.createChooser(send,"Share music"));
            }
            return true;
          }
          return true;
        }
        if("https".equals(dest.getScheme()) && req.hasGesture()
            && ("www.youtube.com".equals(dest.getHost()) || "policies.google.com".equals(dest.getHost()))){
          try{activity.startActivity(new Intent(Intent.ACTION_VIEW,dest));}catch(Exception ignored){}
        }
        return true;
      }
      @Override public void onPageFinished(WebView view, String url) {
        loaded = true;
        if(activity!=null)activity.onPlayerLoaded();
      }
    });
  }
}
