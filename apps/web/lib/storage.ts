// Keep small existing records readable. Large playlists and queues outgrow
// the origin's localStorage budget, particularly with non-Latin metadata.
function largeRecord(key: string, value?: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("avren-collections", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("json");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        "json",
        value === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("json");
      const read = value === undefined ? store.get(key) : undefined;
      if (value !== undefined) store.put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(read?.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export async function readRecord(key: string) {
  const value = localStorage.getItem(key);
  return value === "indexed" ? (await largeRecord(key)) || null : value;
}
export async function writeRecord(key: string, value: string) {
  if (value.length < 450000 && localStorage.getItem(key) !== "indexed") {
    try {
      localStorage.setItem(key, value);
      return;
    } catch {
      /* Try larger storage. */
    }
  }
  await largeRecord(key, value);
  localStorage.setItem(key, "indexed");
}
