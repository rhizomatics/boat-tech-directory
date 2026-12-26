// SignalK server releases, from their GitHub release notes: for the What's Hot page's hero
// (components/ServerReleaseHero.astro, through scripts/build-signalk-server.mjs) and the
// newsletter (scripts/build-newsletter.mjs).
//
// The notes list pull requests as conventional commits ("- feat(appstore): let read-only
// users browse the store"), each with its number on the line below. Their titles are
// contributors' own text, so whatever shows them must escape them; links are built from the
// validated tag and number, never taken from the notes.
import { fetchJson } from "./fetch-json.mjs";
import { plainText } from "./signalk-format.mjs";

const REPO = "https://github.com/SignalK/signalk-server";
const API = "https://api.github.com";
const TAG = /^v(\d+\.\d+\.\d+)$/;
const DAY_MS = 24 * 3600 * 1000;

const token = () => process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const headers = () => ({ accept: "application/vnd.github+json", ...(token() ? { authorization: `Bearer ${token()}` } : {}) });

const CONVENTIONAL = /^([a-z]+)(?:\(([^)]*)\))?!?:\s*(.+)$/i;
// Features of the project's own build and contributor tooling, not of the server.
const TOOLING = new Set(["agents", "ci", "plugin-ci", "release", "deps"]);
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * @param {string} body a release's notes
 * @returns {{ features: Array<{ text: string, pr: number | null, url: string | null }>, fixes: number }}
 */
export function parseNotes(body) {
  const features = new Map();
  const fixes = new Set();
  let inFeatures = false;
  const lines = String(body ?? "").split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (/^#+\s/.test(line)) inFeatures = /features/i.test(line);
    const item = line.match(/^[-*]\s+(.+)$/)?.[1];
    if (!item) continue;
    const pr = Number(lines[i + 1]?.match(/^\s+[-*]\s+PR:\s*#(\d{1,7})\s*$/)?.[1]) || null;
    const [, type, scope, title] = item.match(CONVENTIONAL) ?? [null, inFeatures && pr ? "feat" : "", undefined, item];
    // The same change can be listed twice, under "Main New Features" and again below.
    const key = pr ?? title;
    if (/^fix$/i.test(type)) fixes.add(key);
    else if (/^(?:feat|feature)$/i.test(type) && !TOOLING.has(scope) && !features.has(key))
      features.set(key, { text: capitalise(plainText(title.replace(/\*\*/g, ""))), pr, url: pr && `${REPO}/pull/${pr}` });
  }
  return { features: [...features.values()], fixes: fixes.size };
}

/** GitHub releases as [{ version, date, url, features, fixes }], newest first, without prereleases. */
export function parseReleases(list) {
  return (Array.isArray(list) ? list : [])
    .flatMap((r) => {
      const version = typeof r?.tag_name === "string" ? r.tag_name.match(TAG)?.[1] : null;
      const date = new Date(r?.published_at ?? NaN);
      if (!version || r.draft || r.prerelease || !Number.isFinite(date.getTime())) return [];
      return [{ version, date: date.toISOString(), url: `${REPO}/releases/tag/v${version}`, ...parseNotes(r.body) }];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Releases published from `since` up to, not including, `until`. */
export async function serverReleases(since, until = new Date(Date.now() + DAY_MS)) {
  const found = [];
  for (let page = 1; page <= 5; page++) {
    const list = await fetchJson(`${API}/repos/SignalK/signalk-server/releases?per_page=100&page=${page}`, 3, { headers: headers() });
    found.push(...parseReleases(list));
    if (list.length < 100 || new Date(list.at(-1).published_at) < since) break;
  }
  return found.filter((r) => new Date(r.date) >= since && new Date(r.date) < until);
}

// Puts the biggest changes first, by lines added in the pull request: a rough guide, but it
// does put a new API or a rewritten screen above a new button. GitHub's GraphQL API needs a
// token (GH_TOKEN); without one, or if it fails, the order stays as it is.
export async function bySize(features) {
  const numbers = [...new Set(features.map((f) => f.pr).filter(Boolean))];
  if (!numbers.length) return features;
  if (!token()) {
    console.warn("signalk-server: no GH_TOKEN, so server features are in release order, not biggest first");
    return features;
  }
  const size = new Map();
  try {
    for (let i = 0; i < numbers.length; i += 100) {
      const fields = numbers.slice(i, i + 100).map((n) => `p${n}: pullRequest(number: ${n}) { additions }`);
      const body = JSON.stringify({ query: `{ repository(owner: "SignalK", name: "signalk-server") { ${fields.join(" ")} } }` });
      const { data } = await fetchJson(`${API}/graphql`, 3, { method: "POST", headers: headers(), body });
      for (const [key, pr] of Object.entries(data?.repository ?? {})) size.set(Number(key.slice(1)), pr?.additions ?? 0);
    }
  } catch (error) {
    console.warn(`signalk-server: couldn't size the pull requests (${error.message})`);
    return features;
  }
  return [...features].sort((a, b) => (size.get(b.pr) ?? 0) - (size.get(a.pr) ?? 0));
}
