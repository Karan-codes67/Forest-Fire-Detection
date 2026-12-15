import React, { useState, useEffect, useRef } from "react";
import L from "leaflet";
import { api } from "./Community";
const when = (t) =>
  t
    ? new Date(t * 1000).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      }) + " IST"
    : "No update";
const post = (body) =>
  api("intelligence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const point = (p) => [+p.lat, +p.lng];
const nearby = (a, b) =>
  b.lat != null &&
  Math.abs(a.observed - b.observed) <= 21600 &&
  L.latLng(point(a)).distanceTo(point(b)) <= 2000;
const colors = {
  Low: "#198459",
  Moderate: "#b58a08",
  High: "#dc5d0a",
  "Very high": "#a81535",
};
const SAT_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SAT_LABELS_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

function createHeatLayer(points) {
  const HeatLayer = L.Layer.extend({
    onAdd(map) {
      this._map = map;
      this._canvas = L.DomUtil.create("canvas", "leaflet-zoom-animated");
      this._canvas.style.pointerEvents = "none";
      this._canvas.style.position = "absolute";
      map.getPanes().overlayPane.appendChild(this._canvas);
      map.on("moveend zoomend resize", this._draw, this);
      this._draw();
    },
    onRemove(map) {
      map.off("moveend zoomend resize", this._draw, this);
      this._canvas?.remove();
    },
    _draw() {
      const map = this._map;
      if (!map || !this._canvas) return;
      const size = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(this._canvas, topLeft);
      this._canvas.width = size.x;
      this._canvas.height = size.y;
      const ctx = this._canvas.getContext("2d");
      ctx.clearRect(0, 0, size.x, size.y);
      if (!points.length) return;

      const zoom = map.getZoom();
      const radius = Math.max(10, Math.min(28, 6 + zoom * 1.6));
      const pad = radius * 2;
      const shadow = document.createElement("canvas");
      shadow.width = size.x;
      shadow.height = size.y;
      const sctx = shadow.getContext("2d");

      for (const h of points) {
        const pt = map.latLngToContainerPoint([+h.lat, +h.lng]);
        if (
          pt.x < -pad ||
          pt.y < -pad ||
          pt.x > size.x + pad ||
          pt.y > size.y + pad
        )
          continue;
        const weight = 1 + Math.log1p(Math.max(0, Number(h.frp) || 0));
        const alpha = Math.min(0.65, 0.14 + weight * 0.08);
        const grad = sctx.createRadialGradient(
          pt.x,
          pt.y,
          0,
          pt.x,
          pt.y,
          radius,
        );
        grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        sctx.fillStyle = grad;
        sctx.beginPath();
        sctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        sctx.fill();
      }

      const img = sctx.getImageData(0, 0, size.x, size.y);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        const t = a / 255;
        if (t < 0.35) {
          d[i] = 255;
          d[i + 1] = Math.round(180 + (t / 0.35) * 40);
          d[i + 2] = 30;
          d[i + 3] = Math.round(a * 0.85);
        } else if (t < 0.7) {
          const k = (t - 0.35) / 0.35;
          d[i] = 255;
          d[i + 1] = Math.round(160 - k * 105);
          d[i + 2] = 15;
          d[i + 3] = Math.round(Math.min(230, a * 0.95));
        } else {
          const k = (t - 0.7) / 0.3;
          d[i] = 255;
          d[i + 1] = Math.round(55 + k * 175);
          d[i + 2] = Math.round(15 + k * 110);
          d[i + 3] = Math.round(Math.min(245, a));
        }
      }
      ctx.putImageData(img, 0, 0);
    },
  });
  return new HeatLayer();
}

function MapPanel({ data, reports, records, hot, select, zone, day, focus }) {
  const el = useRef(),
    mapRef = useRef(),
    baseRef = useRef(),
    overlayRef = useRef(),
    rendererRef = useRef(),
    fittedRef = useRef(false),
    [failed, setFailed] = useState(false),
    [basemap, setBasemap] = useState("satellite"),
    [showHeat, setShowHeat] = useState(true),
    [showDots, setShowDots] = useState(true),
    [showWeather, setShowWeather] = useState(true);

  useEffect(() => {
    const m = L.map(el.current, { preferCanvas: true }).setView(
      [22.5, 79.0],
      5,
    );
    mapRef.current = m;
    baseRef.current = L.layerGroup().addTo(m);
    overlayRef.current = L.layerGroup().addTo(m);
    rendererRef.current = L.canvas({ padding: 0.5 });
    return () => {
      m.remove();
      mapRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const m = mapRef.current,
      base = baseRef.current;
    if (!m || !base) return;
    base.clearLayers();
    setFailed(false);
    if (basemap === "satellite") {
      L.tileLayer(SAT_URL, {
        attribution: "Esri World Imagery",
        maxZoom: 18,
      })
        .on("tileerror", () => setFailed(true))
        .addTo(base);
      L.tileLayer(SAT_LABELS_URL, {
        attribution: "Esri Reference",
        maxZoom: 18,
      }).addTo(base);
    } else {
      L.tileLayer(OSM_URL, {
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19,
      })
        .on("tileerror", () => setFailed(true))
        .addTo(base);
    }
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    const point = [focus.lat, focus.lng];
    fittedRef.current = true;
    setShowHeat(true);
    map.setView(point, 10);
    const marker = L.marker(point).bindPopup("Reported location").addTo(map);
    el.current.scrollIntoView({ block: "nearest" });
    return () => marker.remove();
  }, [focus]);

  useEffect(() => {
    const m = mapRef.current,
      group = overlayRef.current,
      renderer = rendererRef.current;
    if (!m || !group) return;
    group.clearLayers();

    if (data.boundary) {
      const border = L.geoJSON(data.boundary, {
        style: {
          color: basemap === "satellite" ? "#8bf2b8" : "#245647",
          weight: 1.8,
          fillOpacity: 0.02,
        },
      }).addTo(group);
      if (!fittedRef.current) {
        m.fitBounds(border.getBounds(), { padding: [16, 16] });
        fittedRef.current = true;
      }
    }

    if (showHeat && hot.length) {
      createHeatLayer(hot).addTo(group);
    }

    function dot(p, color, label, click, radius = 5) {
      const text = document.createElement("span");
      text.textContent = label;
      const marker = L.circleMarker(point(p), {
        renderer,
        color: "#fff",
        weight: 1.2,
        fillColor: color,
        fillOpacity: 0.92,
        radius,
      })
        .addTo(group)
        .bindTooltip(text);
      marker.on("click", () => {
        marker.openTooltip();
        click?.();
      });
    }

    if (showWeather) {
      for (const z of data.cache.weather?.value || [])
        dot(
          z,
          colors[z.days[day]?.level] || "#777",
          z.name + " · " + (z.days[day]?.level || "Unknown"),
          () => zone(z.name),
          10,
        );
    }
    if (showDots) {
      for (const h of hot)
        dot(
          h,
          "#ff5722",
          `${h.platform} · FRP ${h.frp ?? "?"} MW · ${when(h.observed)}`,
          () => select(h.id),
          4,
        );
    }
    for (const r of records)
      if (r.events?.[0]?.lat != null)
        dot(r.events[0], "#10b981", r.name + " · " + r.status, null, 7);
    for (const r of reports)
      if (r.lat != null)
        dot(
          r,
          "#3b82f6",
          r.kind + " · " + r.id.slice(0, 8) + " · " + r.status,
          null,
          7,
        );
  }, [
    data,
    records,
    reports,
    day,
    hot,
    basemap,
    showHeat,
    showDots,
    showWeather,
  ]);

  return (
    <div className="map">
      <div className="buttons" style={{ marginBottom: 8 }}>
        <button
          type="button"
          className={basemap === "satellite" ? "" : "light"}
          onClick={() => setBasemap("satellite")}
        >
          Satellite view
        </button>
        <button
          type="button"
          className={basemap === "street" ? "" : "light"}
          onClick={() => setBasemap("street")}
        >
          Street map
        </button>
        <button
          type="button"
          className={showHeat ? "" : "light"}
          onClick={() => setShowHeat((v) => !v)}
        >
          Heatmap ({hot.length})
        </button>
        <button
          type="button"
          className={showDots ? "" : "light"}
          onClick={() => setShowDots((v) => !v)}
        >
          Hotspot markers
        </button>
        <button
          type="button"
          className={showWeather ? "" : "light"}
          onClick={() => setShowWeather((v) => !v)}
        >
          Weather zones
        </button>
      </div>
      <div ref={el} style={{ height: 480 }} />
      {failed && (
        <small>
          Satellite/base tiles unavailable. Observation markers and heatmap
          remain visible.
        </small>
      )}
    </div>
  );
}
function Recovery({ record, history, load }) {
  const [threshold, cut] = useState("");
  const [dates, list] = useState([]),
    [msg, tell] = useState(""),
    [busy, lock] = useState(false);
  const { lat, lng } = record.events[0];
  async function run(form) {
    lock(true);
    tell("");
    try {
      if (form) {
        await post({
          forest: record.id,
          lat,
          lng,
          ...Object.fromEntries(form),
        });
        await load();
      } else {
        const r = await api("imagery?lat=" + lat + "&lng=" + lng);
        list(r.dates);
        if (r.dates.length < 2) tell("Too few scenes available.");
      }
    } catch (e) {
      tell(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <section>
      <h2>Vegetation follow-up</h2>
      <p>
        Sentinel-2 · 1 km square around {lat}, {lng}. Compare clear dates and
        check changes against field visits. Cloud, terrain shadows and seasonal
        differences can affect results.
      </p>
      <button disabled={busy} onClick={() => run()}>
        Find available dates
      </button>
      {dates.length > 1 && (
        <form
          className="buttons"
          onSubmit={(e) => {
            e.preventDefault();
            run(new FormData(e.currentTarget));
          }}
        >
          {["before", "after"].map((key, i) => (
            <label key={key}>
              {i ? "Later" : "Baseline"}
              <select name={key} defaultValue={dates[1 - i]}>
                {dates.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          ))}
          <button disabled={busy}>Compare and save</button>
        </form>
      )}
      {busy && <p>Reading satellite data… This may take a minute.</p>}
      {msg && <p role="alert">{msg}</p>}
      {history.length > 0 && (
        <label>
          Optional locally calibrated dNBR threshold
          <input
            type="number"
            min="0"
            max="2"
            step="any"
            placeholder="Leave blank without local calibration"
            value={threshold}
            onChange={(e) => cut(e.target.value)}
          />
        </label>
      )}
      {history.map((h) => (
        <div key={h.before + h.after}>
          <div className="buttons">
            {h.images.map((v, i) => (
              <div key={i}>
                <img src={"data:image/png;base64," + v} alt="NDVI land cover" />
                <small>
                  {i ? h.after : h.before} · NDVI {i ? h.post : h.pre}
                </small>
              </div>
            ))}
          </div>
          <b>
            NDVI change {h.change} · dNBR {h.dnbr} · {h.coverage}% comparable
            land
          </b>
          <small>
            Green indicates higher vegetation index. Grey pixels were excluded.
            NBR {h.nbrBefore} → {h.nbrAfter}. These changes alone cannot confirm
            burning or recovery.
          </small>
          <small>{h.scenes.join(" / ")}</small>
          {h.changes &&
            threshold !== "" &&
            +threshold > 0 &&
            +threshold <= 2 && (
              <p>
                {(
                  h.changes.filter((v) => v >= +threshold).length * 0.04
                ).toFixed(2)}{" "}
                ha of comparable pixels meet this threshold. Screening estimate
                only. Verify the affected area in the field.
              </p>
            )}
        </div>
      ))}
    </section>
  );
}
export default function Intelligence({ records, save, focus }) {
  const [data, set] = useState(null),
    [msg, tell] = useState(""),
    [busy, lock] = useState(false),
    [selected, select] = useState(""),
    [name, zone] = useState("Bhopal"),
    [day, pick] = useState(0),
    [range, period] = useState(7),
    [forest, choose] = useState(""),
    [tab, open] = useState("Monitor");
  useEffect(() => {
    if (focus) open("Monitor");
  }, [focus]);
  async function load() {
    const [intel, inbox] = await Promise.all([
      api("intelligence"),
      api("cases"),
    ]);
    set({
      ...intel,
      reports: inbox.cases.flatMap((c) =>
        c.items.map((x) => ({ ...x, status: c.status, priority: c.priority })),
      ),
    });
  }
  async function act(fn) {
    lock(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(e.message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    act(load);
    const timer = setInterval(
      () => load().catch((e) => tell(e.message)),
      300000,
    );
    return () => clearInterval(timer);
  }, []);
  async function pdf(key) {
    const url = URL.createObjectURL(await api("brief/" + key));
    const a = document.createElement("a");
    a.href = url;
    a.download = "VanRaksha-" + key + ".pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const head = (
    <>
      <div className="row heading">
        <h1>All-India fire intelligence</h1>
        <button disabled={busy} onClick={() => act(load)}>
          Refresh data
        </button>
      </div>
      <div className="buttons">
        {["Monitor", "Recovery", "Briefings"].map((k) => (
          <button
            key={k}
            aria-pressed={tab === k}
            className={tab === k ? "" : "light"}
            onClick={() => open(k)}
          >
            {k}
          </button>
        ))}
      </div>
      {busy && <p>Working…</p>}
      {msg && <p role="alert">{msg}</p>}
    </>
  );
  if (!data) return head;
  const { reports, cache, links } = data;
  const hot = data.hotspots.filter(
    (h) => !range || Date.now() / 1000 - h.observed < range * 86400,
  );
  const h = hot.find((x) => x.id === selected) || hot[0];
  const matches = h ? reports.filter((x) => nearby(h, x)) : [];
  const candidates = h
    ? records.filter((r) =>
        r.events.some((e) =>
          nearby(h, { ...e, observed: Date.parse(e.observed) / 1000 }),
        ),
      )
    : [];
  const sites = cache.weather?.value || [],
    z = sites.find((x) => x.name === name) || sites[0],
    current = z?.current;
  const record = records.find((r) => r.id === forest);
  const menu = (
    <label>
      Forest incident
      <select value={forest} onChange={(e) => choose(e.target.value)}>
        <option value="">
          {records.length ? "Select an incident" : "No synced forest incidents"}
        </option>
        {records.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {r.id.slice(0, 8)}
          </option>
        ))}
      </select>
    </label>
  );
  function link(source) {
    const saved = links.filter((l) => l.source === source);
    return (
      <>
        {saved.map((l) => (
          <small key={l.forest}>
            Linked to {records.find((r) => r.id === l.forest)?.name || l.forest}{" "}
            · {when(l.stamp)} · {l.actor.slice(0, 8)}
          </small>
        ))}
        {record && !saved.some((l) => l.forest === forest) && (
          <button
            disabled={busy}
            className="light"
            onClick={() =>
              act(async () => {
                await post({ source, forest });
                await load();
              })
            }
          >
            Link to {record.name}
          </button>
        )}
      </>
    );
  }
  async function create() {
    const id = h.id
      .slice(0, 32)
      .replace(/^(........)(....)(....)(....)(.*)$/, "$1-$2-$3-$4-$5");
    if (
      !window.confirm(
        "Create a possible fire record for this satellite observation? Check nearby incidents first.",
      )
    )
      return;
    await save({
      id,
      incident: id,
      action: "Create",
      name: "VIIRS · " + h.id.slice(0, 8),
      lat: h.lat,
      lng: h.lng,
      observed: new Date(h.observed * 1000).toISOString(),
      source: "Satellite alert",
      kind: "Possible fire",
      note: "Unverified NASA FIRMS " + h.platform + " · " + h.id,
    });
    choose(id);
    tell(
      "Submitted to the forest sync queue. Check Forest incidents for delivery and select the synced record to link evidence.",
    );
  }
  return (
    <div className="intel">
      {head}
      {tab === "Briefings" ? (
        <section>
          <h2>Weekly officer briefings</h2>
          <p>
            Generated from local records. Archived weeks end Monday at 00:00
            IST. Data gaps may affect counts.
          </p>
          {["current", ...data.weeks.map((w) => w.week)].map((k) => (
            <button key={k} disabled={busy} onClick={() => act(() => pdf(k))}>
              Download PDF ·{" "}
              {k === "current" ? "Last seven days" : "Week ending " + k}
            </button>
          ))}
        </section>
      ) : tab === "Recovery" ? (
        <>
          {menu}
          {record && (
            <Recovery
              key={record.id}
              record={record}
              history={data.recovery.filter((h) => h.forest === record.id)}
              load={load}
            />
          )}
        </>
      ) : (
        <>
          <section>
            <div className="row">
              <h3>{hot.length} satellite observations</h3>
              <select
                aria-label="Satellite history"
                style={{ width: "auto" }}
                value={range}
                onChange={(e) => period(+e.target.value)}
              >
                <option value="1">Last 24 hours</option>
                <option value="7">Last 7 days</option>
                <option value="0">Latest 8,000 saved</option>
              </select>
            </div>
            <MapPanel {...{ data, reports, records, hot, select, zone, day, focus }} />
            <p>
              Heat / Orange · VIIRS thermal　 Blue · public reports　 Green ·
              forest incidents　 Large circles · weather outlook
            </p>
            <small>
              Esri World Imagery · NASA FIRMS / LANCE · India boundary via
              geoBoundaries. Satellite passes may miss fires or arrive late.
              Thermal anomalies require review.
            </small>
            <div className="buttons">
              {["J1", "J2", "SUOMI", "weather"].map((k) => (
                <small key={k}>
                  {k} · {cache[k]?.error ? "Unavailable · last success " : ""}
                  {when(cache[k]?.stamp)}{" "}
                  {typeof cache[k]?.value === "number"
                    ? " · " + cache[k].value + " in feed"
                    : ""}
                </small>
              ))}
            </div>
          </section>
          <div className="intelgrid">
            <section>
              <h2>Satellite review</h2>
              {!h ? (
                <p>No observations in this period. Check feed times above.</p>
              ) : (
                <>
                  <select
                    aria-label="Observation"
                    value={h.id}
                    onChange={(e) => select(e.target.value)}
                  >
                    {(hot.slice(0, 300).some((x) => x.id === h.id)
                      ? hot.slice(0, 300)
                      : [h, ...hot.slice(0, 299)]
                    ).map((x) => (
                      <option key={x.id} value={x.id}>
                        {reports.some((r) => nearby(x, r))
                          ? "Possible match · "
                          : ""}
                        {when(x.observed)} · {x.id.slice(0, 6)}
                      </option>
                    ))}
                  </select>
                  <b>
                    {h.platform} · {h.lat}, {h.lng} ·{" "}
                    {h.daynight === "D"
                      ? "Day"
                      : h.daynight === "N"
                        ? "Night"
                        : "Unknown"}
                  </b>
                  <p>
                    Confidence{" "}
                    {{ l: "low", n: "nominal", h: "high" }[h.confidence] ||
                      h.confidence}{" "}
                    · Radiative power {h.frp ?? "unknown"} MW
                  </p>
                  <h3>{matches.length} possible public matches</h3>
                  <small>
                    Within 2 km and six hours of observation. Review the
                    evidence before linking. Nearby forest records:{" "}
                    {candidates.map((r) => r.name).join(", ") || "none"}.
                  </small>
                  {menu}
                  {link(h.id)}
                  {matches.map((r) => (
                    <div key={r.id}>
                      <b>
                        {r.kind} · {r.id.slice(0, 8)} · {r.priority} priority
                      </b>
                      <p>
                        {when(r.observed)} · {r.ai.status} · {r.status}
                      </p>
                      {link(r.id)}
                    </div>
                  ))}
                  {!links.some((l) => l.source === h.id) &&
                    !records.some(
                      (r) =>
                        r.events[0].id.replaceAll("-", "") ===
                        h.id.slice(0, 32),
                    ) && (
                      <button disabled={busy} onClick={() => act(create)}>
                        Create forest incident
                      </button>
                    )}
                </>
              )}
            </section>
            <section>
              <h2>Weather outlook</h2>
              {!z ? (
                <p>Waiting for weather data.</p>
              ) : (
                <>
                  <select
                    aria-label="Weather location"
                    value={name}
                    onChange={(e) => zone(e.target.value)}
                  >
                    {sites.map((x) => (
                      <option key={x.name}>{x.name}</option>
                    ))}
                  </select>
                  <p>Open-Meteo · {current.time.replace("T", " ")} IST</p>
                  <b>
                    {current.temperature_2m} °C · {current.relative_humidity_2m}
                    % humidity · {current.precipitation} mm rain
                  </b>
                  <p>
                    Wind {current.wind_speed_10m} km/h from{" "}
                    {current.wind_direction_10m}° · Gusts{" "}
                    {current.wind_gusts_10m} km/h · Clouds {current.cloud_cover}
                    %
                  </p>
                  <h3>Relative fire weather · seven days</h3>
                  <small>
                    Choose a day to update all {sites.length} sites across
                    India. Maximum temperature, minimum humidity, maximum wind
                    and total precipitation shown below.
                  </small>
                  {z.days.map((d, i) => (
                    <button
                      key={d.time}
                      className="item"
                      style={{
                        borderLeft: "5px solid " + (colors[d.level] || "#aaa"),
                        background: i === day ? "#eef5ed" : "white",
                        padding: 8,
                      }}
                      onClick={() => pick(i)}
                    >
                      {d.time} · {d.level} {d.score ?? "–"}
                      <small>
                        {d.temperature_2m_max} °C · {d.relative_humidity_2m_min}
                        % · {d.wind_speed_10m_max} km/h · {d.precipitation_sum}{" "}
                        mm
                      </small>
                    </button>
                  ))}
                  <small>
                    Experimental comparison with the previous 30 days. Equal
                    weights, four 25-point bands. A high score means relatively
                    hot, dry or windy conditions at this site. It does not
                    predict ignition.
                  </small>
                </>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
