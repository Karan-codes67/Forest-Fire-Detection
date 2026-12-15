import React, { useState, useEffect } from "react";
import { Bell } from "lucide-react";
import { api } from "./Community";

export function Deliveries({ open, viewHeatmap }) {
  const [items, set] = useState(null),
    [expanded, show] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const data = await api("deliveries");
        if (active) {
          set(data.items);
          warn("");
        }
      } catch (e) {
        if (active) warn(e.message);
      }
    }
    refresh();
    const timer = setInterval(refresh, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function read(id, onOpen = open) {
    try {
      await api("deliveries/" + id, { method: "POST" });
      set((previous) => previous.filter((i) => i.id !== id));
      show(false);
      onOpen(id);
    } catch (e) {
      warn(e.message);
    }
  }
  return (
    <div className="arrival">
      <button aria-expanded={expanded} onClick={() => show(!expanded)}>
        <Bell />{" "}
        <span aria-live="polite">
          {error ? "!" : (items?.length ?? "…")} pending
        </span>
      </button>
      {expanded && (
        <section>
          <h3>Reports delivered after reconnecting</h3>
          {error && <p role="alert">{error}</p>}
          {items?.length === 0 && <p>All caught up</p>}
          {items?.map((r) => (
            <div key={r.id} className="delivery-item">
              <p>{r.kind} · {new Date(r.created * 1000).toLocaleString("en-IN")}</p>
              <button onClick={() => read(r.id)}>Open report</button>{" "}
              {Number.isFinite(r.lat) && Number.isFinite(r.lng) ? (
                <button onClick={() => read(r.id, () => viewHeatmap(r))}>
                  View on heatmap
                </button>
              ) : (
                <small>No map location provided</small>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function elapsed(start, end) {
  if (!start || !end || end < start) return "Unrecorded";
  const minutes = Math.floor((end - start) / 60000);
  return minutes < 1
    ? "Under 1 min"
    : Math.floor(minutes / 60) + " h " + (minutes % 60) + " min";
}

function IncidentStatusChart({ cases }) {
  const counts = new Map();
  for (const { status } of cases) {
    counts.set(status, (counts.get(status) || 0) + 1);
  }
  const colors = ["#117a65", "#4559a6", "#bd592c", "#8353a0", "#237ba1", "#a07a19", "#aa4364", "#536c77"];
  const categories = [...counts].sort(([a], [b]) => a.localeCompare(b));
  let offset = 0;
  const slices = categories.map(([status, count], index) => {
    const start = offset;
    offset += count;
    const color = colors[index % colors.length];
    return { status, count, color, stop: `${color} ${start / cases.length}turn ${offset / cases.length}turn` };
  });

  return (
    <section className="summary-chart">
      <h2>Community incidents by status</h2>
      {slices.length ? (
        <div className="summary-chart-body">
          <div
            className="summary-pie"
            aria-hidden="true"
            style={{ background: `conic-gradient(${slices.map((slice) => slice.stop).join(",")})` }}
          />
          <ul aria-label="Incident status counts">
            {slices.map(({ status, count, color }) => (
              <li key={status}>
                <span className="summary-swatch" style={{ backgroundColor: color }} />
                <span>{status}</span>
                <strong>{count}</strong>
                <span>{Math.round((count / cases.length) * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p>No community incidents to chart yet.</p>}
    </section>
  );
}

export function Summary({ records }) {
  const [cases, set] = useState(null),
    [error, warn] = useState("");
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const data = await api("cases");
        if (active) {
          set(data.cases);
          warn("");
        }
      } catch (e) {
        if (active) warn(e.message);
      }
    }
    refresh();
    const timer = setInterval(refresh, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  if (!cases) return <p>{error || "Loading reports…"}</p>;
  const resolved = cases.filter((c) => c.status === "RESOLVED");
  return (
    <>
      <div className="heading">
        <h1>Report summary</h1>
        <p>
          {cases.reduce((n, c) => n + c.items.length, 0)} submissions ·{" "}
          {cases.length} community incidents · {resolved.length} resolved
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      <IncidentStatusChart cases={cases} />
      <section className="summary-table">
        <h2>Community incidents</h2>
        <p>
          Resolution time runs from the first server receipt to the officer’s
          resolution.
        </p>
        <table>
          <thead>
            <tr>
              {[
                "Incident",
                "Reports",
                "Status",
                "Resolution time",
                "Team",
                "Personnel",
                "Vehicles",
                "Equipment",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cases.map((c) => {
              const d = c.deployment || {},
                end = c.history.find((h) => h.status === "RESOLVED");
              return (
                <tr key={c.id}>
                  <td>
                    {c.items[0].area || c.items[0].kind}
                    <small>{c.id.slice(0, 8)}</small>
                  </td>
                  <td>{c.items.length}</td>
                  <td>{c.status}</td>
                  <td>
                    {end
                      ? elapsed(c.items[0].created * 1000, end.stamp * 1000)
                      : "Open"}
                  </td>
                  <td>{d.team || "Unrecorded"}</td>
                  <td>{d.personnel ?? "Unrecorded"}</td>
                  <td>{d.vehicles ?? "Unrecorded"}</td>
                  <td>{d.equipment || "Unrecorded"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!cases.length && <p>No community reports yet.</p>}
        <h2>Forest incidents</h2>
        {records.map((r) => (
          <div key={r.id}>
            <b>
              {r.name} · {r.status}
            </b>
            <p>
              Teams used:{" "}
              {[
                ...new Set(
                  r.events
                    .filter((e) => e.action === "Assign")
                    .map((e) => e.team),
                ),
              ].join(", ") || "Unrecorded"}{" "}
              · Time to closure:{" "}
              {r.status === "Closed"
                ? elapsed(
                    Date.parse(r.events[0].received),
                    Date.parse(
                      r.events.findLast((e) => e.action === "Close")?.received,
                    ),
                  )
                : "Open"}
            </p>
          </div>
        ))}
        {!records.length && <p>No synced forest incidents.</p>}
      </section>
    </>
  );
}
