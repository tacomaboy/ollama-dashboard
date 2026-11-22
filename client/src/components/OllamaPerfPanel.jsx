import { useMemo } from "react";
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

const ROLE_LABEL = {
  "smart-context": "Smart Context trimming",
  coding: "Coding agents (ollama-coder)",
  ollama: "Ollama",
};

// Both local models in one place: whatever Ollama has loaded (Smart Context's
// trimmer) plus the coding model on its own llama-server, which Ollama's
// /api/ps never lists. The coding model is CPU-only by design -- its 0% GPU
// is the plan, not the "spilled to CPU" problem the red warning is about.
function ModelCard({ m, lastCall }) {
  const title = (
    <div className="model-card-title">
      {m.name}
      <span className="muted"> &middot; {ROLE_LABEL[m.role] ?? m.role}</span>
    </div>
  );
  if (!m.reachable) {
    return (
      <div className="model-card">
        {title}
        <div className="model-card-meta bad">Not running. Start it with Razzmatazz\tools\start_coder_server.ps1</div>
      </div>
    );
  }
  return (
    <div className="model-card">
      {title}
      {m.cpuByDesign ? (
        <div className="model-card-meta">
          CPU only, from system RAM (by design) &middot; {formatBytes(m.sizeTotal)}
        </div>
      ) : (
        <>
          <div className="gpu-bar-track">
            <div className="gpu-bar-fill" style={{ width: `${m.gpuPercent}%`, background: gpuColor(m.gpuPercent) }} />
          </div>
          <div className="model-card-meta">
            {m.gpuPercent}% GPU &middot; {formatBytes(m.sizeVram)} / {formatBytes(m.sizeTotal)}
            {m.gpuPercent < 95 && <span className="bad"> (spilled to CPU -- slower)</span>}
          </div>
        </>
      )}
      <div className="model-card-meta">
        {m.busy === true && <span className="good">working now &middot; </span>}
        {m.busy === false && <span className="muted">idle &middot; </span>}
        {m.contextLength ? `context ${m.contextLength}` : ""}
        {lastCall?.tokensPerSecond
          ? ` · last call ${lastCall.tokensPerSecond.toFixed(1)} tok/s (${new Date(lastCall.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})`
          : ""}
      </div>
    </div>
  );
}

export function OllamaPerfPanel() {
  const snapshots = useLiveSeries("/dashboard-api/ollama-perf", "ollama-perf", 300);
  const requests = useLiveSeries("/dashboard-api/ollama-requests", "ollama-request", 500);
  const latest = snapshots[snapshots.length - 1];

  // Newest logged call per model name, for the "last call" speed.
  const lastCallByModel = useMemo(() => {
    const out = {};
    for (const r of requests) {
      if (!r.model) continue;
      if (!out[r.model] || r.ts > out[r.model].ts) out[r.model] = r;
    }
    return out;
  }, [requests]);

  const chartData = snapshots
    .filter((s) => s.reachable && s.models?.length)
    .map((s) => ({
      time: new Date(s.ts).toLocaleTimeString(),
      gpuPercent: s.models[0]?.gpuPercent ?? 0,
    }));

  const cards = [];
  if (latest?.reachable) cards.push(...latest.models);
  if (latest?.coder) cards.push(latest.coder);

  return (
    <section className="panel">
      <h2>Local Models Live</h2>
      {!latest && <p className="muted">Waiting for first poll...</p>}
      {latest && !latest.reachable && <p className="bad">Ollama unreachable: {latest.error}</p>}
      {latest && latest.reachable && latest.models.length === 0 && (
        <p className="muted">Ollama reachable, no model loaded (Smart Context loads its trimmer on demand).</p>
      )}
      {cards.length > 0 && (
        <div className="model-cards">
          {cards.map((m) => (
            <ModelCard key={`${m.source}:${m.name}`} m={m} lastCall={lastCallByModel[m.name]} />
          ))}
        </div>
      )}
      {chartData.length > 1 && (
        <>
          <div className="muted">GPU share of the Ollama model over time</div>
          <ResponsiveContainer width="100%" height={160}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="time" hide />
              <YAxis domain={[0, 100]} width={36} />
              <Tooltip />
              <Line type="monotone" dataKey="gpuPercent" stroke="var(--accent)" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </>
      )}
    </section>
  );
}
