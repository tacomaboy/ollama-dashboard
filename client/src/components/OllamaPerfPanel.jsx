import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";

function gpuColor(pct) {
  if (pct >= 95) return "var(--good)";
  if (pct >= 50) return "var(--warn)";
  return "var(--bad)";
}

function formatBytes(bytes) {
  if (!bytes) return "0 GB";
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function OllamaPerfPanel() {
  const snapshots = useLiveSeries("/dashboard-api/ollama-perf", "ollama-perf", 300);
  const latest = snapshots[snapshots.length - 1];

  const chartData = snapshots
    .filter((s) => s.reachable && s.models?.length)
    .map((s) => ({
      time: new Date(s.ts).toLocaleTimeString(),
      gpuPercent: s.models[0]?.gpuPercent ?? 0,
    }));

  return (
    <section className="panel">
      <h2>Ollama Live Performance</h2>
      {!latest && <p className="muted">Waiting for first poll...</p>}
      {latest && !latest.reachable && <p className="bad">Ollama unreachable: {latest.error}</p>}
      {latest && latest.reachable && latest.models.length === 0 && (
        <p className="muted">Ollama reachable, no models currently loaded.</p>
      )}
      {latest && latest.reachable && latest.models.length > 0 && (
        <div className="model-cards">
          {latest.models.map((m) => (
            <div className="model-card" key={m.name}>
              <div className="model-card-title">{m.name}</div>
              <div className="gpu-bar-track">
                <div
                  className="gpu-bar-fill"
                  style={{ width: `${m.gpuPercent}%`, background: gpuColor(m.gpuPercent) }}
                />
              </div>
              <div className="model-card-meta">
                {m.gpuPercent}% GPU &middot; {formatBytes(m.sizeVram)} / {formatBytes(m.sizeTotal)}
                {m.gpuPercent < 95 && <span className="bad"> (spilled to CPU -- slower)</span>}
              </div>
              {m.contextLength && <div className="model-card-meta">context: {m.contextLength}</div>}
            </div>
          ))}
        </div>
      )}
      {chartData.length > 1 && (
        <ResponsiveContainer width="100%" height={160}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="time" hide />
            <YAxis domain={[0, 100]} width={36} />
            <Tooltip />
            <Line type="monotone" dataKey="gpuPercent" stroke="var(--accent)" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}
