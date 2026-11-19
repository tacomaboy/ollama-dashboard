import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { useLiveSeries } from "../hooks/useLiveSeries";

export function OllamaRequestsPanel() {
  const requests = useLiveSeries("/dashboard-api/ollama-requests", "ollama-request", 500);

  const chartData = requests.map((r) => ({
    time: new Date(r.ts).toLocaleTimeString(),
    tokensPerSecond: r.tokensPerSecond ? Math.round(r.tokensPerSecond * 10) / 10 : 0,
  }));

  const recent = requests.slice(-10).reverse();

  return (
    <section className="panel">
      <h2>Ollama Request Throughput</h2>
      <p className="muted">
        Only requests routed through this dashboard are captured. Point your Ollama client's base URL
        (e.g. <code>OLLAMA_HOST</code>) at this server's port instead of Ollama's directly to track them.
      </p>
      {requests.length === 0 && <p className="muted">No requests recorded yet.</p>}
      {chartData.length > 1 && (
        <ResponsiveContainer width="100%" height={140}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="time" hide />
            <YAxis width={40} />
            <Tooltip />
            <Line type="monotone" dataKey="tokensPerSecond" stroke="var(--accent)" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
      {recent.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Model</th>
              <th>Tok/s</th>
              <th>Eval tokens</th>
              <th>Prompt tokens</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((r, i) => (
              <tr key={i}>
                <td>{new Date(r.ts).toLocaleTimeString()}</td>
                <td>{r.model}</td>
                <td>{r.tokensPerSecond ? r.tokensPerSecond.toFixed(1) : "-"}</td>
                <td>{r.evalCount ?? "-"}</td>
                <td>{r.promptEvalCount ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
