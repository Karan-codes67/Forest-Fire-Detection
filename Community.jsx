import React, { useState, useEffect, useRef } from "react";
import L from "leaflet";
import {
  Trees,
  Flame,
  Cloud,
  MapPin,
  Phone,
  ChevronRight,
  CheckCircle,
  LocateFixed,
} from "lucide-react";
import { cloud, newId } from "./data";
import { pending, enqueue, remove, flush, withoutPhoto } from "./outbox";
import "./community.css";
import { publicHindi } from "./publicHindi";

const timeLabel = (t) => new Date(t * 1000).toLocaleString("en-IN");
const localNow = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
const tiles =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const tileLabels =
  "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
export async function api(path, options = {}, privateCall = true) {
  const headers = {};
  if (privateCall) {
    const { data } = await cloud.auth.getSession();
    if (!data.session) throw Error("Officer sign-in required.");
    headers.Authorization = "Bearer " + data.session.access_token;
  }
  let response;
  try {
    response = await fetch("/api/" + path, {
      ...options,
      headers: { ...headers, ...options.headers },
    });
  } catch {
    throw Error("Connection lost. Check your network and retry.");
  }
  if (response.ok && /^(photo|brief)\//.test(path)) return response.blob();
  const body = await response.json().catch(() => null);
  if (!response.ok || !body)
    throw Error(
      body?.error ||
        "Reporting service unavailable. Open the VanRaksha Python server and retry.",
    );
  return body;
}

function Picker({ pin, choose, t }) {
  const ref = useRef(),
    map = useRef();
  const [error, warn] = useState("");
  useEffect(() => {
    const m = L.map(ref.current).setView([22.5, 79.0], 5);
    map.current = m;
    L.tileLayer(tiles, {
      attribution: "Esri World Imagery",
      maxZoom: 18,
    })
      .on("tileerror", () =>
        warn(
          "Map unavailable. Enter an area or landmark and select unknown location.",
        ),
      )
      .addTo(m);
    L.tileLayer(tileLabels, {
      attribution: "Esri Reference",
      maxZoom: 18,
    }).addTo(m);
    m.on("click", (e) =>
      choose([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)]),
    );
    return () => m.remove();
  }, []);
  useEffect(() => {
    if (!pin) return;
    const marker = L.marker(pin, {
      draggable: true,
      icon: L.divIcon({
        className: "point",
        html: "<i></i>",
        iconSize: [28, 28],
        iconAnchor: [14, 28],
      }),
    }).addTo(map.current);
    marker.on("dragend", () => {
      const p = marker.getLatLng();
      choose([+p.lat.toFixed(6), +p.lng.toFixed(6)]);
    });
    return () => marker.remove();
  }, [pin]);
  return (
    <>
      <div className="picker" ref={ref} />
      <details>
        <summary>{t("Enter incident coordinates manually")}</summary>
        <div className="buttons" onChange={() => choose(null)}>
          <label>
            {t("Latitude")}
            <input
              type="number"
              step="any"
              min="-90"
              max="90"
              aria-label={t("Incident latitude")}
            />
          </label>
          <label>
            {t("Longitude")}
            <input
              type="number"
              step="any"
              min="-180"
              max="180"
              aria-label={t("Incident longitude")}
            />
          </label>
          <button
            type="button"
            onClick={(e) => {
              const [lat, lng] = Array.from(
                e.currentTarget.parentElement.querySelectorAll("input"),
                (x) => x.valueAsNumber,
              );
              if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180))
                return warn("Check both coordinates.");
              choose([lat, lng]);
              map.current.setView([lat, lng], 13);
              warn("");
            }}
          >
            {t("Place pin")}
          </button>
        </div>
      </details>
      <div className="row">
        <small>{pin ? pin.join(", ") : t("Tap the map to place a pin")}</small>
        <button
          className="light"
          type="button"
          onClick={() =>
            navigator.geolocation
              ? navigator.geolocation.getCurrentPosition(
                  (p) =>
                    map.current?.setView(
                      [p.coords.latitude, p.coords.longitude],
                      14,
                    ),
                  () => warn("GPS unavailable. Move the map manually."),
                  { timeout: 8000 },
                )
              : warn("GPS unavailable.")
          }
        >
          <LocateFixed />
          {t("Centre near me")}
        </button>
      </div>
      {error && <small>{t(error)}</small>}
    </>
  );
}

function Analysis({ ai, t = (value) => value, language = "en" }) {
  return (
    <div className="analysis">
      <b>
        {t("AI image review")} · {t(ai.status)}
      </b>
      {ai.boxes.length > 0 && (
        <>
          <p>
            {ai.boxes
              .map((b) => t(b.label) + " " + b.confidence + "%")
              .join(" · ")}
          </p>
          <p>
            {t("Preliminary visual severity")} · {t(ai.severity)}
          </p>
        </>
      )}
      {ai.reason && (
        <small>
          {language === "hi"
            ? t("An officer can review this photo.")
            : ai.reason}
        </small>
      )}
    </div>
  );
}

export function Public({ dedicated, phone, mode, logout }) {
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem("public-language") === "hi" ? "hi" : "en";
    } catch {
      return "en";
    }
  });
  const t = (label) =>
    language === "hi" ? publicHindi[label] || label : label;
  const setPublicLanguage = (next) => {
    setLanguage(next);
    try {
      localStorage.setItem("public-language", next);
    } catch {}
  };
  const [kind, setKind] = useState(""),
    [note, describe] = useState(""),
    [location, locate] = useState("Approximate"),
    [pin, place] = useState(null),
    [confirmed, confirm] = useState(false),
    [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [receipt, done] = useState(null);
  const [observed, when] = useState(localNow);
  const id = useRef(newId());
  const [queue, setQueue] = useState([]);
  const [delivered, setDelivered] = useState([]);
  async function sync() {
    try {
      setQueue(await pending(phone));
      const sent = await flush(phone);
      setQueue(await pending(phone));
      const receipt = sent.find((r) => r.id === id.current);
      if (sent.length)
        setDelivered(
          sent.filter((r) => r.id !== id.current).map((r) => r.id.slice(0, 8)),
        );
      if (receipt) done(receipt);
    } catch (e) {
      if (e.message === "login") return logout();
      warn("Device storage unavailable. Check browser permissions.");
    }
  }
  useEffect(() => {
    sync();
    window.addEventListener("online", sync);
    const timer = setInterval(sync, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", sync);
    };
  }, []);
  function choose(coords) {
    place(coords);
    confirm(false);
  }
  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (location !== "Unknown" && (!pin || !confirmed))
      return warn(
        "Mark the incident and confirm its location, or choose unknown.",
      );
    if (data.get("photo")?.size > 8388608)
      return warn("Choose a photo up to 8 MB or remove it.");
    data.set("id", id.current);
    data.set("observed", new Date(observed).toISOString());
    if (location !== "Unknown") {
      data.set("lat", pin[0]);
      data.set("lng", pin[1]);
      data.set("confirmed", "yes");
    }
    lock(true);
    warn("");
    try {
      await enqueue(data);
      await sync();
      window.scrollTo(0, 0);
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <header className="public-header" lang={language}>
        <div className="bar">
          <h2>
            <Trees />
            वन-Raksha
          </h2>
          <div className="public-header-actions">
            <div
              className="language-toggle"
              role="group"
              aria-label="Language / भाषा"
            >
              <button
                type="button"
                lang="en"
                aria-pressed={language === "en"}
                onClick={() => setPublicLanguage("en")}
              >
                English
              </button>
              <button
                type="button"
                lang="hi"
                aria-pressed={language === "hi"}
                onClick={() => setPublicLanguage("hi")}
              >
                हिन्दी
              </button>
            </div>
            {dedicated ? (
              <small className="civilian-label">
                {language === "hi" ? "नागरिक सूचना" : "Civilian reporting"}
              </small>
            ) : (
              <a href="#officer">
                {t("Officer sign-in")} <ChevronRight />
              </a>
            )}
          </div>
        </div>
      </header>
      <main className="citizen" lang={language}>
        <Helpline hindi={language === "hi"} />
        <div className="row">
          <small>
            {mode === "demo" ? "Demo OTP · " : ""}+91 ••••••{phone.slice(-4)}
          </small>
          <button className="light" onClick={logout}>
            {language === "hi" ? "लॉग आउट" : "Sign out"}
          </button>
        </div>
        {delivered.length > 0 && (
          <p role="status">
            {t("Queued reports received for review")} · {delivered.join(", ")}
          </p>
        )}
        {queue.length > 0 && (
          <small>
            {t(
              "Pending reports stay in this browser. SMS opens a draft only. Choose a recipient and send it yourself if mobile service is available.",
            )}
          </small>
        )}
        {queue.map((item) => (
          <div className="notice" key={item.id}>
            <b>{t("Saved on this device · Delivery pending")}</b>
            <p>
              {t(item.kind)} ·{" "}
              {new Date(item.observed).toLocaleString(
                language === "hi" ? "hi-IN" : "en-IN",
              )}{" "}
              · {item.id.slice(0, 8)}
            </p>
            <p>
              {item.failure
                ? language === "hi"
                  ? t("Delivery failed. Check your details and photo.")
                  : item.failure
                : t(
                    "Keep this page open or reopen it when connected to retry.",
                  )}
            </p>
            <div className="buttons">
              {!item.failure && (
                <button onClick={sync}>{t("Retry delivery")}</button>
              )}
              {item.failure && item.photo && (
                <button
                  onClick={async () => {
                    await withoutPhoto(item);
                    await sync();
                  }}
                >
                  {t("Retry without photo")}
                </button>
              )}
              <a
                href={
                  "sms:?body=" +
                  encodeURIComponent(
                    "VanRaksha " +
                      item.kind +
                      " " +
                      (item.lat
                        ? item.lat + "," + item.lng
                        : item.area + " " + item.landmark) +
                      " " +
                      item.observed +
                      " " +
                      item.id,
                  )
                }
              >
                {t("Draft SMS")}
              </a>
              <button
                className="light"
                onClick={async () => {
                  if (window.confirm(t("Discard this pending local copy?"))) {
                    await remove(item.id);
                    await sync();
                  }
                }}
              >
                {t("Discard")}
              </button>
            </div>
          </div>
        ))}
        {queue.some((item) => item.id === id.current) ? (
          <button
            onClick={() => {
              id.current = newId();
              setKind("");
              describe("");
              choose(null);
              when(localNow());
            }}
          >
            {t("New report")}
          </button>
        ) : receipt ? (
          <section>
            <CheckCircle />
            <h1>{t("Report received")}</h1>
            <p>
              {t("Saved for officer review")} · {receipt.id}
            </p>
            {receipt.ai && (
              <Analysis ai={receipt.ai} t={t} language={language} />
            )}
            <button onClick={() => locationReload()}>
              {t("Make another report")}
            </button>
          </section>
        ) : (
          <>
            <div className="report-intro">
              <Flame aria-hidden="true" />
              <h1>{t("Report fire or smoke")}</h1>
              <p>
                {t(
                  "Choose what you see, mark the incident and leave a contact number.",
                )}
              </p>
            </div>
            <div className="notice">
              {t(
                "Demonstration only. For immediate danger, contact emergency services directly.",
              )}
            </div>
            {!kind ? (
              <div className="quick">
                {["Fire", "Smoke"].map((k) => (
                  <button key={k} onClick={() => setKind(k)}>
                    {k === "Fire" ? <Flame /> : <Cloud />}
                    {k === "Fire" ? t("Report a Fire") : t("Report Smoke")}
                  </button>
                ))}
                <button className="light" onClick={() => setKind("Both")}>
                  {t("Both fire and smoke")}
                </button>
                <button className="light" onClick={() => setKind("Unsure")}>
                  {t("I’m unsure")}
                </button>
              </div>
            ) : (
              <form className="publicForm" onSubmit={submit}>
                <label>
                  {t("What did you see?")}
                  <select
                    name="kind"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    {["Fire", "Smoke", "Both", "Unsure"].map((k) => (
                      <option key={k} value={k}>
                        {t(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Mobile number")}
                  <input
                    name="phone"
                    readOnly
                    value={phone}
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]{10}"
                    required
                    placeholder="1234567890"
                    title={t("Enter 10 digits")}
                  />
                </label>
                <h3>
                  <MapPin />
                  {t("Where is the incident?")}
                </h3>
                <select
                  aria-label={t("Location accuracy")}
                  name="location"
                  value={location}
                  onChange={(e) => {
                    locate(e.target.value);
                    confirm(false);
                  }}
                >
                  <option value="Approximate">
                    {t("Approximate location")}
                  </option>
                  <option value="Exact">{t("Exact location")}</option>
                  <option value="Unknown">
                    {t("Unknown / landmark only")}
                  </option>
                </select>
                {location !== "Unknown" && (
                  <>
                    <Picker pin={pin} choose={choose} t={t} />
                    <label className="tick">
                      <input
                        type="checkbox"
                        required
                        disabled={!pin}
                        checked={confirmed}
                        onChange={(e) => confirm(e.target.checked)}
                      />
                      {t("This pin marks the incident")}
                    </label>
                  </>
                )}
                <div className="pair">
                  <label>
                    {t("Village or area")}
                    <input name="area" maxLength={120} />
                  </label>
                  <label>
                    {t("Nearby landmark")}
                    <input name="landmark" maxLength={120} />
                  </label>
                </div>
                <label>
                  {t("Approximate observation time")}
                  <input
                    type="datetime-local"
                    required
                    value={observed}
                    onChange={(e) => when(e.target.value)}
                  />
                </label>
                <strong>{t("Quick description · optional")}</strong>
                {[
                  "I can see a fire. I need help.",
                  "I can see smoke coming from an area. Please verify the situation.",
                ].map((msg, i) => (
                  <button
                    type="button"
                    key={msg}
                    className="light"
                    onClick={() => {
                      describe(t(msg));
                      setKind(i ? "Smoke" : "Fire");
                    }}
                  >
                    {t(msg)}
                  </button>
                ))}
                <textarea
                  aria-label={t("Description")}
                  name="note"
                  maxLength={600}
                  placeholder={t("Or enter a short description")}
                  value={note}
                  onChange={(e) => describe(e.target.value)}
                />
                <label>
                  {t("Photo · optional, up to 8 MB")}
                  <input
                    type="file"
                    name="photo"
                    accept="image/jpeg,image/png,image/webp"
                  />
                </label>
                {error && (
                  <div role="alert">
                    {language === "hi"
                      ? publicHindi[error] ||
                        t("Could not save this report. Try again.")
                      : error}
                  </div>
                )}
                <button disabled={busy}>
                  {busy ? t("Checking and saving…") : t("Submit report")}
                </button>
              </form>
            )}
          </>
        )}
      </main>
    </>
  );
}
function locationReload() {
  window.location.reload();
}

function Snapshot({ item }) {
  const [src, set] = useState("");
  useEffect(() => {
    if (item.lat === null) return;
    let active = true;
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    const center = L.CRS.EPSG3857.latLngToPoint(
      L.latLng(item.lat, item.lng),
      16,
    );
    const left = center.x - 320,
      top = center.y - 160;
    const jobs = [];
    for (
      let x = Math.floor(left / 256);
      x <= Math.floor((left + 639) / 256);
      x++
    )
      for (
        let y = Math.floor(top / 256);
        y <= Math.floor((top + 319) / 256);
        y++
      ) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = L.Util.template(tiles, { x, y, z: 16 });
        jobs.push(
          img
            .decode()
            .then(() =>
              ctx.drawImage(
                img,
                Math.round(x * 256 - left),
                Math.round(y * 256 - top),
              ),
            ),
        );
      }
    Promise.all(jobs)
      .then(() => {
        ctx.fillStyle = "#c43016";
        ctx.strokeStyle = "white";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(320, 160);
        ctx.lineTo(307, 139);
        ctx.arc(320, 132, 15, 2.65, 6.78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "white";
        ctx.beginPath();
        ctx.arc(320, 132, 5, 0, Math.PI * 2);
        ctx.fill();
        if (active) set(canvas.toDataURL());
      })
      .catch(() => {
        if (active) set("failed");
      });
    return () => {
      active = false;
    };
  }, [item.id]);
  if (item.lat === null)
    return <p>Location unknown · Use the reported area or call the witness.</p>;
  return (
    <>
      {src && src !== "failed" ? (
        <img
          className="snapshot"
          src={src}
          alt="Incident map with pin at reported coordinates"
        />
      ) : (
        <small>{src ? "Map unavailable" : "Loading map…"}</small>
      )}
      <small>
        {item.location} · {item.lat}, {item.lng} ·{" "}
        <a
          href={`https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lng}#map=16/${item.lat}/${item.lng}`}
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors
        </a>
      </small>
    </>
  );
}

function Photo({ item }) {
  const [url, set] = useState("");
  useEffect(() => {
    let active = true,
      src;
    api("photo/" + item.id)
      .then((blob) => {
        if (active) {
          src = URL.createObjectURL(blob);
          set(src);
        }
      })
      .catch(() => {
        if (active) set("failed");
      });
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [item.id]);
  if (!url || url === "failed")
    return <p>{url ? "Photo unavailable" : "Loading evidence…"}</p>;
  return (
    <div className="pair">
      <div>
        Original
        <a href={url} target="_blank">
          <img src={url} alt="Original report" />
        </a>
      </div>
      <div>
        AI review
        <div className="marked">
          <img src={url} alt="Detection regions" />
          {item.ai.boxes.map(({ rect: [x, y, u, v], label, confidence }, i) => (
            <span
              key={i}
              title={label + " " + confidence + "%"}
              style={{
                left: x * 100 + "%",
                top: y * 100 + "%",
                width: (u - x) * 100 + "%",
                height: (v - y) * 100 + "%",
                borderColor: label === "fire" ? "#ff6600" : "#00cef7",
              }}
            >
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Inbox({ focus }) {
  const [data, set] = useState(null),
    [id, select] = useState(""),
    [closed, filter] = useState(false),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const firstFocus = useRef(true);
  const serial = useRef(0);
  async function refresh() {
    const ticket = ++serial.current;
    try {
      const response = await api("cases");
      if (ticket === serial.current) {
        set(response);
        if (focus && firstFocus.current) {
          const target = response.cases.find((c) =>
            c.items.some((r) => r.id === focus),
          );
          if (target) {
            select(target.id);
            filter(target.status === "RESOLVED");
            firstFocus.current = false;
            return;
          }
        }
        select(
          (previous) =>
            previous ||
            response.cases.find((c) => c.status !== "RESOLVED")?.id ||
            "",
        );
        warn("");
      }
    } catch (e) {
      if (ticket === serial.current) warn(e.message);
    }
  }
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 12000);
    return () => clearInterval(t);
  }, []);
  const cases = (data?.cases || [])
    .filter((c) => (c.status === "RESOLVED") === closed)
    .sort(
      (a, b) =>
        ["HIGH", "MEDIUM", "LOW"].indexOf(a.priority) -
        ["HIGH", "MEDIUM", "LOW"].indexOf(b.priority),
    );
  const c = cases.find((x) => x.id === id) || cases[0];
  async function update(fields) {
    lock(true);
    try {
      await api("cases/" + c.id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, version: c.version }),
      });
      await refresh();
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <div className="row heading">
        <h1>Community reports</h1>
        <div className="buttons">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              aria-pressed={v === closed}
              className={v === closed ? "" : "light"}
              onClick={() => filter(v)}
            >
              {v ? "Resolved" : "Active"} (
              {data?.cases.filter((x) => (x.status === "RESOLVED") === v)
                .length || 0}
              )
            </button>
          ))}
          <button className="light" onClick={refresh}>
            Refresh
          </button>
        </div>
      </div>
      {error && <div role="alert">{error}</div>}
      {!data ? (
        !error && "Loading reports…"
      ) : !c ? (
        <section>No {closed ? "resolved" : "active"} reports.</section>
      ) : (
        <div className="layout">
          <aside>
            {cases.map((r) => (
              <button
                className={"item " + (r === c ? "selected" : "")}
                key={r.id}
                onClick={() => select(r.id)}
              >
                <span className={"pill " + r.priority}>
                  {r.priority} priority
                </span>
                <b>
                  {r.items[0].kind} ·{" "}
                  {r.items[0].area || r.items[0].landmark || r.id.slice(0, 8)}
                </b>
                <small>
                  {r.status} · {r.items.length}{" "}
                  {r.items.length === 1 ? "report" : "reports"} · {r.count}{" "}
                  distinct {r.count === 1 ? "contact" : "contacts"}
                </small>
                {!closed && r.matches.length > 0 && (
                  <strong style={{ color: "#96500b" }}>
                    Possible match · Review
                  </strong>
                )}
                <small>{timeLabel(r.items[0].created)}</small>
                <small>
                  {r.items[0].ai.status} ·{" "}
                  {r.items[0].ai.severity || "No severity estimate"}
                </small>
              </button>
            ))}
          </aside>
          <section key={c.id} className="evidence">
            <div className="row">
              <h2>{c.status}</h2>
              <b>{c.priority} priority</b>
            </div>
            {!closed && (
              <>
                {cases
                  .filter((d) => c.matches.includes(d.id))
                  .map((d) => (
                    <div key={d.id} className="notice">
                      Possible match · {d.status} · {d.items[0].kind} ·{" "}
                      {d.items[0].area} · {timeLabel(d.items[0].observed)} ·{" "}
                      {d.items[0].note}
                      {d.status !== "NEW REPORT" && d.status !== c.status && (
                        <small>
                          {c.status === "NEW REPORT"
                            ? "Open the other incident to link this new report."
                            : "Review the different verification decisions before linking."}
                        </small>
                      )}
                      <div className="buttons">
                        <button className="light" onClick={() => select(d.id)}>
                          Inspect
                        </button>
                        <button
                          disabled={
                            busy ||
                            (d.status !== "NEW REPORT" && d.status !== c.status)
                          }
                          onClick={() =>
                            window.confirm(
                              "Link all reports and decision history to this incident? This keeps its current status.",
                            ) &&
                            update({ merge: d.id, otherVersion: d.version })
                          }
                        >
                          Link reports
                        </button>
                      </div>
                    </div>
                  ))}
              </>
            )}
            <small>Incident {c.id}</small>
            <p>
              {c.items.length} reports · {c.count} estimated independent
              contacts after phone and photo checks
            </p>
            {c.items.map((item) => (
              <article key={item.id}>
                <h3>
                  {item.kind} ·{" "}
                  {[item.area, item.landmark].filter(Boolean).join(", ") ||
                    "Area unspecified"}
                </h3>
                <small>
                  Report {item.id} {item.repeat ? "· Repeat evidence" : ""}
                </small>
                <p>{item.note}</p>
                <a href={"tel:" + item.phone}>
                  <Phone /> {item.phone}
                </a>{" "}
                · Mock verification
                <small>
                  {item.offline && <b>Delivered after reconnect · </b>}Observed{" "}
                  {timeLabel(item.observed)} ·{" "}
                  {item.savedAt && (
                    <>Saved on device {timeLabel(item.savedAt)} · </>
                  )}
                  Received {timeLabel(item.created)}
                </small>
                <Snapshot item={item} />
                <Analysis ai={item.ai} />
                {item.photo && <Photo item={item} />}
              </article>
            ))}
            {!closed && (
              <>
                <form
                  key={c.version}
                  className="decision"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.target);
                    update({ status: f.get("status"), note: f.get("note") });
                  }}
                >
                  <label>
                    Officer verification
                    <select
                      name="status"
                      defaultValue={
                        c.status === "NEW REPORT"
                          ? "UNDER VERIFICATION"
                          : c.status
                      }
                    >
                      {data.statuses.slice(1, -1).map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Decision or resolution note · optional
                    <textarea name="note" maxLength="600" />
                  </label>
                  <details>
                    <summary>
                      Team and resources used · saved on resolution
                    </summary>
                    <label>
                      Response team
                      <input name="team" maxLength={200} />
                    </label>
                    <div className="pair">
                      {["personnel", "vehicles"].map((key) => (
                        <label key={key}>
                          {key === "vehicles" ? "Vehicles" : "Personnel"}
                          <input
                            name={key}
                            type="number"
                            min="0"
                            max="100000"
                            step="1"
                          />
                        </label>
                      ))}
                    </div>
                    <label>
                      Equipment and quantities
                      <input
                        name="equipment"
                        maxLength={200}
                        placeholder="e.g. 2 pumps"
                      />
                    </label>
                  </details>
                  <div className="buttons">
                    <button disabled={busy}>Save status</button>
                    <button
                      className="light"
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        const note = e.currentTarget.form.elements.note.value;
                        if (
                          window.confirm(
                            "Mark this incident as resolved and move it to Resolved?",
                          )
                        ) {
                          if (!e.currentTarget.form.reportValidity()) return;
                          const f = new FormData(e.currentTarget.form);
                          const count = (k) =>
                            f.get(k) === "" ? null : Number(f.get(k));
                          update({
                            status: "RESOLVED",
                            note,
                            confirm: true,
                            team: f.get("team"),
                            equipment: f.get("equipment"),
                            personnel: count("personnel"),
                            vehicles: count("vehicles"),
                          });
                        }
                      }}
                    >
                      Mark as Resolved
                    </button>
                  </div>
                </form>
              </>
            )}
            <h3>Decision history</h3>
            {c.history.map((h, i) => (
              <div key={i}>
                <b>{h.status}</b> {h.note}
                <small>
                  {timeLabel(h.stamp)} · {h.actor}
                </small>
              </div>
            ))}
          </section>
        </div>
      )}
    </>
  );
}
function Helpline({ hindi }) {
  return (
    <div className="call-forest">
      <a href="tel:1926">
        <Phone /> {hindi ? "गोवा वन हेल्पलाइन" : "Goa forest helpline"} · 1926
      </a>
      <small>
        {hindi
          ? "कॉल के लिए मोबाइल नेटवर्क चाहिए। इंटरनेट की आवश्यकता नहीं है।"
          : "Voice service required. You can call without internet."}
      </small>
    </div>
  );
}

export function PhoneLogin({ dedicated }) {
  const [session, set] = useState(null),
    [number, enter] = useState(""),
    [sent, wait] = useState(false),
    [demoCode, setDemoCode] = useState(null),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const [hi, language] = useState(
    () => localStorage.getItem("public-language") === "hi",
  );
  const copy = (en, hindi) => (hi ? hindi : en);
  const send = (body) =>
    api(
      "phone",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      false,
    );
  function cache(value) {
    set(value);
    if (value?.phone)
      localStorage.setItem(
        "phone-session",
        JSON.stringify({ ...value, expires: Date.now() + 86400000 }),
      );
    else localStorage.removeItem("phone-session");
  }
  useEffect(() => {
    let active = true;
    api("phone", {}, false)
      .then((value) => {
        if (!active) return;
        set(value);
        if (!value.phone) localStorage.removeItem("phone-session");
      })
      .catch(() => {
        if (!active) return;
        const saved = JSON.parse(
          localStorage.getItem("phone-session") || "null",
        );
        set(saved?.expires > Date.now() ? saved : { mode: "offline" });
      });
    return () => {
      active = false;
    };
  }, []);
  async function logout() {
    try {
      await send({ logout: true });
    } catch {
      window.alert(
        copy("Reconnect to sign out.", "लॉग आउट करने के लिए इंटरनेट से जुड़ें।"),
      );
      return;
    }
    cache({ mode: session.mode });
    wait(false);
    enter("");
    warn("");
  }
  async function submit(e) {
    e.preventDefault();
    const code = new FormData(e.currentTarget).get("code");
    lock(true);
    warn("");
    try {
      const value = await send({ phone: number, ...(sent ? { code } : {}) });
      if (value.phone) cache(value);
      else {
        setDemoCode(value.mode === "demo" ? value.demo_code : null);
        wait(true);
      }
    } catch (err) {
      warn(copy(err.message, "नंबर, नेटवर्क और OTP जाँचकर फिर से कोशिश करें।"));
    } finally {
      lock(false);
    }
  }
  if (session?.phone)
    return (
      <Public
        key={session.phone}
        dedicated={dedicated}
        phone={session.phone}
        mode={session.mode}
        logout={logout}
      />
    );
  return (
    <main className="citizen" lang={hi ? "hi" : "en"}>
      <div className="row">
        <h2>
          <Trees /> वन-Raksha
        </h2>
        <button
          className="light"
          onClick={() => {
            localStorage.setItem("public-language", hi ? "en" : "hi");
            language(!hi);
          }}
        >
          {hi ? "English" : "हिन्दी"}
        </button>
      </div>
      <Helpline hindi={hi} />
      <form className="publicForm" onSubmit={submit}>
          {sent && demoCode && (
            <p role="status">{copy("Demo code", "डेमो कोड")} <strong>{demoCode}</strong></p>
          )}
        <h1>{copy("Mobile sign-in", "मोबाइल से लॉग इन करें")}</h1>
        {session?.mode === "demo" && (
          <div className="notice">
            {copy(
              "Demo sign-in. Enter the code shown here. This does not verify phone ownership.",
              "डेमो साइन-इन। यहाँ दिखाया गया कोड दर्ज करें। मोबाइल नंबर के मालिक की पुष्टि नहीं होती।",
            )}
          </div>
        )}
        {session?.mode === "unavailable" && (
          <p role="alert">
            {copy("SMS sign-in needs provider setup.", "SMS सेवा उपलब्ध नहीं है।")}
          </p>
        )}
        {session?.mode === "offline" && (
          <button type="button" onClick={() => window.location.reload()}>
            {copy("Reconnect and retry", "इंटरनेट से जुड़कर फिर कोशिश करें")}
          </button>
        )}
        <label>
          {copy("Indian mobile number", "मोबाइल नंबर")} (+91)
          <input
            type="tel"
            autoComplete="tel-national"
            inputMode="numeric"
            required
            pattern="[6-9][0-9]{9}"
            maxLength="10"
            value={number}
            onChange={(e) => enter(e.target.value)}
            readOnly={sent || busy}
          />
        </label>
        {sent && (
          <>
            <label>
              {copy("One-time code", "OTP")}
              <input
                required
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{4,10}"
              />
            </label>
            <button
              type="button"
              className="light"
              disabled={busy}
              onClick={() => {
                wait(false);
                warn("");
              }}
            >
              {copy(
                "Change number or request another code",
                "नंबर बदलें या नया OTP लें",
              )}
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !["demo", "sms"].includes(session?.mode)}>
          {busy
            ? "…"
            : sent
              ? copy("Verify and continue", "OTP जाँचें और आगे बढ़ें")
              : copy("Get OTP", "OTP प्राप्त करें")}
        </button>
        {!dedicated && (
          <a href="#officer">{copy("Officer sign-in", "अधिकारी लॉगिन")}</a>
        )}
      </form>
    </main>
  );
}
