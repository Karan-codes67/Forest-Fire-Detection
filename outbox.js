// A queued submission keeps its UUID through retries and reloads.
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open("vanraksha-public", 1);
  req.onupgradeneeded = () =>
    req.result.createObjectStore("outbox", { keyPath: "id" });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function run(action) {
  const database = await db;
  return new Promise((resolve, reject) => {
    const tx = database.transaction("outbox", "readwrite");
    const req = action(tx.objectStore("outbox"));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const pending = () => run((s) => s.getAll());
export const remove = (id) => run((s) => s.delete(id));
export async function enqueue(data) {
  const entry = Object.fromEntries(data);
  if (!entry.photo?.size) delete entry.photo;
  entry.savedAt = new Date().toISOString();
  await run((s) => s.put(entry));
  return entry;
}
let sending;
export function flush() {
  if (sending) return sending;
  sending = sendAll().finally(() => {
    sending = null;
  });
  return sending;
}
async function sendAll() {
  const sent = [];
  if (!navigator.onLine) return sent;
  for (const entry of await pending()) {
    if (entry.failure) continue;
    const data = new FormData();
    for (const [k, v] of Object.entries(entry)) data.append(k, v);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        body: data,
        signal: AbortSignal.timeout(90000),
      });
      const result = await res.json();
      if (res.ok && result.id === entry.id) {
        await remove(entry.id);
        sent.push(result);
      } else if ([400, 413, 422].includes(res.status)) {
        entry.failure = result.error || "Please check your details.";
        await run((s) => s.put(entry));
      } else if (res.status === 429) break;
    } catch {
      break;
    }
  }
  return sent;
}
export async function withoutPhoto(entry) {
  const { photo, failure, ...rest } = entry;
  await run((s) => s.put(rest));
}
