import { useEffect, useMemo, useState } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceArea,
} from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";
import {
  FIVE_HOUR_MS,
  SEVEN_DAY_MS,
  currentWindow,
  currentWeeklyWindow,
  buildBurndown,
  lockoutStats,
  codexSeriesForWindow,
  formatCountdown,
  currentPlan,
  formatTier,
} from "../lib/burndown";

const RANGES = {
  "5 hour": { ms: FIVE_HOUR_MS, minutes: 300, claudeType: "five_hour" },
  weekly: { ms: SEVEN_DAY_MS, minutes: 10080, claudeType: "seven_day" },
};

function pctThroughWindow(ts, window) {
  return ((ts - window.start) / (window.end - window.start)) * 100;
}

function axisLabel(pct, window) {
  const ts = window.start + (pct / 100) * (window.end - window.start);
  const spansDays = window.end - window.start > 24 * 3_600_000;
  return new Date(ts).toLocaleString(
    [],
    spansDays ? { month: "numeric", day: "numeric" } : { hour: "numeric", minute: "2-digit" },
  );
}

// Both charts plot remaining-against-elapsed on the same 0-100 axes, so the
// straight 100->0 diagonal is the pace that exactly exhausts the window at
// reset: above it you're fine, below it you run out early.
function paceSeries() {
  return [
    { x: 0, pace: 100 },
    { x: 100, pace: 0 },
  ];
}

function mergeOnX(actual, pace) {
  const byX = new Map();
  for (const p of pace) byX.set(p.x, { x: p.x, pace: p.pace });
  for (const a of actual) {
    const row = byX.get(a.x) ?? { x: a.x };
    row.remaining = a.remaining;
    byX.set(a.x, row);
  }
  return [...byX.values()].sort((a, b) => a.x - b.x);
}

function BurndownChart({ title, subtitle, rows, window, dangerBand, now, emptyNote }) {
  const remainingNow = [...rows].reverse().find((r) => r.remaining != null)?.remaining;
  const elapsedPct = Math.min(100, Math.max(0, pctThroughWindow(now, window)));

  return (
    <div className="burndown-chart">
      <div className="burndown-head">
        <span className="burndown-title">{title}</span>
        <span className="burndown-remaining">
          {remainingNow == null ? "--" : `${Math.max(0, Math.round(remainingNow))}% left`}
        </span>
      </div>
      <div className="muted burndown-sub">{subtitle}</div>
      {rows.length < 2 ? (
        <p className="muted">{emptyNote}</p>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={rows}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            {dangerBand && (
              <ReferenceArea
                y1={dangerBand.low}
                y2={dangerBand.high}
                fill="var(--bad)"
                fillOpacity={0.14}
                stroke="none"
              />
            )}
            <ReferenceArea x1={elapsedPct} x2={100} fill="var(--border)" fillOpacity={0.25} stroke="none" />
            <XAxis
              dataKey="x"
              type="number"
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v) => axisLabel(v, window)}
            />
            <YAxis domain={[0, 100]} width={44} unit="%" />
            <Tooltip
              formatter={(value, name) => [`${Number(value).toFixed(1)}%`, name]}
              labelFormatter={(v) => axisLabel(v, window)}
            />
            <Legend />
            <Line
              type="linear"
              dataKey="pace"
              stroke="var(--text-muted)"
              strokeDasharray="4 4"
              name="Even pace"
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              type="stepAfter"
              dataKey="remaining"
              stroke="var(--accent)"
              strokeWidth={2}
              name="Remaining"
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

export function BurndownPanel() {
  const claudeUsage = useLiveSeries("/dashboard-api/claude-code-usage", "claude-code-usage", 200000);
  const claudeLimits = useLiveSeries("/dashboard-api/claude-rate-limits", "claude-rate-limits", 2000);
  const codexLimits = useLiveSeries("/dashboard-api/codex-rate-limits", "codex-rate-limits", 5000);
  const claudePlan = useLiveSeries("/dashboard-api/claude-plan", "claude-plan", 1000);
  const claudeReadings = useLiveSeries("/dashboard-api/claude-plan-limits", "claude-plan-limits", 5000);
  const plan = useMemo(() => currentPlan(claudePlan), [claudePlan]);
  const [range, setRange] = useState("5 hour");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const { ms, minutes, claudeType } = RANGES[range];

  const claude = useMemo(() => {
    // Exact readings first: Anthropic's own utilization for this window, from
    // the response headers Smart Context captures. The lockout-based estimate
    // below read 5% left at a moment Anthropic reported 26% left, so it is only
    // a fallback for windows with no reading at all.
    const key = claudeType === "seven_day" ? "7d" : "5h";
    const live = claudeReadings
      .map((r) => ({ ts: r.ts, w: r.windows?.[key] }))
      .filter((r) => typeof r.w?.utilization === "number" && r.w.resets_at > now);
    if (live.length) {
      const end = Math.max(...live.map((r) => r.w.resets_at));
      // Reset stamps drift by seconds between responses in the same window.
      const inWindow = live.filter((r) => Math.abs(r.w.resets_at - end) < 120_000).sort((a, b) => a.ts - b.ts);
      const window = { start: end - ms, end, source: "reported" };
      const rows = inWindow.map((r) => ({
        x: pctThroughWindow(r.ts, window),
        remaining: Math.max(0, 100 - r.w.utilization * 100),
      }));
      const last = inWindow[inWindow.length - 1];
      return {
        window,
        rows: mergeOnX(rows, paceSeries()),
        band: null,
        stats: null,
        exact: true,
        lastReadingAt: last.ts,
      };
    }

    const resets = claudeLimits.filter((l) => l.limitType === claudeType).map((l) => l.resetsAt).filter(Boolean);
    const window =
      claudeType === "seven_day" ? currentWeeklyWindow(resets, now) : currentWindow(claudeUsage, resets, ms, now);
    if (!window) return null;

    // Only lockouts whose whole window ran on the current plan say anything
    // about its ceiling.
    const planLockouts = claudeLimits.filter(
      (l) => l.limitType === claudeType && (!plan || l.resetsAt - ms >= plan.since),
    );
    const stats = lockoutStats(claudeUsage, planLockouts, ms);
    const { points, total, turns } = buildBurndown(claudeUsage, window, now);
    // Without a published ceiling the only denominator is where lockouts have
    // actually landed before, so the median is the reference and the observed
    // min/max become a visible danger band rather than a false precision.
    const ceiling = stats?.median ?? null;
    const rows = ceiling
      ? points.map((p) => ({
          x: pctThroughWindow(p.ts, window),
          remaining: Math.max(0, 100 - (p.cost / ceiling) * 100),
        }))
      : [];
    const band = stats
      ? {
          low: Math.max(0, 100 - (stats.max / stats.median) * 100),
          high: Math.max(0, 100 - (stats.min / stats.median) * 100),
        }
      : null;
    return { window, rows: mergeOnX(rows, paceSeries()), band, stats, total, turns, ceiling };
  }, [claudeUsage, claudeLimits, claudeReadings, claudeType, ms, now, plan]);

  const planNote = plan
    ? ` on ${formatTier(plan.tier)} (since ${new Date(plan.since).toLocaleDateString()})`
    : "";

  // Codex publishes different window lengths at different times -- the 5-hour
  // bucket disappeared entirely once the per-model limits went away, leaving
  // only the weekly one. Knowing when Codex last said *anything* separates
  // "idle, come back later" from "running fine, but this window no longer
  // exists", which need opposite advice.
  const codexLastSeen = useMemo(
    () => codexLimits.reduce((max, r) => Math.max(max, r.ts ?? 0), 0),
    [codexLimits],
  );
  const codexActive = codexLastSeen > 0 && now - codexLastSeen < 60 * 60 * 1000;

  const codex = useMemo(() => {
    const series = codexSeriesForWindow(codexLimits, minutes, now);
    if (!series) return null;
    const rows = series.points.map((p) => ({
      x: pctThroughWindow(p.ts, series.window),
      remaining: Math.max(0, 100 - p.used),
    }));
    return { ...series, rows: mergeOnX(rows, paceSeries()) };
  }, [codexLimits, minutes, now]);

  const codexEmptyReason = useMemo(() => {
    const lastForWindow = codex?.lastReportedAt ?? null;
    // Codex is clearly alive and reporting, just not this window -- so the
    // window is gone, not merely stale, and telling the user to "run Codex"
    // would be advice that can never work.
    if (codexActive && (!lastForWindow || codexLastSeen - lastForWindow > 6 * 3_600_000)) {
      return lastForWindow
        ? `Codex is running and reporting its other limits, but has not published a ${range} limit since ${new Date(lastForWindow).toLocaleDateString()}. This plan currently exposes only the weekly window.`
        : `Codex is running, but has never published a ${range} limit. This plan currently exposes only the weekly window.`;
    }
    if (codex) {
      return `No data for the current ${range} window. Codex only reports while it runs, and the window it last described (${codex.limitName ?? codex.limitId}) expired ${formatCountdown(now - codex.window.end)} ago. Run something through Codex to refresh it.`;
    }
    return `Codex has not reported a ${range} window.`;
  }, [codex, codexActive, codexLastSeen, range, now]);

  return (
    <section className="panel panel-wide">
      <div className="panel-header-row">
        <h2>Rate Limit Burndown</h2>
        <div className="range-toggle">
          {Object.keys(RANGES).map((key) => (
            <button key={key} className={key === range ? "active" : ""} onClick={() => setRange(key)}>
              {key}
            </button>
          ))}
        </div>
      </div>
      <p className="muted">
        Quota remaining across the current {range} window. The dashed diagonal is the pace that
        would exhaust the window exactly at reset -- below it you run out early. The shaded right
        edge is time not yet elapsed.
      </p>

      <div className="burndown-grid">
        {claude ? (
          <BurndownChart
            title="Claude"
            subtitle={
              claude.exact
                ? `Exact, as reported by Anthropic in response headers captured by Smart Context; last reading ${new Date(claude.lastReadingAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Refreshes only when Claude CLI traffic passes through the proxy. Resets in ${formatCountdown(claude.window.end - now)}.`
                : claude.stats
                ? `Estimated against ${claude.stats.samples} past lockout${claude.stats.samples === 1 ? "" : "s"}${planNote} -- Anthropic publishes no live quota, so the red band is where you have actually been cut off before. Resets in ${formatCountdown(claude.window.end - now)} (${claude.window.source}).`
                : `No lockouts recorded${planNote} yet, so there is no ceiling to measure against. Resets in ${formatCountdown(claude.window.end - now)} (${claude.window.source}).`
            }
            rows={claude.rows}
            window={claude.window}
            dangerBand={claude.band}
            now={now}
            emptyNote="Not enough activity in this window yet."
          />
        ) : (
          <div className="burndown-chart">
            <div className="burndown-title">Claude</div>
            <p className="muted">No Claude activity in the current window.</p>
          </div>
        )}

        {codex && !codex.expired ? (
          <BurndownChart
            title="ChatGPT (Codex)"
            subtitle={`Exact, as reported by Codex${codex.limitId !== "codex" ? ` -- ${codex.limitName ?? codex.limitId} bucket, the only one publishing this window` : ""}. Resets in ${formatCountdown(codex.window.end - now)}.`}
            rows={codex.rows}
            window={codex.window}
            dangerBand={null}
            now={now}
            emptyNote="Not enough Codex activity in this window yet."
          />
        ) : (
          <div className="burndown-chart">
            <div className="burndown-head">
              <span className="burndown-title">ChatGPT (Codex)</span>
              <span className="burndown-remaining">--</span>
            </div>
            <p className="muted burndown-sub">{codexEmptyReason}</p>
          </div>
        )}
      </div>
    </section>
  );
}
