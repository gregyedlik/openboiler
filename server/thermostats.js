const EXPIRED_MS = 45 * 60 * 1000;
const FRESH_MS = 20 * 60 * 1000;

export function createThermostatCache({ url, fetchImpl = fetch, now = Date.now }) {
  let cached = null;
  let pending = null;
  let nextFetchAt = 0;
  let sourceUnavailable = false;
  const age = (ts) => !Number.isFinite(ts) || ts <= 0 || ts > now() ? 'none'
    : now() - ts > EXPIRED_MS ? 'expired' : now() - ts > FRESH_MS ? 'stale' : 'fresh';
  return async function getThermostats() {
    if (pending) await pending;
    else if (now() >= nextFetchAt) {
      pending = (async () => {
        try {
          const response = await fetchImpl(url, {
            signal: AbortSignal.timeout(2000), redirect: 'error',
          });
          if (!response.ok) throw new Error(`Thermostat source HTTP ${response.status}`);
          const data = await response.json();
          // The AC service decides which rooms it publishes; the dashboard picks them by id.
          if (!Array.isArray(data) || data.length < 1 || data.length > 40
            || data.some((entry) => !entry || typeof entry.id !== 'string')) {
            throw new Error('Invalid thermostat response');
          }
          cached = data;
          sourceUnavailable = false;
        } catch (error) {
          sourceUnavailable = true;
          if (!cached) throw error;
        } finally {
          nextFetchAt = now() + 30000;
        }
      })();
      try { await pending; } finally { pending = null; }
    }
    if (!cached) throw new Error('Thermostat source is unavailable');
    return cached.map((entry) => {
      const freshness = age(entry.observedAt);
      const relayFreshness = age(entry.relayObservedAt);
      const targetFreshness = age(entry.targetObservedAt);
      return {
        ...entry, freshness, relayFreshness, targetFreshness, sourceUnavailable,
        temperature: ['fresh', 'stale'].includes(freshness) ? entry.temperature : null,
        relay_on: ['fresh', 'stale'].includes(relayFreshness) ? entry.relay_on : null,
        target_temp: ['fresh', 'stale'].includes(targetFreshness) ? entry.target_temp : null,
      };
    });
  };
}
