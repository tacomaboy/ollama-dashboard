import { useEffect, useMemo, useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";

// Codex tracks the main plan allowance under limit_id "codex" and gives some
// models their own bucket (e.g. "codex_bengalfox" / GPT-5.3-Codex-Spark).
// They are unrelated allowances, so each gets its own meters and its own line.
const MAIN_LIMIT_ID = "codex";
const LINE_COLORS = ["var(--accent)", "var(--tier-gpt)", "var(--tier-fable)", "var(--tier-opus)"];

function limitLabel(record) {
  if (record.limitId === MAIN_LIMIT_ID) return "Plan allowance";
  return record.limitName ?? record.limitId;
}

function windowLabel(minutes) {
  if (!minutes) return "Limit";
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 7 ? "Weekly" : `${days}-day`;
  }
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

function countdown(resetsAt, now) {
  if (!resetsAt) return null;
  const ms = resetsAt - now;
  if (ms <= 0) return "resetting";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  if (hours >= 24) return `resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `resets in ${hours}h ${minutes}m`;
  return `resets in ${minutes}m`;
}

function meterColor(percent) {
  if (percent >= 90) return "var(--bad)";
  if (percent >= 70) return "var(--warn)";
  return "var(--good)";
}

function Meter({ label, percent, resetsAt, now }) {
  if (percent == null) return null;
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div className="meter">
      <div className="meter-head">
        <span className="meter-label">{label}</span>
        <span className="meter-value" style={{ color: meterColor(clamped) }}>
          {Math.round(clamped)}%
        </span>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${clamped}%`, background: meterColor(clamped) }} />
      </div>
      <div className="meter-foot muted">{countdown(resetsAt, now) ?? "reset time unknown"}</div>
    </div>
  );
}

export function CodexRateLimitPanel() {
  const records = useLiveSeries("/dashboard-api/codex-rate-limits", "codex-rate-limits", 5000);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // History is appended in file-discovery order, not chronological order, so
  // everything here sorts by ts rather than trusting array position.
  const { limits, chartData, planType } = useMemo(() => {
    const sorted = [...records].sort((a, b) => a.ts - b.ts);

    const latestById = new Map();
    for (const r of sorted) latestById.set(r.limitId ?? MAIN_LIMIT_ID, r);
    const limits = [...latestById.values()].sort((a, b) => {
      if (a.limitId === MAIN_LIMIT_ID) return -1;
      if (b.limitId === MAIN_LIMIT_ID) return 1;
      return limitLabel(a).localeCompare(limitLabel(b));
    });

    const rows = sorted.map((r) => ({
      label: new Date(r.ts).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric" }),
      [r.limitId ?? MAIN_LIMIT_ID]: r.primaryUsedPercent,
    }));

    // plan_type is absent on the per-model buckets, so take the newest one
    // that actually reports it.
    let planType = null;
    for (const r of sorted) if (r.planType) planType = r.planType;

    return { limits, chartData: rows, planType };
  }, [records]);

  return (
    <section className="panel panel-wide">
      <div className="panel-header-row">
        <h2>ChatGPT Plan Limits (Codex)</h2>
        {planType && <span className="badge">{planType}</span>}
      </div>
      <p className="muted">
        Percentage of the ChatGPT plan allowance used, as reported by Codex itself. Values update
        only when Codex takes a turn, so while it sits idle they go stale rather than wrong.
      </p>

      {limits.length === 0 && <p className="muted">No Codex rate-limit data captured yet.</p>}

      {limits.map((limit) => (
        <div key={limit.limitId ?? MAIN_LIMIT_ID} className="limit-block">
          <div className="limit-title">{limitLabel(limit)}</div>
          <div className="meter-row">
            <Meter
              label={`${windowLabel(limit.primaryWindowMinutes)} window`}
              percent={limit.primaryUsedPercent}
              resetsAt={limit.primaryResetsAt}
              now={now}
            />
            <Meter
              label={`${windowLabel(limit.secondaryWindowMinutes)} window`}
              percent={limit.secondaryUsedPercent}
              resetsAt={limit.secondaryResetsAt}
              now={now}
            />
          </div>
          <p className="muted">
            Last seen {new Date(limit.ts).toLocaleString()}
            {limit.rateLimitReached ? ` -- limit hit (${limit.rateLimitReached})` : ""}
          </p>
        </div>
      ))}

      {chartData.length > 1 && (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="label" />
            <YAxis domain={[0, 100]} width={40} unit="%" />
            <Tooltip />
            <Legend />
            {limits.map((limit, i) => (
              <Line
                key={limit.limitId ?? MAIN_LIMIT_ID}
                type="monotone"
                dataKey={limit.limitId ?? MAIN_LIMIT_ID}
                stroke={LINE_COLORS[i % LINE_COLORS.length]}
                name={`${limitLabel(limit)} (${windowLabel(limit.primaryWindowMinutes).toLowerCase()})`}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}
