import { useState } from "react";
import { OllamaPerfPanel } from "./components/OllamaPerfPanel";
import { GpuUsagePanel } from "./components/GpuUsagePanel";
import { ModelUsagePanel } from "./components/ModelUsagePanel";
import { UsageBurnRatePanel } from "./components/UsageBurnRatePanel";
import { OllamaRequestsPanel } from "./components/OllamaRequestsPanel";
import { ClaudeCodeUsagePanel } from "./components/ClaudeCodeUsagePanel";
import { CodexUsagePanel } from "./components/CodexUsagePanel";
import { CodexRateLimitPanel } from "./components/CodexRateLimitPanel";
import { ClaudePlanLimitsPanel } from "./components/ClaudePlanLimitsPanel";
import { SmartContextPanel } from "./components/SmartContextPanel";
import { GpuEnergyPanel } from "./components/GpuEnergyPanel";
import { BurndownPanel } from "./components/BurndownPanel";
import "./App.css";

function App() {
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await fetch("/dashboard-api/refresh", { method: "POST" });
    } catch {
      // updates will resume on the next scheduled poll regardless
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>Ollama, Claude &amp; ChatGPT Usage Dashboard</h1>
        <button className="refresh-button" onClick={handleRefresh} disabled={refreshing}>
          {refreshing ? "Refreshing..." : "Refresh now"}
        </button>
      </header>
      <main className="grid">
        <BurndownPanel />
        <CodexRateLimitPanel />
        <ClaudePlanLimitsPanel />
        <SmartContextPanel />
        <UsageBurnRatePanel />
        <ModelUsagePanel />
        <GpuEnergyPanel />
        <OllamaPerfPanel />
        <GpuUsagePanel />
        <OllamaRequestsPanel />
        <ClaudeCodeUsagePanel />
        <CodexUsagePanel />
      </main>
    </div>
  );
}

export default App;
