// In-process metrics. shortcut: single-instance counters, move to Prometheus when scaling out.
const routes = new Map();
export function record(route, status, ms) {
  const m = routes.get(route) ?? { count: 0, errors: 0, durations: [] };
  m.count++;
  if (status >= 500) m.errors++;
  m.durations.push(ms);
  if (m.durations.length > 500) m.durations.shift();
  routes.set(route, m);
}
const pct = (arr, p) => (arr.length ? [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0);
export function snapshot() {
  return [...routes].map(([route, m]) => ({ route, count: m.count, errors: m.errors, p50ms: pct(m.durations, 0.5), p95ms: pct(m.durations, 0.95) }));
}
