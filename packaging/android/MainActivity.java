package app.avren.music;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;
import java.net.URI;

public class MainActivity extends Activity {
  private WebView player;
  private String server;
  private String shared = "";

  private void readShare(Intent intent){
    if(intent==null || !Intent.ACTION_SEND.equals(intent.getAction()))return;
    String text=intent.getStringExtra(Intent.EXTRA_TEXT);
    if(text==null || text.length()>4096)return;
    java.util.regex.Matcher url=java.util.regex.Pattern.compile("https://(?:open\\.spotify\\.com|(?:music\\.|www\\.|m\\.)?youtube\\.com|youtu\\.be)/[^\\s]+").matcher(text);
    if(url.find())shared="#import?link="+Uri.encode(url.group());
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
    if(state==null)readShare(getIntent());
    server = getPreferences(MODE_PRIVATE).getString("server", null);
    if (server == null) configure(); else connect();
  }

  private void configure(){
    EditText address = new EditText(this);
    address.setHint("https://music.example.com");
    address.setSingleLine(true);
    if(server!=null) address.setText(server);
    AlertDialog setup = new AlertDialog.Builder(this).setTitle("Connect to Avren")
        .setMessage("Use the same trusted HTTPS address as the web player. Press Back at Home to change servers.")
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

  private void connect(){
    if(player!=null)player.destroy();
    player = new WebView(this);
    WebSettings s=player.getSettings();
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
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
        if(!req.isForMainFrame())return false;
        Uri dest=req.getUrl();
        if(server.equals(dest.getScheme()+"://"+dest.getEncodedAuthority())) return false;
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
