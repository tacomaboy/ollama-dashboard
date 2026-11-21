import express from "express";
import { readLast } from "../store/jsonlStore.js";
import { refreshAll } from "../services/refreshRegistry.js";
import { getEnergySummary } from "../services/gpuEnergyMonitor.js";
import { getSmartContextHealth, getSmartContextSavings } from "../services/smartContextPoller.js";

export const apiRouter = express.Router();

apiRouter.post("/refresh", async (req, res) => {
  await refreshAll();
  res.json({ ok: true });
});

apiRouter.get("/ollama-perf", (req, res) => {
  res.json(readLast("ollama-perf", Number(req.query.limit) || 500));
});

apiRouter.get("/gpu-usage", (req, res) => {
  res.json(readLast("gpu-usage", Number(req.query.limit) || 500));
});

apiRouter.get("/ollama-requests", (req, res) => {
  res.json(readLast("ollama-requests", Number(req.query.limit) || 500));
});

apiRouter.get("/claude-code-usage", (req, res) => {
  res.json(readLast("claude-code-usage", Number(req.query.limit) || 5000));
});

apiRouter.get("/codex-usage", (req, res) => {
  res.json(readLast("codex-usage", Number(req.query.limit) || 5000));
});

apiRouter.get("/codex-rate-limits", (req, res) => {
  res.json(readLast("codex-rate-limits", Number(req.query.limit) || 2000));
});

apiRouter.get("/gpu-energy", (req, res) => {
  const summary = getEnergySummary();
  if (!summary) return res.status(503).json({ error: "energy monitor not started" });
  res.json(summary);
});

apiRouter.get("/claude-rate-limits", (req, res) => {
  res.json(readLast("claude-rate-limits", Number(req.query.limit) || 2000));
});

apiRouter.get("/claude-plan", (req, res) => {
  res.json(readLast("claude-plan", Number(req.query.limit) || 1000));
});

apiRouter.get("/claude-plan-limits", (req, res) => {
  res.json(readLast("claude-plan-limits", Number(req.query.limit) || 2000));
});

apiRouter.get("/smartcontext-requests", (req, res) => {
  res.json(readLast("smartcontext-requests", Number(req.query.limit) || 5000));
});

apiRouter.get("/smartcontext-health", (req, res) => {
  res.json(getSmartContextHealth());
});

apiRouter.get("/smartcontext-savings", (req, res) => {
  res.json(getSmartContextSavings() ?? {});
});
