package app.avren.music;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;
import java.net.URI;
import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public class MainActivity extends Activity {
  private WebView player;
  private static final String OFFLINE = "https://offline.avren.invalid";
  private String server;
  private String shared = "";

  private void readShare(Intent intent){
    if(intent==null || !Intent.ACTION_SEND.equals(intent.getAction()))return;
    String text=intent.getStringExtra(Intent.EXTRA_TEXT);
    if(text==null || text.length()>4096)return;
    java.util.regex.Matcher url=java.util.regex.Pattern.compile("https://(?:open\\.spotify\\.com|(?:music\\.|www\\.|m\\.)?youtube\\.com|youtu\\.be)/[^\\s]+").matcher(text);
    if(url.find())shared="#import?link="+Uri.encode(url.group());
    else if(text.startsWith(server+"/#share-") && text.substring(server.length()+1).matches("#share-[a-zA-Z0-9_-]{43}"))
      shared=text.substring(server.length()+1);
  }

  @Override protected void onNewIntent(Intent intent){
    super.onNewIntent(intent);
    readShare(intent);
    if(player!=null && !shared.isEmpty()){
      player.loadUrl(server+"/"+shared);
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
    server = getPreferences(MODE_PRIVATE).getString("server", OFFLINE);
    if(state==null)readShare(getIntent());
    connect();
  }

  private void configure(){
    EditText address = new EditText(this);
    address.setHint("https://music.example.com");
    address.setSingleLine(true);
    if(!OFFLINE.equals(server)) address.setText(server);
    AlertDialog setup = new AlertDialog.Builder(this).setTitle("Connect to Avren")
        .setMessage("Use the same trusted HTTPS server as your other devices for music, sign-in and sync. Each server has its own local storage.")
        .setView(address).setPositiveButton("Connect",null).setNegativeButton("Cancel",(d,i)->{if(player==null)finish();})
        .setCancelable(false).show();
    setup.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
      try {
        URI uri = new URI(address.getText().toString().trim());
        boolean loop = "http".equals(uri.getScheme()) && ("localhost".equals(uri.getHost())||"127.0.0.1".equals(uri.getHost()));
        if((!"https".equals(uri.getScheme()) && !loop)||uri.getHost()==null||uri.getUserInfo()!=null
           ||uri.getQuery()!=null||uri.getFragment()!=null||!uri.getPath().matches("/?")) throw new IllegalArgumentException();
        server=uri.getScheme()+"://"+uri.getRawAuthority();
        getPreferences(MODE_PRIVATE).edit().putString("server",server).apply();
        setup.dismiss();
        connect();
      } catch(Exception e) { address.setError("Use an HTTPS origin without a path."); }
    });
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
      new ByteArrayInputStream("{\"error\":\"Connect an Avren server in Settings.\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
  }
  private WebResourceResponse asset(String path){
    if(path==null || !path.matches("/[a-zA-Z0-9_./~-]*") || path.contains(".."))return unavailable();
    if(path.endsWith("/"))path+="index.html";
    try{
      InputStream data=getAssets().open(path.substring(1));
      String policy="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com https://lh3.googleusercontent.com https://yt3.googleusercontent.com https://yt3.ggpht.com; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'";
      return new WebResourceResponse(contentType(path),null,200,"OK",Collections.singletonMap("Content-Security-Policy",policy),data);
    }catch(java.io.IOException missing){return unavailable();}
  }
  private void connect(){
    if(player!=null)player.destroy();
    player = new WebView(this);
    WebSettings s=player.getSettings();
    final String origin=server;
    s.setUserAgentString(s.getUserAgentString()+" AvrenLocal/1");
    s.setJavaScriptEnabled(true);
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
          if(path!=null && path.startsWith("/api/") && !request.isForMainFrame())
            return OFFLINE.equals(origin)?unavailable():null;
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
          if("/__avren/connect".equals(dest.getPath())){configure();return true;}
          if("/__avren/share".equals(dest.getPath()) && req.hasGesture()){
            String link=dest.getQueryParameter("url");
            if(link!=null && (link.matches("https://youtu[.]be/[a-zA-Z0-9_-]{11}") ||
              (link.startsWith(origin+"/#share-") && link.substring(origin.length()+1).matches("#share-[a-zA-Z0-9_-]{43}")))){
              Intent send=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,link);
              startActivity(Intent.createChooser(send,"Share music"));
            }
            return true;
          }
          return !"/".equals(dest.getPath()) && !"/chat/".equals(dest.getPath());
        }
        if("https".equals(dest.getScheme()) && req.hasGesture()){
          try{startActivity(new Intent(Intent.ACTION_VIEW,dest));}catch(Exception ignored){}
        }
        return true;
      }
      @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError error){
        if(request.isForMainFrame())configure();
      }
    });
    player.setOnApplyWindowInsetsListener((v,insets)->{
      v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
      return insets.consumeSystemWindowInsets();
    });
    setContentView(player);
    player.loadUrl(server+"/"+shared);
    shared="";
  }
  @Override public void onBackPressed(){
    if(player!=null && player.canGoBack())player.goBack();
    else new AlertDialog.Builder(this).setTitle("Avren").setPositiveButton("Change server",(d,i)->configure())
        .setNegativeButton("Exit",(d,i)->finish()).show();
  }
  @Override public void onPause(){if(player!=null) player.onPause();super.onPause();}
  @Override public void onResume(){super.onResume();if(player!=null)player.onResume();}
  @Override public void onDestroy(){if(player!=null)player.destroy();super.onDestroy();}
}
