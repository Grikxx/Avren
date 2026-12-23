package app.avren.music;

import android.app.Activity;
import android.os.Build;
import android.view.WindowInsets;
import android.view.ViewGroup;
import android.graphics.Color;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayOutputStream;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;

import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public class MainActivity extends Activity {
  private WebView player;
  private DeviceAudio audio;
  private static final String POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com https://lh3.googleusercontent.com https://yt3.googleusercontent.com https://yt3.ggpht.com; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'";
  private boolean loaded;
  private String shared = "";

  private void readShare(Intent intent){
    if(intent==null || !Intent.ACTION_SEND.equals(intent.getAction()))return;
    String text=intent.getStringExtra(Intent.EXTRA_TEXT);
    if(text==null || text.length()>4096)return;
    java.util.regex.Matcher url=java.util.regex.Pattern.compile("https://(?:open\\.spotify\\.com|(?:music\\.|www\\.|m\\.)?youtube\\.com|youtu\\.be)/[^\\s]+").matcher(text);
    if(url.find())shared="#import?link="+Uri.encode(url.group());
    else if(text.startsWith(Hosts.WEB+"/#share-") && text.substring(Hosts.WEB.length()+1).matches("#share-[a-zA-Z0-9_-]{43}"))
      shared=text.substring(Hosts.WEB.length()+1);
  }

  @Override protected void onNewIntent(Intent intent){
    super.onNewIntent(intent);
    readShare(intent);
    showShare();
  }
  private void showShare(){
    if(loaded && !shared.isEmpty()){
      player.evaluateJavascript("location.hash=" + org.json.JSONObject.quote(shared),null);
      shared="";
    }
  }
  private ValueCallback<Uri[]> pendingFile;

  @Override protected void onActivityResult(int request,int result,Intent data){
    super.onActivityResult(request,result,data);
    if(request!=12 || pendingFile==null)return;
    Uri[] selected=null;
    if(result==RESULT_OK && data!=null){
      if(data.getClipData()!=null){
        int count=data.getClipData().getItemCount();
        selected=new Uri[count];
        for(int i=0;i<count;i++)selected[i]=data.getClipData().getItemAt(i).getUri();
      }else if(data.getData()!=null)selected=new Uri[]{data.getData()};
    }
    if(selected!=null) for(Uri file:selected){
      if(file==null || !"content".equals(file.getScheme())){selected=null;break;}
    }
    pendingFile.onReceiveValue(selected);
    pendingFile=null;
  }

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    if(state==null)readShare(getIntent());
    connect();
  }

  // The container consumes system bars and cutouts before WebView lays out.
  // With an open keyboard Android reports its full height, including the bar.
  private void layoutPlayer() {
    FrameLayout frame = new FrameLayout(this);
    frame.setBackgroundColor(Color.rgb(13,13,15));
    if (Build.VERSION.SDK_INT >= 30) {
      getWindow().setDecorFitsSystemWindows(false);
      frame.setOnApplyWindowInsetsListener((v, insets) -> {
        android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
            | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
        return WindowInsets.CONSUMED;
      });
    } else {
      // API 26–29 use the window's normal decor fitting and adjustResize.
      frame.setFitsSystemWindows(true);
    }
    frame.addView(player, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    setContentView(frame);
    frame.requestApplyInsets();
  }

  private void openPlayer() {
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
      Toast.makeText(this, "Player files are missing. Reinstall Avren.", Toast.LENGTH_LONG).show();
      finish();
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
    audio = new DeviceAudio(this);
    player = new WebView(this);
    WebSettings s=player.getSettings();
    final String origin=Hosts.API;
    s.setUserAgentString(s.getUserAgentString()+" AvrenLocal/2");
    player.setBackgroundColor(Color.rgb(13,13,15));
    s.setJavaScriptEnabled(true);
    CookieManager.getInstance().setAcceptThirdPartyCookies(player, false);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setMediaPlaybackRequiresUserGesture(true);
    player.setWebChromeClient(new WebChromeClient(){
      @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams options){
        if(pendingFile!=null)return false;
        java.util.List<String> types=java.util.Arrays.asList(options.getAcceptTypes());
        boolean audio=types.contains("audio/*");
        boolean text=types.contains("text/plain")||types.contains(".lrc")||types.contains(".csv")||types.contains("text/csv");
        Intent picker=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(audio?"audio/*":text?"*/*":"application/json").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,audio);
        if(text)picker.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"text/plain","text/csv","application/json","application/octet-stream","application/x-lrc"});
        try{startActivityForResult(picker,12);pendingFile=callback;return true;}
        catch(android.content.ActivityNotFoundException e){return false;}
      }
    });
    player.setWebViewClient(new WebViewClient(){
      @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
        Uri uri=request.getUrl();
        if(origin.equals(uri.getScheme()+"://"+uri.getEncodedAuthority())){
          String path=uri.getPath();
          if(!request.isForMainFrame() && path!=null && path.matches("/__avren/(audio|quality)/[a-zA-Z0-9_-]{11}"))
            return audio.serve(request);
          if(path!=null && path.startsWith("/api/") && !request.isForMainFrame())
            return null;
          return asset(path);
        }
        if(!request.isForMainFrame() && "https".equals(uri.getScheme()) &&
            java.util.Arrays.asList("i.ytimg.com","lh3.googleusercontent.com","yt3.googleusercontent.com","yt3.ggpht.com").contains(uri.getHost()))return null;
        return unavailable();
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
        if(!req.isForMainFrame())return false;
        Uri dest=req.getUrl();
        if(origin.equals(dest.getScheme()+"://"+dest.getEncodedAuthority())){
          if("/__avren/share".equals(dest.getPath()) && req.hasGesture()){
            String link=dest.getQueryParameter("url");
            if(link!=null && (link.matches("https://youtu[.]be/[a-zA-Z0-9_-]{11}") ||
              (link.startsWith(Hosts.WEB+"/#share-") && link.substring(Hosts.WEB.length()+1).matches("#share-[a-zA-Z0-9_-]{43}")))){
              Intent send=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,link);
              startActivity(Intent.createChooser(send,"Share music"));
            }
            return true;
          }
          return true;
        }
        if("https".equals(dest.getScheme()) && req.hasGesture()
            && ("www.youtube.com".equals(dest.getHost()) || "policies.google.com".equals(dest.getHost()))){
          try{startActivity(new Intent(Intent.ACTION_VIEW,dest));}catch(Exception ignored){}
        }
        return true;
      }
      @Override public void onPageFinished(WebView view, String url) {
        loaded = true;
        showShare();
      }
    });
    layoutPlayer();
    openPlayer();
  }
  @Override public void onBackPressed(){
    if(player!=null && player.canGoBack())player.goBack();
    else moveTaskToBack(true);
  }
  @Override public void onPause(){
    CookieManager.getInstance().flush();
    if(player!=null)player.onPause();
    super.onPause();
  }
  @Override public void onResume(){super.onResume();if(player!=null)player.onResume();}
  @Override public void onDestroy(){if(player!=null)player.destroy();if(audio!=null)audio.close();super.onDestroy();}
}
