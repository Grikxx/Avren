package app.avren.music;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.ViewGroup;
import android.graphics.Color;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;

public class MainActivity extends Activity {
  private WebView player;
  private PlayerHost host;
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
  void showShare(){
    if(host.loaded && !shared.isEmpty()){
      player.evaluateJavascript("location.hash=" + org.json.JSONObject.quote(shared),null);
      shared="";
    }
  }
  ValueCallback<Uri[]> pendingFile;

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
    if (Build.VERSION.SDK_INT >= 33)
      getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
          android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
    if(state==null)readShare(getIntent());
    host = PlaybackService.retained();
    boolean fresh = host == null;
    if (fresh) host = new PlayerHost(this);
    else host.attach(this);
    player = host.player;
    if (player.getParent() instanceof ViewGroup)
      ((ViewGroup) player.getParent()).removeView(player);
    layoutPlayer();
    if (fresh) host.openPlayer();
    else showShare();
  }

  // The WebView draws both bar backgrounds. Only the keyboard and side
  // cutouts shrink the viewport, so a visible keyboard needs no extra gap.
  private int topInsetPx, bottomInsetPx;
  private void applyInsets() {
    if (player == null || !host.loaded) return;
    float density = getResources().getDisplayMetrics().density;
    int top = Math.round(topInsetPx / density);
    int bottom = Math.round(bottomInsetPx / density);
    player.evaluateJavascript(
      "document.documentElement.style.setProperty('--sat','" + top + "px');" +
      "document.documentElement.style.setProperty('--sab','" + bottom + "px')", null);
  }
  void onPlayerLoaded() {
    applyInsets();
    showShare();
  }
  void setBarIcons(boolean lightBackground) {
    if (Build.VERSION.SDK_INT >= 30) {
      WindowInsetsController controller = getWindow().getInsetsController();
      int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
          | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
      if (controller != null) controller.setSystemBarsAppearance(lightBackground ? mask : 0, mask);
    } else {
      int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
      if (lightBackground) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
      getWindow().getDecorView().setSystemUiVisibility(flags);
    }
  }
  private void layoutPlayer() {
    FrameLayout frame = new FrameLayout(this);
    frame.setBackgroundColor(Color.rgb(13,13,15));
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    getWindow().setNavigationBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= 28) getWindow().setNavigationBarDividerColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
    if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
    frame.setOnApplyWindowInsetsListener((v, insets) -> {
      if (Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
            | WindowInsets.Type.displayCutout());
        int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
        topInsetPx = safe.top;
        bottomInsetPx = Math.max(0, safe.bottom - keyboard);
        v.setPadding(safe.left, 0, safe.right, keyboard);
      } else {
        int bottom = insets.getSystemWindowInsetBottom();
        int keyboard = bottom > insets.getStableInsetBottom() ? bottom : 0;
        topInsetPx = insets.getSystemWindowInsetTop();
        bottomInsetPx = bottom - keyboard;
        v.setPadding(insets.getSystemWindowInsetLeft(), 0, insets.getSystemWindowInsetRight(), keyboard);
      }
      applyInsets();
      return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : insets.consumeSystemWindowInsets();
    });
    frame.addView(player, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    setContentView(frame);
    setBarIcons(host.lightBackground);
    frame.requestApplyInsets();
  }

  @Override public void onBackPressed(){ handleBack(); }
  private void handleBack(){
    if(player==null || !host.loaded){moveTaskToBack(true);return;}
    player.evaluateJavascript(
      "window.dispatchEvent(new Event('avren-back',{cancelable:true}))", unhandled -> {
        if(isFinishing() || isDestroyed() || "false".equals(unhandled))return;
        if(player.canGoBack())player.goBack();
        else moveTaskToBack(true);
      });
  }
  @Override protected void onStop(){
    // onPause() on the WebView can suspend the active audio context.
    super.onStop();
    new Thread(() -> CookieManager.getInstance().flush(), "avren-cookies").start();
  }
  @Override public void onDestroy(){
    if (pendingFile != null) pendingFile.onReceiveValue(null);
    if (host != null) host.detach(this);
    super.onDestroy();
  }
}
