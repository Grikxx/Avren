package app.avren.music;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Keep the decoder fed across a dropped connection. Only splice responses
// when a strong validator proves the representation and offset are identical.
final class AudioBody extends InputStream {
  private static final Pattern RANGE = Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)");
  private volatile HttpURLConnection connection;
  private volatile boolean closed;
  private InputStream input;
  private final String etag;
  private final String userAgent;
  private final long size, end;
  private long cursor;
  private int attempts;
  private final byte[] one = new byte[1];

  AudioBody(HttpURLConnection http, String userAgent) throws IOException {
    connection = http;
    this.userAgent = userAgent;
    etag = http.getHeaderField("ETag");
    long length = http.getContentLengthLong();
    if (http.getResponseCode() == 206) {
      Matcher match = RANGE.matcher(String.valueOf(http.getHeaderField("Content-Range")));
      if (!match.matches()) throw new IOException("Invalid audio range");
      cursor = Long.parseLong(match.group(1));
      end = Long.parseLong(match.group(2)) + 1;
      size = Long.parseLong(match.group(3));
      if (end <= cursor || end > size || (length >= 0 && end - cursor != length))
        throw new IOException("Invalid audio length");
    } else {
      size = end = length;
    }
    input = new BufferedInputStream(http.getInputStream(), 131072);
  }

  private void resume() throws IOException {
    HttpURLConnection previous = connection;
    previous.disconnect();
    HttpURLConnection next = (HttpURLConnection) previous.getURL().openConnection();
    connection = next;
    try {
      if (closed) throw new IOException("Stream closed");
      next.setInstanceFollowRedirects(false);
      next.setConnectTimeout(3500);
      next.setReadTimeout(6000);
      next.setUseCaches(false);
      next.setRequestProperty("Accept-Encoding", "identity");
      if (userAgent != null) next.setRequestProperty("User-Agent", userAgent);
      next.setRequestProperty("Range", "bytes=" + cursor + "-" + (end - 1));
      next.setRequestProperty("If-Range", etag);
      String expected = "bytes " + cursor + "-" + (end - 1) + "/" + size;
      if (next.getResponseCode() != 206 || !etag.equals(next.getHeaderField("ETag")) ||
          !expected.equals(next.getHeaderField("Content-Range")) || closed)
        throw new IOException("Audio changed during reconnect");
      input = new BufferedInputStream(next.getInputStream(), 131072);
    } catch (IOException e) {
      next.disconnect();
      throw e;
    }
  }

  @Override public int read() throws IOException {
    return read(one, 0, 1) < 0 ? -1 : one[0] & 255;
  }

  @Override public int read(byte[] buffer, int offset, int length) throws IOException {
    if (length == 0) return 0;
    while (!closed) {
      if (cursor == end) return -1;
      try {
        int want = end < 0 ? length : (int) Math.min(length, end - cursor);
        int n = input.read(buffer, offset, want);
        if (n < 0 && end >= 0) throw new EOFException("Incomplete audio body");
        if (n > 0) cursor += n;
        return n;
      } catch (IOException e) {
        if (closed || end < 0 || etag == null || !etag.startsWith("\"") || attempts++ >= 2) throw e;
        resume();
      }
    }
    return -1;
  }

  @Override public void close() {
    closed = true;
    connection.disconnect();
    try { input.close(); } catch (IOException ignored) {}
  }
}
