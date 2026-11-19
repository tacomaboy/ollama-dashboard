import { useEffect, useMemo, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";
import { TIERS, tierForClaudeModel, tierForCodexModel, toShare, shareTooltip } from "../lib/modelTiers";

const BUCKET_MS = 30 * 60 * 1000;
const WINDOW_BUCKETS = 16; // 8 hours, scrolls forward as time passes

function bucketStart(ts) {
  return Math.floor(ts / BUCKET_MS) * BUCKET_MS;
}

function formatBucketLabel(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ModelUsagePanel() {
  // This panel only ever shows an 8-hour window, so it asks for far less
  // history than the all-time panels do.
  const claudeRecords = useLiveSeries("/dashboard-api/claude-code-usage", "claude-code-usage", 20000);
  const codexRecords = useLiveSeries("/dashboard-api/codex-usage", "codex-usage", 20000);
  const ollamaRecords = useLiveSeries("/dashboard-api/ollama-requests", "ollama-request", 5000);
  const [mode, setMode] = useState("share");
  const [now, setNow] = useState(Date.now());

  // Keeps the window scrolling forward even during a stretch with no
  // activity at all, instead of freezing on the last bucket that had data.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const chartData = useMemo(() => {
    const buckets = new Map();

    for (const r of claudeRecords) {
      const key = bucketStart(r.ts);
      const bucket = buckets.get(key) ?? {};
      const tier = tierForClaudeModel(r.model);
      bucket[tier] = (bucket[tier] ?? 0) + 1;
      buckets.set(key, bucket);
    }
    for (const r of codexRecords) {
      const key = bucketStart(r.ts);
      const bucket = buckets.get(key) ?? {};
      const tier = tierForCodexModel(r.model);
      bucket[tier] = (bucket[tier] ?? 0) + 1;
      buckets.set(key, bucket);
    }
    for (const r of ollamaRecords) {
      const key = bucketStart(r.ts);
      const bucket = buckets.get(key) ?? {};
      bucket.Ollama = (bucket.Ollama ?? 0) + 1;
      buckets.set(key, bucket);
    }

    const windowEnd = bucketStart(now);
    const rows = [];
    for (let i = WINDOW_BUCKETS - 1; i >= 0; i--) {
      const key = windowEnd - i * BUCKET_MS;
      rows.push({ key, label: formatBucketLabel(key), ...(buckets.get(key) ?? {}) });
    }
    return rows;
  }, [claudeRecords, codexRecords, ollamaRecords, now]);

  const hasAnyData = chartData.some((row) => TIERS.some((t) => row[t.key] > 0));
  const displayData = useMemo(() => toShare(chartData, mode), [chartData, mode]);

  return (
    <section className="panel panel-wide">
      <div className="panel-header-row">
        <h2>Model &amp; Agent Usage</h2>
        <div className="range-toggle">
          <button className={mode === "share" ? "active" : ""} onClick={() => setMode("share")}>
            share
          </button>
          <button className={mode === "count" ? "active" : ""} onClick={() => setMode("count")}>
            count
          </button>
        </div>
      </div>
      <p className="muted">
        Turns per 30-minute window, by which model handled them -- Claude Code's own transcripts
        (including sub-agent turns like Opus/Fable/Haiku, which are logged in separate per-agent
        files but counted here the same way), Codex desktop transcripts, and Ollama requests routed
        through this dashboard.
      </p>
      {!hasAnyData && <p className="muted">No activity in the current window yet.</p>}
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={displayData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="label" />
          <YAxis
            allowDecimals={false}
            width={44}
            domain={mode === "share" ? [0, 100] : undefined}
            unit={mode === "share" ? "%" : undefined}
          />
          <Tooltip formatter={shareTooltip(mode)} />
          <Legend />
          {TIERS.map((t) => (
            <Bar key={t.key} dataKey={t.key} stackId="a" fill={t.color} name={t.key} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </section>
  );
}
