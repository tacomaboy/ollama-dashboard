import { useMemo } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";

function dayKey(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

export function ClaudeCodeUsagePanel() {
  const records = useLiveSeries("/dashboard-api/claude-code-usage", "claude-code-usage", 200000);

  const { chartData, totals } = useMemo(() => {
    const byDay = new Map();
    const totals = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
    for (const r of records) {
      const key = dayKey(r.ts);
      const day = byDay.get(key) ?? { day: key, input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
      day.input += r.inputTokens;
      day.output += r.outputTokens;
      day.cacheCreate += r.cacheCreationTokens;
      day.cacheRead += r.cacheReadTokens;
      byDay.set(key, day);
      totals.input += r.inputTokens;
      totals.output += r.outputTokens;
      totals.cacheCreate += r.cacheCreationTokens;
      totals.cacheRead += r.cacheReadTokens;
    }
    return { chartData: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), totals };
  }, [records]);

  const cacheHitRatio =
    totals.cacheRead + totals.input > 0
      ? Math.round((totals.cacheRead / (totals.cacheRead + totals.input + totals.cacheCreate)) * 100)
      : 0;

  return (
    <section className="panel">
      <h2>Claude Code Session Usage</h2>
      <p className="muted">Parsed from local transcripts across all projects in ~/.claude/projects.</p>
      <div className="stat-row">
        <div className="stat">
          <div className="stat-value">{totals.input.toLocaleString()}</div>
          <div className="stat-label">Input tokens</div>
        </div>
        <div className="stat">
          <div className="stat-value">{totals.output.toLocaleString()}</div>
          <div className="stat-label">Output tokens</div>
        </div>
        <div className="stat">
          <div className="stat-value">{totals.cacheRead.toLocaleString()}</div>
          <div className="stat-label">Cache read tokens</div>
        </div>
        <div className="stat">
          <div className="stat-value">{cacheHitRatio}%</div>
          <div className="stat-label">Cache hit ratio</div>
        </div>
      </div>
      {chartData.length > 0 && (
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="day" />
            <YAxis />
            <Tooltip />
            <Legend />
            <Bar dataKey="input" stackId="a" fill="var(--accent)" name="Input" />
            <Bar dataKey="output" stackId="a" fill="var(--accent-2)" name="Output" />
            <Bar dataKey="cacheCreate" stackId="a" fill="var(--warn)" name="Cache create" />
            <Bar dataKey="cacheRead" stackId="a" fill="var(--good)" name="Cache read" />
          </BarChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}
