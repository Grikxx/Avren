package app.avren.music;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.URL;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

final class CheckAudioBody {
  public static void main(String[] args) throws Exception {
    byte[] data = new byte[4096];
    for (int i = 0; i < data.length; i++) data[i] = (byte)(i * 27 + i / 3);
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    AtomicInteger requests = new AtomicInteger();
    server.createContext("/", exchange -> {
      String path = exchange.getRequestURI().getPath();
      int call = requests.incrementAndGet();
      int start = path.equals("/seek") ? 900 : 0;
      int offset = start + 1051;
      boolean again = call > 1;
      if (again && (!"Avren-Fixture".equals(exchange.getRequestHeaders().getFirst("User-Agent")) ||
          !"\"original\"".equals(exchange.getRequestHeaders().getFirst("If-Range")) ||
          !("bytes=" + offset + "-4095").equals(exchange.getRequestHeaders().getFirst("Range")))) {
        exchange.sendResponseHeaders(400, -1);
        exchange.close();
        return;
      }
      if (again) start = offset;
      if (again && path.equals("/wrong")) start++;
      if (!path.equals("/weak")) exchange.getResponseHeaders().set("ETag",
        again && path.equals("/changed") ? "\"different\"" : "\"original\"");
      if (start > 0) exchange.getResponseHeaders().set("Content-Range", "bytes " + start + "-4095/4096");
      exchange.sendResponseHeaders(start == 0 ? 200 : 206, data.length - start);
      try {
        exchange.getResponseBody().write(data, start, again ? data.length - start : 1051);
        exchange.getResponseBody().flush();
      } finally { exchange.close(); }
    });
    server.start();
    try {
      for (String path : new String[]{"ok", "seek", "changed", "wrong", "weak"}) {
        requests.set(0);
        HttpURLConnection http = (HttpURLConnection) new URL("http://127.0.0.1:" + server.getAddress().getPort() + "/" + path).openConnection();
        http.setReadTimeout(1300);
        http.setRequestProperty("User-Agent", "Avren-Fixture");
        int start = path.equals("seek") ? 900 : 0;
        if (start > 0) http.setRequestProperty("Range", "bytes=900-");
        boolean success = path.equals("ok") || path.equals("seek");
        try (AudioBody body = new AudioBody(http, "Avren-Fixture")) {
          byte[] received = body.readAllBytes();
          if (!success || !Arrays.equals(received, Arrays.copyOfRange(data, start, data.length)))
            throw new AssertionError("Unexpected data " + path);
        } catch (IOException e) {
          if (success) throw e;
        }
        if (requests.get() != (path.equals("weak") ? 1 : 2)) throw new AssertionError("Retries " + path);
      }
    } finally { server.stop(0); }
    System.out.println("Partial audio resumes byte-for-byte. Changed, unvalidated or misaligned responses are rejected.");
  }
}
