import { useEffect, useMemo, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { subscribe } from "../lib/wsClient";

const WINDOWS = [
  { key: "hour", label: "Past hour" },
  { key: "day", label: "Past day" },
  { key: "week", label: "Past week" },
  { key: "month", label: "Past month" },
];

function coverageColor(coverage) {
  if (coverage >= 0.9) return "var(--good)";
  if (coverage >= 0.5) return "var(--warn)";
  return "var(--bad)";
}

export function GpuEnergyPanel() {
  const [data, setData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/dashboard-api/gpu-energy")
      .then((res) => res.json())
      .then((json) => {
        // The route answers 503 with an {error} body until the monitor has
        // started, so check for the real shape rather than just truthiness.
        if (!cancelled && json && json.windows) setData(json);
      })
      .catch(() => {});
    const unsubscribe = subscribe("gpu-energy", (payload) => {
      if (payload && payload.windows) setData(payload);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const hourlyData = useMemo(
    () =>
      (data?.hourly ?? []).map((entry) => ({
        label: new Date(entry.hourStart).toLocaleString([], {
          month: "numeric",
          day: "numeric",
          hour: "numeric",
        }),
        kWh: entry.kWh,
      })),
    [data],
  );

  const seconds = data ? Math.round(data.sampleIntervalMs / 1000) : null;

  return (
    <section className="panel panel-wide">
      <div className="panel-header-row">
        <h2>GPU Energy Use</h2>
      </div>
      <p className="muted">
        Integrated from <code>nvidia-smi</code> power draw, sampled
        {seconds ? ` every ${seconds}s` : ""}. Coverage is how much of each window was actually
        measured -- gaps are skipped, so a low-coverage figure is a floor.
      </p>

      {!data && <p className="muted">Waiting for the first power sample...</p>}

      {data && (
        <>
          <div className="stat-row">
            {WINDOWS.map(({ key, label }) => {
              const w = data.windows?.[key];
              const coverage = w?.coverage ?? 0;
              return (
                <div className="stat" key={key}>
                  <div className="stat-value">{(w?.kWh ?? 0).toFixed(3)} kWh</div>
                  <div className="stat-label">{label}</div>
                  <div className="stat-sub" style={{ color: coverageColor(coverage) }}>
                    {Math.round(coverage * 100)}% measured
                  </div>
                </div>
              );
            })}
            {typeof data.ratePerKwh === "number" && (
              <div className="stat">
                <div className="stat-value">
                  ${((data.windows?.month?.kWh ?? 0) * data.ratePerKwh).toFixed(2)}
                </div>
                <div className="stat-label">Est. monthly cost</div>
                <div className="stat-sub muted">at ${data.ratePerKwh}/kWh</div>
              </div>
            )}
          </div>

          {hourlyData.length >= 2 && (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={hourlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" />
                <YAxis width={64} unit=" kWh" />
                <Tooltip formatter={(value) => `${Number(value).toFixed(3)} kWh`} />
                <Bar dataKey="kWh" fill="var(--accent)" name="Energy" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </>
      )}
    </section>
  );
}
