// Fetching JSON from npm and GitHub, for the build scripts.
const TIMEOUT_MS = 60_000;

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export class HttpError extends Error {
  constructor(url, status) {
    super(`${url}: HTTP ${status}`);
    this.status = status;
  }
}

// Retries a throttled (429) or failed (5xx) request, waiting as long as Retry-After asks (at
// most a minute), or backing off 5, 10, 20, 40s, so a busy npm slows the build rather than failing it.
// The downloads API passes retryThrottled: false, to stop at the first 429 instead.
export async function fetchJson(url, attempts = 5, { retryThrottled = true, ...init } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return res.json();
    if (attempt >= attempts || (res.status !== 429 && res.status < 500) || (res.status === 429 && !retryThrottled))
      throw new HttpError(url, res.status);
    const retryAfter = Number(res.headers.get("retry-after"));
    await sleep((retryAfter > 0 ? Math.min(retryAfter, 60) : 5 * 2 ** (attempt - 1)) * 1000);
  }
}
