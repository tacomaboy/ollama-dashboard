import { append } from "../store/jsonlStore.js";
import { broadcast, getConnectedClientCount } from "../wsHub.js";
import { registerRefresher } from "./refreshRegistry.js";
import { sampleGpuIfActive } from "./gpuMonitor.js";

const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://localhost:11434";
// The local coding model runs on its own llama-server outside Ollama (see
// services/coderProxy.js), so /api/ps never lists it; it is polled separately
// and added to the same snapshot so the live panel shows both local models.
const CODER_SERVER_URL = process.env.CODER_SERVER_URL || "http://127.0.0.1:11436";
// Which loaded Ollama model is Smart Context's trimmer, for labelling only.
const SMARTCONTEXT_MODEL = process.env.SMARTCONTEXT_LOCAL_MODEL || "qwen3.8:27b";

let coderModelBytes = null;

async function pollCoderServer() {
  const signal = AbortSignal.timeout(1500);
  try {
    const [props, slots] = await Promise.all([
      fetch(`${CODER_SERVER_URL}/props`, { signal }).then((r) => r.json()),
      fetch(`${CODER_SERVER_URL}/slots`, { signal }).then((r) => r.json()),
    ]);
    if (coderModelBytes === null && props.model_path) {
      try {
        coderModelBytes = (await import("node:fs")).statSync(props.model_path).size;
      } catch {
        coderModelBytes = 0;
      }
    }
    const slot = Array.isArray(slots) ? slots[0] : null;
    return {
      name: props.model_alias || "coding model",
      role: "coding",
      source: "llama-server",
      reachable: true,
      busy: !!slot?.is_processing,
      sizeTotal: coderModelBytes || 0,
      sizeVram: 0,
      gpuPercent: 0,
      cpuByDesign: true,
      contextLength: slot?.n_ctx ?? props.default_generation_settings?.n_ctx ?? null,
    };
  } catch {
    return { name: "qwen3-coder-next (coding server)", role: "coding", source: "llama-server", reachable: false };
  }
}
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
      role: m.name === SMARTCONTEXT_MODEL ? "smart-context" : "ollama",
      source: "ollama",
      reachable: true,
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
    const coder = await pollCoderServer();
    try {
      const res = await fetch(`${OLLAMA_HOST}/api/ps`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const ollamaModels = summarizeModels(data.models || []);
      const snapshot = { ts: Date.now(), reachable: true, models: ollamaModels, coder };
      append("ollama-perf", snapshot);
      broadcast("ollama-perf", snapshot);
      lastReachable = true;
      await sampleGpuIfActive(ollamaModels.length > 0);
    } catch (err) {
      if (lastReachable !== false) {
        const snapshot = { ts: Date.now(), reachable: false, error: String(err.message || err), coder };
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
