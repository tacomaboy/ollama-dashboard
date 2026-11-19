import { append } from "../store/jsonlStore.js";
import { broadcast, getConnectedClientCount } from "../wsHub.js";
import { registerRefresher } from "./refreshRegistry.js";
import { sampleGpuIfActive } from "./gpuMonitor.js";

const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://localhost:11434";
// Fast rate while someone actually has the dashboard open; falls back to a
// slow idle rate the rest of the time so this doesn't hit Ollama forever in
// the background now that the server autostarts with Windows.
const ACTIVE_INTERVAL_MS = Number(process.env.OLLAMA_POLL_INTERVAL_MS || 1000);
const IDLE_INTERVAL_MS = Number(process.env.OLLAMA_IDLE_POLL_INTERVAL_MS || 20000);

// Ollama's /api/ps reports size_vram vs size per loaded model. When size_vram
// is less than size, part of the model spilled to CPU RAM -- this is the
// "split load = slow" gotcha: a fully-GPU-resident model has size_vram === size.
function summarizeModels(models) {
  return models.map((m) => {
    const sizeTotal = m.size ?? 0;
    const sizeVram = m.size_vram ?? 0;
    const gpuPercent = sizeTotal > 0 ? Math.round((sizeVram / sizeTotal) * 100) : 0;
    return {
      name: m.name,
      model: m.model,
      sizeTotal,
      sizeVram,
      gpuPercent,
      contextLength: m.context_length ?? null,
      expiresAt: m.expires_at ?? null,
    };
  });
}

export function startOllamaPoller() {
  let lastReachable = null;
  let timer = null;

  async function pollOnce() {
    try {
      const res = await fetch(`${OLLAMA_HOST}/api/ps`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const models = summarizeModels(data.models || []);
      const snapshot = { ts: Date.now(), reachable: true, models };
      append("ollama-perf", snapshot);
      broadcast("ollama-perf", snapshot);
      lastReachable = true;
      await sampleGpuIfActive(models.length > 0);
    } catch (err) {
      if (lastReachable !== false) {
        const snapshot = { ts: Date.now(), reachable: false, error: String(err.message || err) };
        append("ollama-perf", snapshot);
        broadcast("ollama-perf", snapshot);
      }
      lastReachable = false;
    }
  }

  function scheduleNext() {
    const interval = getConnectedClientCount() > 0 ? ACTIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
    timer = setTimeout(async () => {
      await pollOnce();
      scheduleNext();
    }, interval);
  }

  pollOnce();
  scheduleNext();
  registerRefresher(pollOnce);

  return () => clearTimeout(timer);
}
