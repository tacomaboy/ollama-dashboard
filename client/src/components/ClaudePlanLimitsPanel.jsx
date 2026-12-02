import { useEffect, useMemo, useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";
import { currentPlan, formatTier } from "../lib/burndown";

const LINE_COLORS = ["var(--accent)", "var(--tier-gpt)", "var(--tier-fable)", "var(--tier-opus)"];
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function windowLabel(key) {
  if (key === "5h") return "5-hour window";
  if (key === "7d") return "Weekly window";
  const opus = /^7d_(.+)$/.exec(key);
  if (opus) return `Weekly (${opus[1].replace(/_/g, " ")})`;
  return key.replace(/_/g, " ");
}

// 5h first, then 7d, then everything else alphabetically.
function rank(key) {
  if (key === "5h") return 0;
  if (key === "7d") return 1;
  return 2;
}

function sortKeys(keys) {
  return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Only windows that carry a real numeric utilization get a meter or a line.
function windowKeysOf(record) {
  const windows = record.windows ?? {};
  return sortKeys(
    Object.keys(windows).filter((k) => {
      const u = windows[k]?.utilization;
      return typeof u === "number" && Number.isFinite(u);
    }),
  );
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
  // A reading only describes the window it was taken in. Readings arrive only
  // when Claude traffic passes through Smart Context, so after a quiet
  // stretch the newest one can belong to a window that has since reset: on
  // 2026-11-29 this showed the previous week's 96% when the new week was ~28%.
  if (resetsAt && resetsAt <= now) {
    return (
      <div className="meter">
        <div className="meter-head">
          <span className="meter-label">{label}</span>
          <span className="meter-value muted">reset</span>
        </div>
        <div className="meter-track" />
        <div className="meter-foot muted">
          Reset {new Date(resetsAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}; no
          reading since. Current use is unknown until Claude traffic passes through Smart Context again.
        </div>
      </div>
    );
  }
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

export function ClaudePlanLimitsPanel() {
  const records = useLiveSeries("/dashboard-api/claude-plan-limits", "claude-plan-limits", 2000);
  const planRecords = useLiveSeries("/dashboard-api/claude-plan", "claude-plan", 1000);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // History may arrive in any order, so sort by ts rather than trusting position.
  const { latest, chartData, chartKeys, planLabel } = useMemo(() => {
    const sorted = [...records].sort((a, b) => a.ts - b.ts);
    const latest = sorted[sorted.length - 1] ?? null;

    const cutoff = Date.now() - SEVEN_DAYS_MS;
    const recent = sorted.filter((r) => r.ts >= cutoff);

    const keySet = new Set();
    for (const r of recent) for (const k of windowKeysOf(r)) keySet.add(k);

    const chartData = recent.map((r) => {
      const row = {
        label: new Date(r.ts).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric" }),
      };
      for (const k of windowKeysOf(r)) row[k] = r.windows[k].utilization * 100;
      return row;
    });

    const planLabel = planRecords.length ? formatTier(currentPlan(planRecords)?.tier) : null;

    return { latest, chartData, chartKeys: sortKeys([...keySet]), planLabel };
  }, [records, planRecords]);

  return (
    <section className="panel panel-wide">
      <div className="panel-header-row">
        <h2>Claude Plan Limits</h2>
        {planLabel && <span className="badge">{planLabel}</span>}
      </div>
      <p className="muted">
        Plan utilization exactly as Anthropic reports it, captured by Smart Context from response headers.
        Readings refresh whenever Claude traffic passes through Smart Context, which now includes desktop
        Code-tab sessions. When Claude has been idle they go stale, and a window that has reset since the
        last reading shows as reset rather than its old number.
      </p>

      {!latest && (
        <p className="muted">
          No Claude plan readings yet. They appear after a Claude CLI subagent runs through Smart Context.
        </p>
      )}

      {latest && (
        <div className="limit-block">
          <div className="meter-row">
            {windowKeysOf(latest).map((k) => (
              <Meter
                key={k}
                label={windowLabel(k)}
                percent={latest.windows[k].utilization * 100}
                resetsAt={latest.windows[k].resets_at}
                now={now}
              />
            ))}
          </div>
          <p className="muted">Last reading {new Date(latest.ts).toLocaleString()}</p>
        </div>
      )}

      {chartData.length > 1 && (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="label" />
            <YAxis domain={[0, 100]} width={40} unit="%" />
            <Tooltip />
            <Legend />
            {chartKeys.map((k, i) => (
              <Line
                key={k}
                type="monotone"
                dataKey={k}
                stroke={LINE_COLORS[i % LINE_COLORS.length]}
                name={windowLabel(k)}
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
