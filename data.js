import { createClient } from "@supabase/supabase-js";
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (Boolean(url) !== Boolean(key))
  throw Error("Set both Supabase environment variables.");
export const cloud = url ? createClient(url, key) : null;
// LAN HTTP origins may expose getRandomValues without randomUUID.
export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-");
}
export const normalize = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
export const steps = {
  Assign: ["Reported", "Assigned", "Responding"],
  Respond: ["Assigned"],
  Contain: ["Responding"],
  Verify: ["Contained"],
  Close: ["Verified"],
  Visit: ["Closed"],
};
export function apply(record, e) {
  if (record?.events.some((item) => item.id === e.id)) return record;
  if (!record && e.action !== "Create") throw Error("Incident unavailable");
  const r = record
    ? structuredClone(record)
    : {
        id: e.incident,
        name: e.name,
        events: [],
        status: "Reported",
        review: false,
        teams: [],
      };
  const a = e.action;
  if (a === "Create" && record) throw Error("Incident already exists");
  if (a === "Report") {
    if (
      ["Conflict", "No fire seen", "Suspected reignition"].includes(e.kind) ||
      (["Contained", "Verified", "Closed"].includes(r.status) &&
        e.kind === "Fire observed")
    )
      r.review = true;
  } else if (a === "Reopen" || a === "Dismiss") {
    if (!r.review || e.version !== r.events.length)
      throw Error("Review changed. Refresh and inspect the latest evidence.");
    r.review = false;
    if (a === "Reopen") {
      r.status = "Reported";
      r.teams = [];
      r.containedBy = null;
    }
  } else if (a !== "Create") {
    if (r.review || !steps[a]?.includes(r.status))
      throw Error("Status changed or evidence needs review.");
    if (a === "Assign") {
      if (!normalize(e.team) || r.teams.includes(normalize(e.team)))
        throw Error("Team already assigned.");
      r.teams.push(normalize(e.team));
      if (r.status === "Reported") r.status = "Assigned";
    }
    if (a === "Respond") r.status = "Responding";
    if (a === "Contain") {
      r.status = "Contained";
      r.containedBy = e.actor;
    }
    if (a === "Verify") {
      if (r.containedBy === e.actor)
        throw Error("A different officer must verify containment.");
      r.status = "Verified";
    }
    if (a === "Close") r.status = "Closed";
  }
  r.events.push({ ...e, received: new Date().toISOString() });
  return r;
}
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("vanraksha", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("records");
  request.onerror = () => reject(request.error);
  request.onsuccess = () => resolve(request.result);
});
let scope;
export function setScope(user) {
  scope = (url || "local") + ":" + (user || "device");
}
export async function store(change) {
  const db = await database;
  const partition = scope;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("records", change ? "readwrite" : "readonly");
    const table = tx.objectStore("records");
    const read = table.get(partition);
    let state;
    read.onsuccess = () => {
      state = read.result || { records: [], pending: [] };
      if (change)
        try {
          change(state);
          table.put(state, partition);
        } catch (error) {
          reject(error);
          tx.abort();
        }
    };
    tx.oncomplete = () => resolve(state);
    tx.onabort = () => reject(tx.error || Error("Storage unavailable"));
  });
}
function checked({ data, error }) {
  if (error) throw error;
  return data;
}
export async function refresh() {
  if (!cloud || !navigator.onLine) return store();
  const rows = checked(await cloud.from("incidents").select("record"));
  return store((s) => {
    for (const { record } of rows) update(s, record);
  });
}
function update(s, r) {
  const old = s.records.find((x) => x.id === r.id);
  if (!old || old.events.length <= r.events.length)
    s.records = [r, ...s.records.filter((x) => x.id !== r.id)];
}
export async function submit(e) {
  if (!cloud)
    return store((s) => {
      update(
        s,
        apply(
          s.records.find((r) => r.id === e.incident),
          e,
        ),
      );
      s.pending = s.pending.filter((p) => p.id !== e.id);
    });
  const { photo, ...event } = e;
  if (photo) {
    event.path = e.actor + "/" + e.id;
    const result = await cloud.storage
      .from("evidence")
      .upload(event.path, photo, { upsert: false });
    if (result.error && String(result.error.statusCode) !== "409")
      throw result.error;
  }
  const record = checked(await cloud.rpc("record_event", { payload: event }));
  return store((s) => {
    update(s, record);
    s.pending = s.pending.filter((p) => p.id !== e.id);
  });
}
export async function photoURL(event) {
  if (event.photo) return URL.createObjectURL(event.photo);
  return checked(
    await cloud.storage.from("evidence").createSignedUrl(event.path, 600),
  ).signedUrl;
}
