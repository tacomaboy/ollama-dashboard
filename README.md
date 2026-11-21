# ollama-dashboard

Local webapp that monitors:

- **Ollama live performance** -- polls `/api/ps` to show which models are
  loaded and whether they're fully GPU-resident or have spilled onto CPU RAM
  (the "split load = slow" case). Polling is server-side and adaptive: fast
  (`OLLAMA_POLL_INTERVAL_MS`, default 1s) while the dashboard is actually
  open in a browser, slow (`OLLAMA_IDLE_POLL_INTERVAL_MS`, default 20s) the
  rest of the time -- it doesn't hammer Ollama in the background just
  because the server autostarts and stays running. The "Refresh now" button
  in the header forces an immediate poll regardless of the current rate.
- **GPU usage** -- a Task-Manager-style utilization graph (real GPU compute %,
  not just VRAM residency) sampled via `nvidia-smi` on the same tick as the
  live-performance poll above. Only samples while Ollama has a model loaded --
  this is not a general always-on system GPU monitor. X-axis shows actual
  clock time; also shows VRAM used, temperature, and power draw.
- **GPU energy use** -- kWh over the past hour / day / week / month, integrated
  from `nvidia-smi` power draw. This has its own always-on sampler
  (`GPU_POWER_SAMPLE_INTERVAL_MS`, default 15s) rather than reusing the
  utilization monitor above, because that one only samples while Ollama holds
  a model -- which covered 6.9% of the last month here, so integrating it
  alone would under-report a month's energy by roughly 14x. Each figure is
  shown with a **coverage** percentage: how much of that window was actually
  measured. Gaps longer than `GPU_POWER_MAX_GAP_MS` (server stopped, machine
  asleep) contribute no energy and no coverage instead of assuming the last
  wattage held, so a low-coverage number is a floor, not the true total. It
  deliberately does *not* extrapolate: idle draw (~53W here) and load draw
  (~600W) differ by more than 10x, so scaling a sparse sample up to the full
  window would invent a number rather than report one. Setting
  `ELECTRICITY_RATE_PER_KWH` adds an estimated cost. Hourly buckets are
  pre-aggregated, so a month of history is ~720 rows rather than ~170k raw
  samples; the rolling "past hour" is integrated from raw samples instead,
  since hour-aligned buckets can't express "the last 60 minutes".
- **Ollama request throughput** -- tokens/sec, prompt/eval token counts, and
  duration per generate/chat request, captured by transparently proxying
  Ollama traffic through this server.
  The local coding model (`qwen3-coder-next`) runs on its own llama-server
  (port 11436) rather than in Ollama, so requests to `/coder/*` are forwarded
  there by `services/coderProxy.js` and logged into the same series from
  llama-server's `timings` (`CODER_SERVER_URL` to override).
- **Claude Code session usage** -- input/output/cache token counts parsed
  from local Claude Code transcripts (`~/.claude/projects/**/*.jsonl`),
  across all projects. The Claude desktop app's Code sessions write to that
  same directory, so they are already covered by this watcher.
- **Codex (ChatGPT) session usage** -- token counts parsed from the Codex
  desktop app's own rollout files (`~/.codex/sessions/**/*.jsonl`); every
  session on this machine is written by "Codex Desktop". Codex nests its
  token counts (cached input is a subset of input, reasoning output a
  subset of output), and `total_tokens` always equals input + output
  exactly. The chart splits each pair into disjoint halves rather than
  stacking a total beside its own subset, which would double-count. These
  rollout files are far bigger than Claude Code transcripts -- one session
  reached 847MB, individual lines up to 31MB -- so the watcher streams them
  with byte-exact offsets and persists those offsets, so a restart does not
  re-read a gigabyte of history. Codex also appends to a rollout without
  moving its modified time, and chokidar only reports a change when mtime
  moves, so after a file's first read its change events never fire; the
  watcher additionally checks known files by size every
  `CODEX_SWEEP_INTERVAL_MS` (default 5s). Without that sweep, sessions
  started on 2026-11-21 were read once at creation and then ignored.
- **Model & agent usage** -- stacked bar chart of turn counts per 30-minute
  window, broken out by Fable / Opus / Sonnet / Haiku / Codex / Ollama,
  scrolling forward with real time. All Codex models (gpt-5.6-terra,
  gpt-6-astra, codex-auto-review, ...) collapse into one "Codex" tier: they
  bill against the same ChatGPT plan quota, and the point of the chart is
  Claude vs ChatGPT vs local, not a within-vendor breakdown. Sub-agent turns (Task/Agent tool calls with a
  different model) are logged by Claude Code in separate per-agent files
  under `<session>/subagents/`, not inline in the main transcript -- the
  file watcher already picks these up recursively, so no extra wiring was
  needed; this panel just categorizes `message.model` by substring match.
  Counts turns rather than tokens, since cache-read tokens alone can be two
  orders of magnitude larger than everything else and would swamp the ratio.

  Both stacked panels have a **share / count** toggle, defaulting to share.
  A turn is not a comparable unit across tiers: one Ollama request is a whole
  delegated task, while one Claude turn is a single assistant message, so a
  session that offloaded real work to the local model still shows up as a
  sliver next to the paid tiers. Measured here, the same Ollama series renders
  ~10px tall at its best in count mode (most buckets 1-3px, i.e. invisible)
  and up to 178px in share mode. Share normalizes each bucket to 100% so the
  delegation ratio is readable; count still answers "how much happened".
- **Usage burn rate** -- Claude Code, Codex and Ollama turns per hour (24h
  view) or per day (7d view), toggle in the panel header, mirroring Claude
  Code's own `/usage` command. Also shows a plain "ran on local Ollama"
  percentage, which stays legible no matter how the bars scale. For the
  Claude tiers this is deliberately *not* a "usage remaining" gauge: Anthropic
  publishes no running quota percentage, so there's no denominator to divide
  by. This shows actual recent volume as a proxy signal only -- check
  `/usage` itself for the authoritative view. Codex is the exception; see
  below, and see the burndown panel for what Claude *does* expose.
- **Rate limit burndown** -- quota remaining across the current 5-hour or
  7-day window for Claude and ChatGPT side by side, against a dashed diagonal
  marking the pace that would exhaust the window exactly at reset.

  The ChatGPT side is exact, straight from Codex. The Claude side needs more
  care, because an earlier version of this README was wrong: Anthropic does
  not publish a *running* percentage, but Claude Code does write a
  `quotaLimits` object into the transcript whenever a request is **rejected**
  with a 429, carrying `rateLimitType` (`five_hour` / `seven_day`) and the
  exact `resetsAt`. That gives window boundaries and an empirical ceiling,
  just no live gauge.

  From that, two things fall out. First, the 5-hour window is anchored to your
  first turn floored to a 10-minute boundary, then runs exactly 5 hours --
  reconstructing it that way reproduced 7 of 8 reported `resetsAt` values
  exactly (the eighth is off by 20 minutes because the anchoring turn left no
  usage record). A reset Anthropic actually reported always overrides the
  reconstruction. Second, the only available denominator is where lockouts
  have historically landed, which is a range rather than a number, so the
  chart shows the median as its zero point and shades the observed min-max as
  a danger band instead of pretending to a single threshold.

  Plan changes move that ceiling, so lockouts from an earlier plan are not
  evidence about the current one. The server records the account's rate-limit
  tier (that one field only) from `~/.claude.json` into
  `data/claude-plan.jsonl` whenever it changes, and the Claude chart only
  counts lockouts whose whole 5-hour window falls after the current tier
  began; the subtitle names the plan and its start date. The upgrade to Max 5x
  happened before this was recorded, so it was seeded by hand: lockouts up to
  2026-11-17 landed at 39-267M weighted cost (median about 180M), the two after
  it at 440M and 665M, and with the old ones mixed in the panel showed 0% left
  at 263M while requests were still going through.

  Consumption is measured as price-weighted cost, not turns or raw tokens
  (weights in `client/src/lib/burndown.js`): output ~5x input, cache write
  ~1.25x, cache read ~0.1x, Opus/Fable ~5x Sonnet, Haiku ~0.25x. Those are
  published price ratios, and using them tightens the spread of observed
  lockout points from 3.2x on raw tokens to 2.0x -- which is the evidence that
  the weighting tracks whatever Anthropic actually meters.

  Codex only reports while it is running, so once the window it last described
  has itself expired the panel says so rather than showing a stale percentage
  as though it were live. Which windows it publishes also changes over time:
  the 5-hour bucket here came from the per-model `codex_bengalfox` limit and
  stopped appearing on 2026-09-17, leaving only the weekly `codex` one. So the
  empty state distinguishes two cases that need opposite advice -- Codex idle
  (run something and it refreshes) versus Codex actively reporting its other
  limits but no longer publishing this window at all (nothing you do will
  refresh it). It decides by comparing the newest record for *this* window
  against the newest record of *any* window.
- **ChatGPT plan limits** -- actual rate-limit state, which Codex records
  into every session transcript, making this a real percentage-used gauge
  rather than a burn-rate proxy. Shows percent used, window length, and
  reset countdown. Codex reports several independent limit buckets keyed by
  `limit_id`: the main plan allowance (`codex`) plus per-model buckets (e.g.
  `codex_bengalfox` / GPT-5.3-Codex-Spark). Each is tracked as its own
  series -- merging them lets whichever bucket reported most recently win,
  which displays 0% used while the real plan sits at 45%. The window a
  bucket reports is not fixed either: the main bucket used to send a 5-hour
  primary plus a weekly secondary, and now sends a weekly primary with no
  secondary. So nothing assumes a window length; each meter is labelled from
  its own `window_minutes`. Values update only when Codex actually takes a
  turn, so while it sits idle they go stale rather than wrong.
- **Claude plan limits** -- the same kind of gauge for Claude: percent of the
  5-hour and weekly windows used, exactly as Anthropic reports it in the
  `anthropic-ratelimit-unified-<window>-utilization` / `-reset` response
  headers. Nothing on disk records those, so they come from the Smart Context
  proxy (`http://127.0.0.1:4711`), which keeps them for every response it
  relays; `services/claudePlanLimitsPoller.js` polls
  `/_smartcontext/rate-limits` every minute into
  `data/claude-plan-limits.jsonl`. Only traffic that passes through the proxy
  refreshes them -- Claude CLI subagents, not desktop-app sessions -- so
  between runs they go stale rather than wrong. The badge is the account's
  rate-limit tier, which `services/claudePlanWatcher.js` reads from
  `~/.claude.json` (that field only).
- **Smart Context** -- what the proxy is doing: mode (prune / shadow) and
  local model, requests split Claude / Codex, blocks trimmed and replayed,
  estimated tokens not sent, cache-read share, and the latency the local model
  adds, over 24 hours or 7 days. `services/smartContextPoller.js` copies an
  explicit allowlist of numeric fields from `/_smartcontext/requests` --
  never the prompt preview or notes the proxy keeps -- plus an `outcome`
  derived from them. A projection row shows what trimming would save with the
  current local model, joining the proxy's two offline results
  (`tools/keepbench.py` for the model's cut rate, `tools/savings_estimate.py`
  for what that cut rate saves on your real session history).

The browser client never polls anything itself -- it fetches history once on
load, then just listens on a websocket for whatever the server pushes. That
initial fetch passes its record limit as a `?limit=` query param; every
history route applies a much smaller default when it's omitted, so a panel
that forgets it silently charts only the newest few thousand records.
Closing the tab doesn't stop or start any polling; it only means nobody's
around to see the fast rate, so the server drops to its idle rate.

## What the desktop apps do and don't expose

Everything here is read from files the apps already write to disk. Nothing
logs into an account, reads credentials, or calls a vendor usage API.

| Source | Tracked? | Where it comes from |
| --- | --- | --- |
| Claude Code (CLI) | yes | `~/.claude/projects/**/*.jsonl` |
| Claude desktop app -- Code sessions | yes | same directory as the CLI |
| Codex desktop app | yes | `~/.codex/sessions/**/*.jsonl` |
| Ollama | yes | proxied through this server |
| Claude plan utilization | yes, via proxy | response headers captured by Smart Context (CLI traffic only) |
| Smart Context activity | yes | its local request log (`/_smartcontext/requests`), numbers only |
| Claude desktop app -- regular chat | **no** | server-side only |
| ChatGPT chat (web or app) | **no** | server-side only |

The two "no" rows are a platform limitation, not a missing feature. Plain
chat conversations with Claude and ChatGPT are stored on the vendors'
servers; the local app directories (`%APPDATA%\Claude`, the MSIX package
data) hold only Electron cache, cookies, and config, with no transcript or
token accounting to read. Getting those numbers would mean authenticating
as you against an account API, which this dashboard deliberately does not
do.

Note that on this machine the only OpenAI desktop app installed is **Codex**
(`OpenAI.Codex`) -- there's no separate ChatGPT desktop app. Codex signs in
with your ChatGPT account and bills against the same plan, which is why its
rate-limit buckets are labelled "ChatGPT plan limits" in the UI.

## Setup

```
cd server && npm install
cd ../client && npm install
```

Copy `server/.env.example` to `server/.env` and adjust if needed. All fields
are optional except pointing at the right Ollama host.

## Running

**Development** (hot reload, two processes):

```
# terminal 1
cd server && npm run dev

# terminal 2
cd client && npm run dev
```

Open the URL Vite prints (typically http://localhost:5173).

**Production** (single process, serves the built frontend too):

```
cd client && npm run build
cd ../server && npm start
```

Open http://localhost:4700 -- no separate frontend server needed.

## Starting automatically with Windows

`start-server.bat` runs the production server (rebuild the client first if
you've changed frontend code), and `start-hidden.vbs` launches it with no
visible console window, logging to `server/data/server.log` instead.

A shortcut to `start-hidden.vbs` is installed in the current user's Startup
folder (`shell:startup`), so it launches automatically at login. This uses
the Startup folder rather than Task Scheduler because Task Scheduler task
creation (`schtasks /create`) returned "Access is denied" on this machine --
likely a device policy restricting it for standard user accounts.

- **Disable/remove autostart:** delete `OllamaDashboard.lnk` from
  `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` (or run
  `shell:startup` in Explorer's address bar to get there).
- **Stop it manually right now:** find and kill the `node.exe` process
  serving port 4700 (Task Manager, or `Get-Process -Id (Get-NetTCPConnection
  -LocalPort 4700).OwningProcess | Stop-Process` in PowerShell).
- **Check it's alive / see errors:** tail `server/data/server.log`.

## Tracking real Ollama request usage

The server proxies everything it doesn't recognize as its own API straight
through to Ollama (default `http://localhost:11434`), inspecting
generate/chat responses for stats along the way. To have your existing
Ollama usage show up in the dashboard, point clients at this server instead
of Ollama directly:

```
# instead of the default localhost:11434
set OLLAMA_HOST=http://localhost:4700   # PowerShell: $env:OLLAMA_HOST = "http://localhost:4700"
ollama run qwen3-coder:latest
```

Any HTTP client (LangChain, custom scripts, etc.) that lets you set the
Ollama base URL works the same way. Traffic is forwarded unmodified -- this
server is a passthrough, not a cache or a mock.

If you don't redirect traffic through it, the "live performance" panel still
works (it just polls Ollama's `/api/ps` directly), but the "request
throughput" panel will stay empty since it only sees what's routed through it.

## Data storage

All history is appended to newline-delimited JSON files under `server/data/`
(gitignored). No database setup required.

`gpu-energy.json` holds the pre-aggregated hourly energy buckets plus a short
rolling buffer of raw power samples. It is rewritten atomically about once a
minute rather than appended to, since buckets are updated in place. Deleting
it re-backfills from `gpu-usage.jsonl` on the next start (complete past hours
only -- the in-progress hour is left to the live sampler so nothing is
double-counted).

`codex-watch-state.json` sits alongside them and is not history -- it holds
the Codex watcher's per-file byte offsets and thread/model lookups. Deleting
it is safe: the next start just re-scans `~/.codex/sessions` from the
beginning (about 20s for a gigabyte here) and dedupes against what's already
stored.

Because files are discovered in whatever order the watcher sees them, records
in `codex-usage.jsonl` and `codex-rate-limits.jsonl` are **not** guaranteed to
be in chronological order on disk. Anything that cares about ordering (the
rate-limit history chart) sorts by `ts` when reading.
