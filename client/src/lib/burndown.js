export const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
export const SEVEN_DAY_MS = 7 * 24 * 60 * 60 * 1000;

// Claude's 5-hour window is anchored to your first turn, floored to a
// 10-minute boundary, then runs exactly 5 hours. Verified against 8 separate
// lockouts: every `resetsAt` Claude reported was exactly 5h after the
// 10-minute floor of the first turn in that window.
const ANCHOR_GRID_MS = 10 * 60 * 1000;

// Relative cost weights. These are the published price ratios (output ~5x
// input, cache write ~1.25x, cache read ~0.1x; Opus/Fable ~5x Sonnet, Haiku
// ~0.25x), not invented numbers. Applying them tightens the spread of
// observed lockout points from 3.2x on raw tokens to 2.0x, which is why the
// burndown measures weighted cost rather than a token or turn count.
function modelWeight(model) {
  const m = (model || "").toLowerCase();
  if (m.includes("opus") || m.includes("fable")) return 5;
  if (m.includes("haiku")) return 0.25;
  return 1;
}

export function weightedCost(record) {
  return (
    modelWeight(record.model) *
    ((record.inputTokens ?? 0) +
      (record.outputTokens ?? 0) * 5 +
      (record.cacheCreationTokens ?? 0) * 1.25 +
      (record.cacheReadTokens ?? 0) * 0.1)
  );
}

function floorTo(ts, grid) {
  return Math.floor(ts / grid) * grid;
}

// Finds the window currently in progress. `resets` are any exact reset
// timestamps Claude has reported for this window type -- if one of them is
// still in the future it wins outright, since that came from Anthropic rather
// than from our reconstruction.
export function currentWindow(records, resets, windowMs, now) {
  const known = resets
    .filter((r) => r > now - windowMs && r > 0)
    .sort((a, b) => a - b)
    .find((r) => r > now);
  if (known) return { start: known - windowMs, end: known, source: "reported" };

  // Otherwise walk forward, opening a new window at each first-turn-after-the
  // -last-one-closed. A reset Anthropic already reported is an exact boundary,
  // so start the walk there rather than guessing from an arbitrary lookback.
  const lastReported = resets.filter((r) => r <= now).sort((a, b) => b - a)[0] ?? null;
  const floorTs = lastReported ?? now - windowMs * 4;
  const candidates = records
    .map((r) => r.ts)
    .filter((ts) => ts <= now && ts >= floorTs)
    .sort((a, b) => a - b);
  let start = null;
  for (const ts of candidates) {
    if (start === null || ts >= start + windowMs) start = floorTo(ts, ANCHOR_GRID_MS);
  }
  if (start === null) return null;
  return { start, end: start + windowMs, source: "inferred" };
}

// Anthropic's weekly window resets on a fixed schedule, so step the last
// reported seven_day reset forward in 7-day strides to find the live one.
export function currentWeeklyWindow(resets, now) {
  if (resets.length) {
    const anchor = Math.max(...resets);
    let end = anchor;
    while (end <= now) end += SEVEN_DAY_MS;
    return { start: end - SEVEN_DAY_MS, end, source: "reported" };
  }
  return { start: now - SEVEN_DAY_MS, end: now, source: "rolling" };
}

// Cumulative weighted cost through the window, as a series of points.
export function buildBurndown(records, window, now) {
  const inWindow = records
    .filter((r) => r.ts >= window.start && r.ts <= window.end)
    .sort((a, b) => a.ts - b.ts);
  const points = [];
  let total = 0;
  for (const r of inWindow) {
    total += weightedCost(r);
    points.push({ ts: r.ts, cost: total });
  }
  // Carry the line forward to "now" so a quiet stretch reads as flat rather
  // than as the window having ended.
  if (points.length && now > points[points.length - 1].ts && now <= window.end) {
    points.push({ ts: Math.min(now, window.end), cost: total });
  }
  return { points, total, turns: inWindow.length };
}

// The tier in effect now and when it began. A plan change moves the ceiling,
// so a lockout on the old plan says nothing about where the new one cuts off:
// after the Max 5x upgrade the old lockouts (39-267M) kept the panel at 0% left
// while requests were still going through at 263M. `since` is the start of the
// unbroken run of records carrying the current tier.
export function currentPlan(planRecords) {
  if (!planRecords.length) return null;
  const sorted = [...planRecords].sort((a, b) => a.ts - b.ts);
  const tier = sorted[sorted.length - 1].tier;
  let since = sorted[sorted.length - 1].ts;
  for (let i = sorted.length - 1; i >= 0 && sorted[i].tier === tier; i--) since = sorted[i].ts;
  return { tier, since };
}

export function formatTier(tier) {
  if (!tier) return "unknown plan";
  const max = /max_(\d+x)/i.exec(tier);
  if (max) return `Max ${max[1]}`;
  if (/pro/i.test(tier)) return "Pro";
  return tier;
}

// Empirical ceiling: what the weighted cost actually reached in each window
// that ended in a 429. There is no published limit to compare against, so
// this is the only denominator available -- and it's a range, not a number.
export function lockoutStats(records, lockouts, windowMs) {
  const totals = [];
  const seen = new Set();
  for (const l of lockouts) {
    if (!l.resetsAt || seen.has(l.resetsAt)) continue;
    seen.add(l.resetsAt);
    const start = l.resetsAt - windowMs;
    let sum = 0;
    for (const r of records) {
      if (r.ts >= start && r.ts <= l.resetsAt) sum += weightedCost(r);
    }
    if (sum > 0) totals.push(sum);
  }
  if (!totals.length) return null;
  totals.sort((a, b) => a - b);
  return {
    min: totals[0],
    max: totals[totals.length - 1],
    median: totals[Math.floor(totals.length / 2)],
    samples: totals.length,
  };
}

export function formatCost(cost) {
  if (cost >= 1e9) return `${(cost / 1e9).toFixed(2)}B`;
  if (cost >= 1e6) return `${(cost / 1e6).toFixed(1)}M`;
  if (cost >= 1e3) return `${(cost / 1e3).toFixed(0)}K`;
  return String(Math.round(cost));
}

export function formatCountdown(ms) {
  if (ms <= 0) return "resetting";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

// Codex reports each limit bucket as a primary/secondary pair, and which slot
// holds which window is not fixed -- the main "codex" bucket used to send
// 5h as primary and weekly as secondary, and now sends weekly as primary with
// no secondary. So pick by matching window_minutes, not by slot, preferring
// the main plan bucket over per-model ones.
export function codexSeriesForWindow(records, windowMinutes, now) {
  const matches = (r, slot) => r[`${slot}WindowMinutes`] === windowMinutes;
  const buckets = new Map();
  for (const r of records) {
    for (const slot of ["primary", "secondary"]) {
      if (!matches(r, slot)) continue;
      const id = r.limitId ?? "codex";
      if (!buckets.has(id)) buckets.set(id, { id, limitName: r.limitName ?? null, rows: [] });
      buckets.get(id).rows.push({
        ts: r.ts,
        used: r[`${slot}UsedPercent`],
        resetsAt: r[`${slot}ResetsAt`],
      });
    }
  }
  if (!buckets.size) return null;
  for (const b of buckets.values()) {
    b.rows.sort((a, b2) => a.ts - b2.ts);
    b.latest = b.rows[b.rows.length - 1];
    b.expired = !b.latest?.resetsAt || b.latest.resetsAt <= now;
  }
  // Prefer the main plan bucket, but only while it still describes a live
  // window -- it stops reporting a given window length entirely (5h moved to
  // the per-model buckets here), and a three-day-old "codex" reading must not
  // win over a per-model bucket that reported an hour ago.
  const all = [...buckets.values()];
  const live = all.filter((b) => !b.expired);
  const freshest = (list) =>
    [...list].sort((a, b) => (b.latest?.resetsAt ?? 0) - (a.latest?.resetsAt ?? 0))[0];
  // The main-bucket preference only applies among live buckets. With nothing
  // live, fall through to whichever reported most recently, so a three-day-old
  // "codex" reading doesn't outrank a per-model one from this afternoon.
  const chosen = live.length ? (live.find((b) => b.id === "codex") ?? freshest(live)) : freshest(all);

  const latest = chosen.latest;
  const resetsAt = latest?.resetsAt ?? null;
  if (!resetsAt) return null;
  const windowMs = windowMinutes * 60 * 1000;
  const start = resetsAt - windowMs;

  const points = chosen.rows
    .filter((r) => r.ts >= start && r.ts <= resetsAt && r.used != null)
    .map((r) => ({ ts: r.ts, used: r.used }));

  return {
    limitId: chosen.id,
    limitName: chosen.limitName,
    window: { start, end: resetsAt, source: "reported" },
    points,
    used: latest?.used ?? null,
    lastReportedAt: latest?.ts ?? null,
    // Codex only reports while it is running. Once the window it last
    // described has itself expired, those percentages belong to a window that
    // has since reset -- live-looking but wrong, so the panel says so instead.
    expired: chosen.expired,
  };
}
