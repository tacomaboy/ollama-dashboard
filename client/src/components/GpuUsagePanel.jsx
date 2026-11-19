import { useEffect, useMemo, useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";

const ACTIVE_WINDOW_MS = 10_000; // no new sample in this long => Ollama went idle
const DISPLAY_WINDOW = 120; // ~2 minutes of history at the 1s active poll rate

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function GpuUsagePanel() {
  const samples = useLiveSeries("/dashboard-api/gpu-usage", "gpu-usage", 600);
  const [now, setNow] = useState(Date.now());

  // Samples stop arriving entirely once Ollama unloads its model, so nothing
  // would otherwise re-render this component to notice we've gone idle.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(timer);
  }, []);

  const latest = samples[samples.length - 1];
  const isActive = latest ? now - latest.ts < ACTIVE_WINDOW_MS : false;

  const chartData = useMemo(
    () =>
      samples.slice(-DISPLAY_WINDOW).map((s) => ({
        time: formatTime(s.ts),
        gpu: s.gpuUtilPercent,
      })),
    [samples]
  );

  return (
    <section className="panel">
      <h2>GPU Usage</h2>
      <p className="muted">
        Sampled via <code>nvidia-smi</code> only while Ollama has a model loaded -- not a general
        system monitor.
      </p>
      {!latest && <p className="muted">No samples yet. Run something through Ollama to see it here.</p>}
      {latest && (
        <>
          <div className="stat-row">
            <div className="stat">
              <div className="stat-value">{isActive ? `${latest.gpuUtilPercent}%` : "--"}</div>
              <div className="stat-label">GPU utilization</div>
            </div>
            <div className="stat">
              <div className="stat-value">{(latest.memUsedMb / 1024).toFixed(1)} GB</div>
              <div className="stat-label">VRAM used</div>
            </div>
            <div className="stat">
              <div className="stat-value">{Math.round(latest.tempC)}&deg;C</div>
              <div className="stat-label">Temperature</div>
            </div>
            <div className="stat">
              <div className="stat-value">{Math.round(latest.powerW)} W</div>
              <div className="stat-label">Power draw</div>
            </div>
          </div>
          {!isActive && <p className="muted">Ollama is idle -- last sampled at {formatTime(latest.ts)}.</p>}
        </>
      )}
      {chartData.length > 1 && (
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="time" interval="preserveStartEnd" minTickGap={40} />
            <YAxis domain={[0, 100]} width={48} unit="%" />
            <Tooltip />
            <Area
              type="monotone"
              dataKey="gpu"
              name="GPU %"
              stroke="var(--accent)"
              fill="var(--accent)"
              fillOpacity={0.25}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </section>
  );
}
