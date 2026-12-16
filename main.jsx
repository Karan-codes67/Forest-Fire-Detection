import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Trees,
  Plus,
  MapPin,
  RefreshCw,
  LocateFixed,
  ClipboardList,
  Camera,
  ShieldCheck,
  X,
  Radio,
  Inbox as InboxIcon,
  Flame,
  LogOut,
} from "lucide-react";
import {
  cloud,
  newId,
  setScope,
  store,
  refresh,
  submit,
  steps,
  normalize,
  photoURL,
} from "./data";
import "./style.css";
import "./preview-ui.css";
const date = (t) =>
  new Date(t).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const now = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
const point = (e) => [+e.lat, +e.lng];
const first = (r) => r.events[0];
const labels = {
  Create: "New incident",
  Report: "Add report",
  Assign: "Assign team",
  Respond: "Start response",
  Contain: "Mark contained",
  Verify: "Verify extinguishment",
  Close: "Close incident",
  Visit: "Record follow-up",
  Dismiss: "Resolve without reopening",
  Reopen: "Reopen incident",
};
const historyLabels = {
  Create: "Alert recorded",
  Report: "Report added",
  Assign: "Team assigned",
  Respond: "Response started",
  Contain: "Contained",
  Verify: "Independently verified",
  Close: "Closure confirmed",
  Visit: "Recovery visit",
  Dismiss: "Review resolved",
  Reopen: "Incident reopened",
};
function MapView({ events, onPick }) {
  const el = useRef();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const map = L.map(el.current, { scrollWheelZoom: false }).setView(
      [22.5, 79.0],
      5,
    );
    const layer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { attribution: "Esri World Imagery", maxZoom: 18 },
    ).addTo(map);
    L.tileLayer(
      "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      { attribution: "Esri Reference", maxZoom: 18 },
    ).addTo(map);
    layer.on("tileerror", () => setFailed(true));
    layer.on("tileload", () => setFailed(false));
    const points = events.filter(
      (e) =>
        e.lat !== "" &&
        e.lng !== "" &&
        Number.isFinite(+e.lat) &&
        Number.isFinite(+e.lng) &&
        Math.abs(+e.lat) <= 90 &&
        Math.abs(+e.lng) <= 180,
    );
    for (const e of points) {
      const color = e.action === "Create" ? "#ef4444" : "#10b981";
      L.circle(point(e), {
        radius: 400,
        color,
        weight: 2,
        fillColor: color,
        fillOpacity: 0.18,
      }).addTo(map);
      const pin = L.marker(point(e), {
        icon: L.divIcon({
          className: "",
          html: `<div style="width:18px;height:18px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 0 0 3px rgba(0,0,0,0.45),0 2px 8px rgba(0,0,0,0.6);"></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
      }).addTo(map);
      const tip = document.createElement("span");
      tip.textContent = `${e.name || e.kind || "Observation"} (${(+e.lat).toFixed(4)}, ${(+e.lng).toFixed(4)})`;
      pin.bindTooltip(tip);
    }
    if (points.length === 1) {
      map.setView(point(points[0]), 14);
    } else if (points.length > 1) {
      map.fitBounds(points.map(point), { padding: [30, 30], maxZoom: 14 });
    }
    if (onPick)
      map.on("click", ({ latlng }) =>
        onPick(latlng.lat.toFixed(6), latlng.lng.toFixed(6)),
      );
    return () => map.remove();
  }, [JSON.stringify(events.map((e) => [e.lat, e.lng, e.name, e.kind]))]);
  return (
    <div className="map">
      <div ref={el} />
      {failed && <small>Map tiles unavailable · Coordinates still work</small>}
    </div>
  );
}
function Evidence({ event }) {
  const [src, set] = useState("");
  const [error, warn] = useState("");
  useEffect(
    () => () => {
      if (src.startsWith("blob:")) URL.revokeObjectURL(src);
    },
    [src],
  );
  return src ? (
    <a href={src} target="_blank">
      <img
        src={src}
        alt="Field evidence"
        onError={() => {
          set("");
          warn("Photo unavailable");
        }}
      />
    </a>
  ) : (
    <button
      className="light"
      onClick={() =>
        photoURL(event)
          .then(set)
          .catch((err) => warn(err.message))
      }
    >
      <Camera />
      View photo {error}
    </button>
  );
}
function Editor({ action, record, records, save, cancel }) {
  const [version] = useState(record?.events.length);
  const report = ["Create", "Report"].includes(action);
  const geo = report || action === "Visit";
  const [coords, pick] = useState(["", ""]);
  const [time, when] = useState(now);
  const [target, choose] = useState(record?.id || "");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [gps, locating] = useState(false);
  const valid =
    coords.every((c) => c !== "" && Number.isFinite(+c)) &&
    Math.abs(+coords[0]) <= 90 &&
    Math.abs(+coords[1]) <= 180;
  const matches =
    valid && time
      ? records.filter((r) =>
          r.events.some(
            (e) =>
              e.lat != null &&
              Math.abs(Date.parse(e.observed) - Date.parse(time)) <= 21600000 &&
              L.latLng(point(e)).distanceTo(coords.map(Number)) <= 2000,
          ),
        )
      : [];
  async function send(ev) {
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(ev.currentTarget));
    if (
      !data.note.trim() ||
      Object.values(data).some((x) => typeof x === "string" && !x.trim())
    )
      return warn("Complete all fields.");
    if (geo && (!valid || Date.parse(time) > Date.now()))
      return warn("Check the coordinates and observation time.");
    if (data.photo && !data.photo.size) delete data.photo;
    if (
      data.photo &&
      (!data.photo.type.startsWith("image/") || data.photo.size > 10485760)
    )
      return warn("Choose an image up to 10 MB.");
    if (target) delete data.name;
    lock(true);
    try {
      await save({
        ...data,
        id: newId(),
        incident: target || newId(),
        action: report && target ? "Report" : action,
        version,
        observed: geo ? new Date(time).toISOString() : new Date().toISOString(),
        ...(geo ? { lat: +coords[0], lng: +coords[1] } : {}),
      });
    } catch (e) {
      warn(e.message);
      lock(false);
    }
  }
  function locate() {
    if (!navigator.geolocation)
      return warn("GPS unavailable. Enter coordinates.");
    locating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        pick([coords.latitude.toFixed(6), coords.longitude.toFixed(6)]);
        locating(false);
        warn("");
      },
      () => {
        warn("Location unavailable. Enter coordinates or tap the map.");
        locating(false);
      },
      { timeout: 10000, enableHighAccuracy: true },
    );
  }
  return (
    <div className="shade">
      <form className="dialog" onSubmit={send}>
        <div className="row">
          <h2>{labels[action]}</h2>
          <button
            type="button"
            className="light"
            aria-label="Cancel"
            disabled={busy}
            onClick={cancel}
          >
            <X />
          </button>
        </div>
        {record && (
          <p>
            {record.name} · {record.status}
          </p>
        )}
        {report && (
          <div className="pair">
            <label>
              Source
              <select name="source">
                <option>Satellite alert</option>
                <option>Community report</option>
                <option>Field observation</option>
              </select>
            </label>
            <label>
              Observation
              <select name="kind">
                {(action === "Create"
                  ? ["Possible fire", "Fire observed"]
                  : [
                      "Fire observed",
                      "Suspected reignition",
                      "Conflict",
                      "No fire seen",
                      "Update",
                    ]
                ).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {geo && (
          <>
            <label>
              Observed at
              <input
                type="datetime-local"
                required
                value={time}
                max={now()}
                onChange={(e) => when(e.target.value)}
              />
            </label>
            <div className="row">
              <strong>Tap map or enter coordinates</strong>
              <button
                type="button"
                className="light"
                disabled={gps}
                onClick={locate}
              >
                <LocateFixed />
                {gps ? "Locating…" : "Use GPS"}
              </button>
            </div>
            <MapView
              events={valid ? [{ lat: coords[0], lng: coords[1] }] : []}
              onPick={(a, b) => pick([a, b])}
            />
            <div className="pair">
              {["Latitude", "Longitude"].map((label, i) => (
                <label key={label}>
                  {label}
                  <input
                    type="number"
                    step="any"
                    min={i ? -180 : -90}
                    max={i ? 180 : 90}
                    required
                    value={coords[i]}
                    onChange={(e) =>
                      pick(coords.map((x, j) => (i === j ? e.target.value : x)))
                    }
                  />
                </label>
              ))}
            </div>
            {report && (
              <>
                {matches.length > 0 && (
                  <div className="notice">
                    Possible matches within 2 km and 6 hours ·{" "}
                    {matches.map((r) => r.name).join(", ")}. Review before
                    linking.
                  </div>
                )}
                <label>
                  Officer decision
                  <select
                    value={target}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {action === "Create" && (
                      <option value="">Create separate incident</option>
                    )}
                    {records.map((r) => (
                      <option key={r.id} value={r.id}>
                        Link to {r.name} · {r.id.slice(0, 6)}{" "}
                        {matches.includes(r) ? "• Suggested" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {!target && (
                  <label>
                    Incident name
                    <input
                      name="name"
                      required
                      maxLength="100"
                      placeholder="Forest range or landmark"
                    />
                  </label>
                )}
              </>
            )}
            <label>
              Geotagged photo · optional, up to 10 MB
              <input
                type="file"
                accept="image/*"
                capture="environment"
                name="photo"
              />
            </label>
          </>
        )}
        {action === "Assign" && (
          <label>
            Team name or ID
            <input required name="team" />
          </label>
        )}
        {action === "Visit" &&
          ["vegetation", "erosion", "spring"].map((k) => (
            <label key={k}>
              {k[0].toUpperCase() + k.slice(1)} conditions
              <input name={k} required />
            </label>
          ))}
        <label>
          {action === "Verify"
            ? "Independent evidence of extinguishment"
            : "Notes and evidence"}
          <textarea name="note" required rows="3" />
        </label>
        {error && <div role="alert">{error}</div>}
        <button disabled={busy || gps}>
          {busy ? "Saving…" : target && report ? "Save report" : labels[action]}
        </button>
      </form>
    </div>
  );
}
import { Deliveries, Summary } from "./OfficerSummary";
import { PhoneLogin, Inbox } from "./Community";
import Intelligence from "./Intelligence";
import "./community.css";
function Workspace({ user, dedicated }) {
  const [community, showCommunity] = useState(Boolean(cloud));
  const [state, set] = useState(null),
    [id, select] = useState(""),
    [action, edit] = useState(""),
    [error, warn] = useState(""),
    [online, connect] = useState(navigator.onLine),
    [busy, lock] = useState(false);
  const [officer, switchOfficer] = useState("Officer A");
  const [focus, focusReport] = useState(null);
  const [heatmapFocus, setHeatmapFocus] = useState(null);
  const actor = user?.id || officer;
  const syncing = useRef(false);
  async function sync() {
    connect(navigator.onLine);
    if (syncing.current) return;
    syncing.current = true;
    lock(true);
    warn("");
    try {
      const current = await store();
      set(current);
      if (navigator.onLine) {
        for (const e of current.pending)
          try {
            set(await submit(e));
          } catch (err) {
            warn("Pending report retained. " + err.message);
          }
        set(await refresh());
      }
    } catch (err) {
      warn(err.message);
    } finally {
      lock(false);
      syncing.current = false;
    }
  }
  useEffect(() => {
    setScope(user?.id);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  async function save(data) {
    const event = { ...data, actor };
    if (
      ["Report", "Visit"].includes(data.action) ||
      (cloud && data.action === "Create")
    ) {
      set(await store((s) => s.pending.push(event)));
      edit("");
      select(event.incident);
      await sync();
      return;
    }
    if (cloud && !navigator.onLine)
      throw Error("Reconnect before changing the incident.");
    set(await submit(event));
    select(event.incident);
    edit("");
    warn("");
  }
  const records = state?.records || [];
  const record = records.find((x) => x.id === id) || records[0];
  const pending = state?.pending || [];
  const actions = record
    ? record.review
      ? ["Reopen", "Dismiss"]
      : Object.keys(steps).filter((k) => steps[k].includes(record.status))
    : [];
  return (
    <>
      <header className="officer-header">
        <div className="bar">
          <h2>
            <Trees />
            <span>
              वन-Raksha<small>Officer dashboard</small>
            </span>
          </h2>
          <div className="tools">
            <span className="connection" data-online={online}>
              {cloud ? "Supabase" : "Local only"} ·{" "}
              {online ? "Online" : "Offline"}
            </span>
            {cloud && (
              <Deliveries
                viewHeatmap={(report) => {
                  setHeatmapFocus(report);
                  showCommunity("intel");
                }}
                open={(id) => {
                  focusReport(id);
                  showCommunity(true);
                }}
              />
            )}
            <button disabled={busy} onClick={sync}>
              <RefreshCw />
              {pending.length ? pending.length + " field uploads" : "Sync"}
            </button>
            {cloud ? (
              <button title={user.email} onClick={() => cloud.auth.signOut()}>
                <LogOut aria-hidden="true" /> Sign out
              </button>
            ) : (
              <select
                aria-label="Local test officer"
                value={officer}
                onChange={(e) => switchOfficer(e.target.value)}
              >
                <option>Officer A</option>
                <option>Officer B</option>
              </select>
            )}
          </div>
        </div>
      </header>
      <div className="officer-shell">
        <nav className="officer-nav" aria-label="Officer dashboard">
          <span className="nav-label">Workspace</span>
          {cloud && (
            <button
              className={community === true ? "" : "light"}
              aria-pressed={community === true}
              onClick={() => {
                focusReport(null);
                showCommunity(true);
              }}
            >
              <InboxIcon aria-hidden="true" /> <span>Community reports</span>
            </button>
          )}
          <button
            className={community ? "light" : ""}
            aria-pressed={!community}
            onClick={() => showCommunity(false)}
          >
            <Flame aria-hidden="true" /> <span>Forest incidents</span>
          </button>
          {cloud && (
            <button
              className={community === "intel" ? "" : "light"}
              aria-pressed={community === "intel"}
              onClick={() => showCommunity("intel")}
            >
              <Radio aria-hidden="true" /> <span>Intelligence</span>
            </button>
          )}
          {cloud && (
            <button
              className="summary-nav"
              aria-pressed={community === "summary"}
              onClick={() => showCommunity("summary")}
            >
              <ClipboardList />
              Summary
            </button>
          )}
        </nav>
        <main className="officer-content">
          {community === "summary" ? (
            <Summary records={records} />
          ) : community === "intel" ? (
            <Intelligence records={records} save={save} focus={heatmapFocus} />
          ) : community ? (
            <Inbox key={focus} focus={focus} />
          ) : (
            <>
              {error && (
                <div role="alert">
                  {error} <button onClick={sync}>Retry</button>
                </div>
              )}
              {!cloud && (
                <small>
                  Local test mode · Officer identities are simulated. Records
                  and photos stay in this browser.
                </small>
              )}
              <div className="row heading">
                <div>
                  <h1>Fire incidents</h1>
                  <p>From forest fire alert to verified recovery</p>
                </div>
                <button
                  disabled={!state || busy}
                  onClick={() => edit("Create")}
                >
                  <Plus />
                  New incident
                </button>
              </div>
              {pending.map((p) => (
                <div className="notice" key={p.id}>
                  Pending ·{" "}
                  {records.find((x) => x.id === p.incident)?.name || p.name} ·{" "}
                  {date(p.observed)} · {p.kind || "Visit"} · {p.note}
                </div>
              ))}
              {!state ? (
                <p>{error ? "Storage unavailable" : "Loading records…"}</p>
              ) : (
                <div className="layout">
                  <aside>
                    <h3>
                      <ClipboardList />
                      Incidents <span>{records.length}</span>
                    </h3>
                    {records.map((r) => (
                      <button
                        className={"item " + (record === r ? "selected" : "")}
                        key={r.id}
                        onClick={() => select(r.id)}
                      >
                        <b>{r.name}</b>
                        <small>
                          {r.id.slice(0, 6)} · {date(first(r).observed)}
                        </small>
                        <span className="pill">
                          {r.review ? "Needs review" : r.status}
                        </span>
                      </button>
                    ))}
                    {!record && <p>No incidents recorded yet.</p>}
                  </aside>
                  <section>
                    {!record ? (
                      <>
                        <MapView events={[]} />
                        <div className="empty">
                          <Radio />
                          <h2>Record the first alert</h2>
                          <p>
                            Start with a satellite alert, community report or
                            field observation.
                          </p>
                          <button onClick={() => edit("Create")}>
                            <Plus />
                            New incident
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="row">
                          <h2>{record.name}</h2>
                          <span className="pill">{record.status}</span>
                        </div>
                        <p>
                          <MapPin />
                          {point(first(record)).join(", ")} ·{" "}
                          {record.id.slice(0, 6)}
                        </p>
                        <MapView
                          events={record.events.filter((e) => e.lat != null)}
                        />
                        <p>
                          Teams this response ·{" "}
                          {record.teams.join(", ") || "Unassigned"}
                        </p>
                        {record.review && (
                          <div className="notice">
                            Review required. Check the conflicting evidence
                            before proceeding.
                          </div>
                        )}
                        {record.status === "Contained" && (
                          <p>
                            Independent verification requires a different
                            officer from {record.containedBy}.
                          </p>
                        )}
                        <div className="buttons">
                          <button
                            className="light"
                            disabled={busy}
                            onClick={() => edit("Report")}
                          >
                            <Plus />
                            Add report
                          </button>
                          {actions.map((a) => (
                            <button
                              key={a}
                              disabled={
                                busy ||
                                (a === "Verify" &&
                                  actor === record.containedBy) ||
                                !!pending.find((p) => p.incident === record.id)
                              }
                              onClick={() => edit(a)}
                            >
                              {labels[a]}
                            </button>
                          ))}
                        </div>
                        <h3>
                          <ShieldCheck />
                          Incident history
                        </h3>
                        {record.events
                          .slice()
                          .reverse()
                          .map((e) => (
                            <article key={e.id}>
                              <b>
                                {historyLabels[e.action]} {e.team}{" "}
                                {e.source && "· " + e.source + " · " + e.kind}
                              </b>
                              <p>{e.note}</p>
                              {e.vegetation && (
                                <p>
                                  Vegetation — {e.vegetation} · Erosion —{" "}
                                  {e.erosion} · Spring — {e.spring}
                                </p>
                              )}
                              {e.lat != null && (
                                <small>
                                  {e.lat}, {e.lng} · Observed {date(e.observed)}
                                </small>
                              )}
                              <small>
                                Recorded {date(e.received)} · {e.actor}
                              </small>
                              {(e.photo || e.path) && <Evidence event={e} />}
                            </article>
                          ))}
                      </>
                    )}
                  </section>
                </div>
              )}
            </>
          )}
        </main>
      </div>
      {action && (
        <Editor
          action={action}
          records={records}
          record={action === "Create" ? null : record}
          cancel={() => edit("")}
          save={save}
        />
      )}
    </>
  );
}
function App() {
  const [route, routeTo] = useState(window.location.hash);
  useEffect(() => {
    const change = () => routeTo(window.location.hash);
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  const [session, set] = useState(cloud ? undefined : null),
    [error, warn] = useState("");
  useEffect(() => {
    if (cloud) {
      const { data } = cloud.auth.onAuthStateChange((event, s) => set(s));
      return () => data.subscription.unsubscribe();
    }
  }, []);
  const appPath = window.location.pathname;
  const civilianApp = appPath === "/civilian/";
  const dedicated = appPath === "/officer/" || (!civilianApp && route === "#desk");
  const officerView = !civilianApp && (dedicated || route === "#officer");
  useEffect(() => {
    document.title = officerView
      ? "वन-Raksha | Officer dashboard"
      : "वन-Raksha | Civilian reporting";
  }, [officerView]);
  if (!officerView) return <PhoneLogin dedicated={civilianApp || route === "#civilian"} />;
  if (session === undefined) return <p>Checking session…</p>;
  if (cloud && !session)
    return (
      <form
        className="dialog login"
        onSubmit={async (e) => {
          e.preventDefault();
          const { error } = await cloud.auth.signInWithPassword(
            Object.fromEntries(new FormData(e.target)),
          );
          warn(error?.message || "");
        }}
      >
        <h2>
          <Trees />
          वन-Raksha
        </h2>
        <h1>Officer sign-in</h1>
        <label>
          Officer email
          <input name="email" type="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" required />
        </label>
        <button>Sign in</button>
        {!dedicated && <a href="#report">Back to public reporting</a>}
        {error}
      </form>
    );
  return (
    <Workspace
      dedicated={dedicated}
      key={session?.user.id}
      user={session?.user}
    />
  );
}
createRoot(document.getElementById("root")).render(<App />);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {
    document.getElementById("offline-error").textContent =
      "Offline reload unavailable. Keep this window open.";
  });
