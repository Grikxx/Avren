import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index";
import { initialize } from "../src/db";

test("ultra-lean /hi health endpoint skips Helmet CSP bloat and supports HEAD 204", async () => {
  await initialize();
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as { port: number }).port;
  try {
    const head = await fetch(`http://127.0.0.1:${port}/hi`, { method: "HEAD" });
    assert.equal(head.status, 204);
    assert.equal(head.headers.get("content-security-policy"), null);

    const get = await fetch(`http://127.0.0.1:${port}/hi`);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("content-security-policy"), null);
    const body = await get.text();
    assert.equal(body, '{"ok":true}');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
