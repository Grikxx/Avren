package app.avren.music;

import android.content.Context;
import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

// Handles only the player's internal audio and quality requests. The page never
// gets a native JS interface, executable path, command arguments or provider URL.
final class DeviceAudio {
  private final Context app;
  private final File bin, runtime;
  private final ExecutorService pool = Executors.newFixedThreadPool(2);
  private final LinkedHashMap<String, Lookup> pending = new LinkedHashMap<>();
  private final LinkedHashMap<String,List<Source>> cache = new LinkedHashMap<>();

  DeviceAudio(Context context) {
    app = context.getApplicationContext();
    bin = new File(app.getApplicationInfo().nativeLibraryDir);
    runtime = new File(app.getNoBackupFilesDir(), "python-0.18.1-2026.12.12-r1");
    // Unpack once while the account screen loads, off the UI thread.
    pool.execute(() -> {
      try { prepare(); } catch (IOException ignored) { /* retry on first play */ }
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
    // An interrupted first boot can persist directory entries before data.
    // Reinstall from signed APK assets when any essential file is empty.
    if (ready.isFile() && program.length() > 0 &&
        new File(lib, "libandroid-support.so").length() > 0 &&
        new File(lib, "libpython3.12.so.1.0").length() > 0 &&
        new File(lib, "libz.so.1").length() > 0) return;
    Files.deleteIfExists(ready.toPath());
    Files.createDirectories(runtime.toPath());
    String root = runtime.getCanonicalPath() + File.separator;
    // The package manager selects the matching native ABI. Only expand the
    // signed, embedded standard library into private application storage.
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
    // ZipInputStream extracts the Unix library aliases as small text files.
    // Restore only links to another library in this same directory.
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
    final int rate;
    final long expires = android.os.SystemClock.elapsedRealtime() + 20*60*1000;
    Source(URL u, String e, int r) { url = u; ext = e; rate = r; }
  }
  private static URL validate(URL u) throws IOException {
    if (!"https".equals(u.getProtocol()) || !u.getHost().endsWith(".googlevideo.com")
        || u.getUserInfo() != null || u.getPort() != -1) throw new IOException();
    return u;
  }
  // Aborting a fetch in WebView doesn't interrupt shouldInterceptRequest.
  // Keep at most two lookups, sharing requests for the same recording. On
  // rapid skips terminate the obsolete process, not just the Future waiting
  // on its blocking stdout read.
  private final class Lookup {
    volatile Process process;
    final Future<List<Source>> result;
    Lookup(String id) {
      result = pool.submit(() -> resolve(id, this));
    }
    void cancel() {
      result.cancel(true);
      Process running = process;
      if (running != null) running.destroyForcibly();
    }
  }
  private List<Source> resolve(String id, Lookup job) throws Exception {
    prepare();
    if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
    ProcessBuilder command = new ProcessBuilder(
      new File(bin, "libpython.so").getAbsolutePath(), "-B", "-s",
      new File(runtime,"yt-dlp").getAbsolutePath(),
      "--ignore-config", "--no-plugin-dirs", "--no-cache-dir", "--no-js-runtimes",
      "--no-remote-components", "--no-warnings", "--no-playlist", "--skip-download",
      "--socket-timeout", "6", "--extractor-retries", "1", "--format", "bestaudio",
      "--print", "%(formats.:.{vcodec,acodec,protocol,ext,abr,tbr,url})j", "--",
      "https://www.youtube.com/watch?v=" + id);
    String home = new File(runtime, "usr").getAbsolutePath();
    Map<String,String> env = command.environment();
    env.put("LD_LIBRARY_PATH",home + "/lib");
    env.put("PYTHONHOME",home);
    env.put("SSL_CERT_FILE",home + "/etc/tls/cert.pem");
    env.put("TMPDIR",app.getCacheDir().getAbsolutePath());
    env.put("HOME",runtime.getAbsolutePath());
    command.directory(runtime);
    command.redirectError(new File("/dev/null"));
    Process child = command.start();
    job.process = child;
    if (Thread.currentThread().isInterrupted()) {
      child.destroyForcibly();
      throw new InterruptedException();
    }
    ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    timer.schedule(() -> child.destroyForcibly(), 14, TimeUnit.SECONDS);
    try (InputStream input = child.getInputStream();
         ByteArrayOutputStream output = new ByteArrayOutputStream()) {
      byte[] data = new byte[8192];
      int size;
      while ((size = input.read(data)) != -1) {
        if (output.size() + size > 2000000) throw new IOException();
        output.write(data,0,size);
      }
      if (child.waitFor() != 0) throw new IOException("Resolver failed");
      JSONArray formats = new JSONArray(new String(output.toByteArray(),StandardCharsets.UTF_8));
      List<Source> sources = new ArrayList<>();
      for(int i=0;i<formats.length();i++) {
        JSONObject f = formats.getJSONObject(i);
        String ext = f.optString("ext");
        int rate = (int)Math.round(f.optDouble("abr",f.optDouble("tbr",0)));
        if (!"https".equals(f.optString("protocol")) || !"none".equals(f.optString("vcodec"))
            || f.isNull("acodec") || "none".equals(f.optString("acodec"))
            || !("m4a".equals(ext) || "webm".equals(ext)) || rate<=0) continue;
        sources.add(new Source(validate(new URL(f.getString("url"))),ext,rate));
      }
      if (sources.isEmpty()) throw new IOException("No audio");
      sources.sort(Comparator.comparingInt(s -> s.rate));
      return sources;
    } finally {
      timer.shutdownNow();
      child.destroyForcibly();
    }
  }

  private List<Source> sources(String id, boolean warm, boolean refresh) throws Exception {
    Lookup job;
    synchronized(cache) {
      if (refresh) cache.remove(id);
      List<Source> hit=cache.get(id);
      if(hit!=null && hit.get(0).expires > android.os.SystemClock.elapsedRealtime()) {
        cache.remove(id);
        cache.put(id, hit);
        return hit;
      }
      job=pending.get(id);
      if(job==null) {
        if(warm && pending.size() >= 2) throw new IOException("Busy");
        if(pending.size() >= 2) {
          String oldest = pending.keySet().iterator().next();
          pending.remove(oldest).cancel();
        }
        job=new Lookup(id);
        pending.put(id,job);
      }
    }
    try {
      List<Source> result=job.result.get(16, TimeUnit.SECONDS);
      synchronized(cache) {
        if (pending.get(id) == job) {
          if(cache.size()>=96)cache.remove(cache.keySet().iterator().next());
          cache.put(id,result);
        }
      }
      return result;
    } finally {
      synchronized(cache) {
        if(pending.remove(id,job) && !job.result.isDone()) job.cancel();
      }
    }
  }
  private static Source choose(List<Source> list,String format) throws IOException {
    Source best=list.get(list.size()-1);
    if(format==null || "auto".equals(format) || "high".equals(format)){
      for(Source source:list) if ("m4a".equals(source.ext)) best=source;
    } else if ("saver".equals(format) || "normal".equals(format)) {
      best=list.get(0);
      if ("normal".equals(format)) for(Source source:list) if(source.rate<=98) best=source;
    } else if("m4a".equals(format)||"webm".equals(format)){
      best=null;
      for(Source source:list)if(source.ext.equals(format))best=source;
      if(best==null)throw new IOException();
    } else if(!"best".equals(format)) throw new IOException();
    return best;
  }
  private static WebResourceResponse json(int status,String body){
    return new WebResourceResponse("application/json","UTF-8",status,status==200?"OK":"Unavailable",
      Collections.singletonMap("Cache-Control","no-store"),new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
  }
  WebResourceResponse serve(WebResourceRequest request){
    Uri uri=request.getUrl();
    String id=uri.getLastPathSegment();
    String cookie=CookieManager.getInstance().getCookie(Hosts.API + "/");
    if(cookie==null || !cookie.contains("__Host-avren=")) return json(401,"{}");
    if(!"GET".equals(request.getMethod()) || id==null || !id.matches("[a-zA-Z0-9_-]{11}"))
      return json(400,"{}");
    try {
      boolean refresh = "1".equals(uri.getQueryParameter("refresh"));
      List<Source> list=sources(id,"1".equals(uri.getQueryParameter("warm")), refresh);
      if(uri.getPath().startsWith("/__avren/quality/")){
        JSONObject rates=new JSONObject();
        for(String key:new String[]{"saver","normal","high","best"}){
          Source item=choose(list,key);
          rates.put(key,new JSONObject().put("ext",item.ext).put("rate",item.rate));
        }
        return json(200,new JSONObject().put("flac",false).put("rates",rates).toString());
      }
      Source item=choose(list,uri.getQueryParameter("format"));
      String range=null;
      for(Map.Entry<String,String> h:request.getRequestHeaders().entrySet())
        if("range".equalsIgnoreCase(h.getKey()))range=h.getValue();
      if(range!=null && !range.matches("bytes=[0-9]{1,12}-[0-9]{0,12}"))return json(416,"{}");
      try {
        return stream(item,range);
      } catch (IOException e) {
        synchronized(cache){cache.remove(id,list);}
        throw e;
      }
    } catch(Exception e) {
      android.util.Log.w("AvrenAudio","Local playback unavailable: " + e.getClass().getSimpleName());
      return json(502,"{\"error\":\"Audio unavailable on this device.\"}");
    }
  }
  private WebResourceResponse stream(Source source,String range) throws IOException {
    URL current=source.url;
    for(int i=0;i<4;i++){
      HttpURLConnection http=(HttpURLConnection)validate(current).openConnection();
      http.setInstanceFollowRedirects(false);
      http.setConnectTimeout(6000);
      http.setReadTimeout(12000);
      http.setUseCaches(false);
      http.setRequestProperty("Accept-Encoding","identity");
      if(range!=null)http.setRequestProperty("Range",range);
      boolean returned=false;
      try {
        int status=http.getResponseCode();
        if(status>=300 && status<400 && http.getHeaderField("Location")!=null){
          current=new URL(current,http.getHeaderField("Location"));
          continue;
        }
        String mime=http.getContentType();
        if((status!=200 && status!=206) || mime==null || !mime.matches("audio/(webm|mp4)(;.*)?"))throw new IOException();
        Map<String,String> headers=new HashMap<>();
        for(String key:new String[]{"Content-Length","Content-Range","Accept-Ranges"}){
          String val=http.getHeaderField(key);
          if(val!=null)headers.put(key,val);
        }
        headers.put("Cache-Control","no-store");
        headers.put("X-Avren-Kbps",String.valueOf(source.rate));
        InputStream body=new BufferedInputStream(http.getInputStream(),131072){
          @Override public void close() throws IOException {
            try{super.close();}finally{http.disconnect();}
          }
        };
        WebResourceResponse response=new WebResourceResponse(mime.split(";")[0],null,status,
          status==206?"Partial Content":"OK",headers,body);
        returned=true;
        return response;
      } finally {if(!returned)http.disconnect();}
    }
    throw new IOException();
  }
}
