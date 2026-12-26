// Formats one SignalK Plugins page entry (scripts/build-signalk-plugins.mjs) as Markdown.
//
// Everything here comes from npm and the SignalK Plugin Registry, which any package author
// can influence, and Astro passes raw HTML in Markdown straight through. The offline copy is
// served from the boat's SignalK server, where injected script would run with the admin
// UI's origin. So every field is validated or escaped before it reaches the page:
//
// - names and versions must match npm's own rules, or the package is skipped
// - free text is Markdown-escaped, including "<" and "&", so it can't open HTML
// - URLs must parse as http(s), and are re-serialised (which percent-encodes quotes,
//   spaces and angle brackets) and HTML-escaped into attributes
import { faviconFor } from "./favicons.mjs";
import { badgeHtml } from "./score-badges.mjs";

// npm package names: optional @scope/, then URL-safe characters only. Uppercase is allowed for
// legacy packages; nothing that needs escaping in a URL path or Markdown link text.
const NPM_NAME = /^(?:@([a-z0-9][a-z0-9._~-]*)\/)?([a-z0-9][a-z0-9._~-]*)$/i;
// Semver, as npm requires on publish (and the App Store checks): digits, then an optional
// prerelease and an optional build suffix, each from [0-9A-Za-z.-]. Each is at most one group,
// so the pattern can't backtrack exponentially on a long, malformed version.
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const MAX_DESCRIPTION = 300;

/** @returns {{ scope: string | null, shortName: string } | null} */
export function parseName(name) {
  const match = typeof name === "string" ? name.match(NPM_NAME) : null;
  return match && { scope: match[1] ?? null, shortName: match[2] };
}

export const isVersion = (version) => typeof version === "string" && SEMVER.test(version);

export function parseDate(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date : null;
}

export const parseScore = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : undefined);

// A download or star count: a non-negative integer, or undefined.
export const parseCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);

const countFormat = new Intl.NumberFormat("en-GB");
export const formatCount = (n) => countFormat.format(n);

// One line of free text: control characters and runs of whitespace collapsed to a space, so
// it can't start a new Markdown or HTML block, and bidirectional overrides and isolates
// dropped, so it can't visually reorder the text around it. Capped in length.
function flatText(text, max = MAX_DESCRIPTION) {
  const flat = String(text)
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

// One line of free text, as plain text (for the RSS feed, which escapes it as XML).
export const plainText = (text) => flatText(text);

// Escape everything that could start Markdown syntax or HTML in a line of free text.
export const escapeMarkdown = (text, max) => flatText(text, max).replace(/[\\`*_[\]<>|#&~!]/g, "\\$&");

// The App Store's own keywords are shown as `webapp` and `categories` instead.
const STRUCTURAL_KEYWORDS = new Set(["signalk-node-server-plugin", "signalk-webapp", "signalk-embeddable-webapp"]);
const KEYWORD = /^[a-z0-9][a-z0-9 .+#-]{0,39}$/;
// npm user names, for a package's publisher.
const NPM_USER = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export const parseUser = (name) => (typeof name === "string" && NPM_USER.test(name) ? name : null);

// An npm package's keywords, reduced to short lowercase tokens, for agents and structured data
// in place of free-text descriptions (see build-signalk-plugins.mjs).
export function cleanKeywords(keywords) {
  if (!Array.isArray(keywords)) return [];
  const clean = keywords
    .filter((k) => typeof k === "string")
    .map((k) => k.trim().toLowerCase())
    .filter((k) => KEYWORD.test(k) && !STRUCTURAL_KEYWORDS.has(k) && !k.startsWith("signalk-category-"));
  return [...new Set(clean)].slice(0, 15);
}

export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// npm repository fields come in several forms ("git+https://github.com/x/y.git",
// "git@github.com:x/y.git", "github:x/y"). Returns a browsable http(s) URL, or null.
export function sourceUrl(repository) {
  if (typeof repository !== "string") return null;
  const candidate = repository
    .trim()
    .replace(/^git\+/, "")
    .replace(/^git@([^:/\s]+):/, "https://$1/")
    .replace(/^github:/, "https://github.com/")
    .replace(/^git:\/\//, "https://")
    .replace(/\.git$/, "");
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url.href;
}

// Category pages are two levels deep (/signalk-plugins/ais/), and public/images/ is copied
// from docs/images/ by sync-readme.mjs. Raw HTML, like sync-readme's favicons, so Astro
// doesn't try to resolve it as an optimised asset.
const icon = (file, alt) => `<img src="../../images/icons/${file}" alt="${escapeHtml(alt)}" width="16" height="16">`;

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDate = (date) => dateFormat.format(date);

/**
 * @param {{ name: string, shortName: string, scope: string | null, description: string,
 *   version: string, date: Date | null, webapp: boolean, score?: number,
 *   downloads?: { weekly: number, monthly?: number } | null, stars?: number,
 *   sourceUrl: string | null, scoreBadge?: string | null }} plugin  already validated by the caller (see parseName etc.)
 */
export function formatEntry(plugin) {
  const { name, shortName, scope, description, version, date, webapp, score, downloads, stars, sourceUrl: source } = plugin;
  // NPM_NAME leaves nothing to encode; the scope's "@" is valid in a URL path.
  const npmUrl = `https://www.npmjs.com/package/${name}`;
  const facts = [
    webapp ? "webapp" : null,
    `v${version}`,
    date ? `updated ${formatDate(date)}` : null,
    score === undefined ? "not yet scored" : `score ${score}`,
    downloads ? `${formatCount(downloads.weekly)} downloads/week` : null,
    stars === undefined ? null : `${formatCount(stars)} ${stars === 1 ? "star" : "stars"}`,
  ].filter(Boolean);
  const text = description ? ` - ${escapeMarkdown(description)}` : "";
  const publisher = scope ? ` Published by ${escapeMarkdown(scope)}.` : "";
  let link = "";
  if (source) {
    const host = faviconFor(source);
    const content = host ? icon(host.icon, `Source on ${host.site}`) : "Source";
    link = ` <a href="${escapeHtml(source)}">${content}</a>`;
  }
  return `- ${icon("npm.svg", "")} [${escapeMarkdown(shortName)}](${npmUrl})${badgeHtml(plugin.scoreBadge)}${text} *(${facts.join(", ")})*${publisher}${link}`;
}

// One new plugin on the What's New page (scripts/build-whats-new.mjs), read back from the
// generated JSON: re-checked here rather than trusted, so a bad name or date drops the entry,
// and the description is escaped like any other npm text. Returns null if it doesn't check out.
/**
 * @param {{ name: unknown, description?: unknown, firstPublished?: unknown,
 *   scoreBadge?: unknown, categoryLinks?: Array<{ name: string, slug: string }> }} plugin
 * @param {"../signalk-plugins/" | "../"} categoryBase  where the category pages are, from the page
 *   the entry is on: What's New, or the New Plugins page beside them
 * @returns {string | null}
 */
export function formatNewPlugin(plugin, categoryBase = "../signalk-plugins/") {
  if (categoryBase !== "../signalk-plugins/" && categoryBase !== "../") return null;
  if (!parseName(plugin?.name)) return null;
  const day = typeof plugin.firstPublished === "string" && /^\d{4}-\d{2}-\d{2}$/.test(plugin.firstPublished) ? parseDate(plugin.firstPublished) : null;
  if (!day) return null;
  const text = typeof plugin.description === "string" && plugin.description.trim() ? ` - ${escapeMarkdown(plugin.description)}` : "";
  const categories = (plugin.categoryLinks ?? [])
    .filter(({ slug }) => /^[a-z0-9-]+$/.test(slug))
    .map(({ name, slug }) => `[${escapeMarkdown(name)}](${categoryBase}${slug}/)`)
    .join(", ");
  // NPM_NAME leaves nothing to encode in the URL or escape in the link text.
  return `- [${plugin.name}](https://www.npmjs.com/package/${plugin.name})${badgeHtml(plugin.scoreBadge)}${text} *(first published ${formatDate(day)}${categories ? `, in ${categories}` : ""})*`;
}

// Who publishes a package: its npm scope ("@signalk"), or for an unscoped one, the npm user
// who published it ("tkurki"). The "@" keeps them apart: anyone can register a user name, and
// one that matches an organisation's scope mustn't be counted as that organisation.
export const publisherOf = (plugin) => (plugin.scope ? `@${plugin.scope}` : (plugin.publisher ?? null));

// npm's page for a publisher. Both forms are validated (NPM_NAME, NPM_USER), so URL-safe.
export const publisherUrl = (plugin) =>
  plugin.scope ? `https://www.npmjs.com/org/${plugin.scope}` : plugin.publisher ? `https://www.npmjs.com/~${plugin.publisher}` : null;

// Publisher totals as read back from the generated JSON by the home page hero: re-checked
// here rather than trusted, so a bad value is dropped, never rendered.
const PUBLISHER = /^(?:@[a-z0-9][a-z0-9._~-]*|[a-z0-9][a-z0-9._-]{0,63})$/i;
export function safePublishers(list, count) {
  return (Array.isArray(list) ? list : [])
    .filter(
      (p) =>
        typeof p?.name === "string" &&
        PUBLISHER.test(p.name) &&
        typeof p.url === "string" &&
        /^https:\/\/www\.npmjs\.com\/(?:org\/|~)[a-z0-9._~-]+$/i.test(p.url) &&
        parseCount(p.downloads) !== undefined &&
        parseCount(p.packages) > 0,
    )
    .slice(0, count)
    .map(({ name, url, downloads, packages }) => ({ name, url, downloads, packages }));
}

// Last week's downloads against the weekly average over the last 30 days: "up", "down", or
// "flat". So that most figures stay flat (plain), each is rounded to half-steps of the larger
// one's leading digit (500s in the thousands, 50s in the hundreds), the busier one down and the
// quieter one up, before comparing: 1,450 against 1,201 compares 1,000 with 1,500, so it's flat;
// 2,000 against 1,201 compares 2,000 with 1,500, so it's up.
export function downloadsTrend(weekly, monthly) {
  if (parseCount(weekly) === undefined || parseCount(monthly) === undefined) return "flat";
  const average = (monthly * 7) / 30;
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(Math.max(weekly, average, 1))) / 2);
  if (Math.floor(weekly / unit) > Math.ceil(average / unit)) return "up";
  if (Math.ceil(weekly / unit) < Math.floor(average / unit)) return "down";
  return "flat";
}
const TREND_TEXT = { up: "up on the month", down: "down on the month" };

// Sorts a version as numbers, major then minor then patch ("2.10.0" after "2.9.1").
const versionKey = (version) =>
  version
    .split(/[-+]/)[0]
    .split(".")
    .map((n) => n.padStart(6, "0"))
    .join(".");

// The leaderboard's columns, the figures together and the descriptors last: heading, the direction it sorts in first (busiest, newest and
// highest first; names A-Z), and the cell for a plugin: its HTML and, for columns that don't
// sort by their text, the value they sort by (numbers as numbers, anything else as text).
// Empty cells sort last either way. Free text is only ever cell content, never an attribute.
const LEADERBOARD_COLUMNS = [
  ["#", "asc", (p, rank) => [String(rank), rank]],
  [
    "Name",
    "asc",
    (p) => {
      let source = "";
      if (p.sourceUrl) {
        const host = faviconFor(p.sourceUrl);
        source = ` <a href="${escapeHtml(p.sourceUrl)}">${host ? icon(host.icon, `Source on ${host.site}`) : "Source"}</a>`;
      }
      // NPM_NAME leaves nothing to encode in the URL.
      return [`<a href="https://www.npmjs.com/package/${p.name}">${escapeHtml(flatText(p.shortName))}</a>${badgeHtml(p.scoreBadge)}${source}`];
    },
  ],
  ["Downloads/year", "desc", (p) => [p.downloads.yearly === undefined ? "" : formatCount(p.downloads.yearly), p.downloads.yearly ?? ""]],
  [
    "Downloads/week",
    "desc",
    // Coloured by downloadsTrend (styles in components/SortableTable.astro), with the same said
    // in words for screen readers, so colour isn't the only signal.
    (p) => {
      const trend = downloadsTrend(p.downloads.weekly, p.downloads.monthly);
      const count = formatCount(p.downloads.weekly);
      return [
        trend === "flat" ? count : `<span class="trend-${trend}">${count}<span class="sr-only"> (${TREND_TEXT[trend]})</span></span>`,
        p.downloads.weekly,
      ];
    },
  ],
  ["Downloads/month", "desc", (p) => [p.downloads.monthly === undefined ? "" : formatCount(p.downloads.monthly), p.downloads.monthly ?? ""]],
  ["Score", "desc", (p) => (p.score === undefined ? ["", ""] : [String(p.score), p.score])],
  ["Stars", "desc", (p) => (p.stars === undefined ? ["", ""] : [formatCount(p.stars), p.stars])],
  ["Version", "desc", (p) => [escapeHtml(p.version), versionKey(p.version)]],
  ["Released", "desc", (p) => (p.date ? [formatDate(p.date), p.date.toISOString().slice(0, 10)] : ["", ""])],
  [
    "Category",
    "asc",
    // App Store categories, linked to their pages beside this one. Names and slugs are the
    // site's own (signalk-categories.mjs), not npm's, but checked and escaped all the same.
    (p) => [
      (p.categoryLinks ?? [])
        .filter(({ slug }) => /^[a-z0-9-]+$/.test(slug))
        .map(({ name, slug }) => `<a href="../${slug}/">${escapeHtml(flatText(name))}</a>`)
        .join(", "),
    ],
  ],
  ["Publisher", "asc", (p) => [escapeHtml(flatText(publisherOf(p) ?? ""))]],
];

/**
 * The SignalK plugin leaderboard as an HTML table, its rows in rank order; sorted in the
 * browser by components/SortableTable.astro. Raw HTML in Markdown isn't parsed as Markdown,
 * so every value is HTML-escaped (and the table has no blank lines, which would end it).
 * @param {Array<{ name: string, shortName: string, scope: string | null, publisher?: string | null,
 *   categoryLinks: Array<{ name: string, slug: string }>, version: string, date: Date | null,
 *   score?: number, stars?: number, downloads: { weekly: number, monthly?: number, yearly?: number },
 *   sourceUrl: string | null, scoreBadge?: string | null }>} plugins
 */
export function formatLeaderboard(plugins) {
  const head = LEADERBOARD_COLUMNS.map(
    ([label, sort], i) => `<th scope="col" data-sort="${sort}"${i === 0 ? ' aria-sort="ascending"' : ""}>${escapeHtml(label).replace("/", "/<br>")}</th>`,
  ).join("");
  const rows = plugins.map((plugin, i) => {
    const cells = LEADERBOARD_COLUMNS.map(([, , cell]) => {
      const [html, value] = cell(plugin, i + 1);
      return value === undefined ? `<td>${html}</td>` : `<td data-value="${escapeHtml(value)}">${html}</td>`;
    }).join("");
    return `<tr id="rank-${i + 1}">${cells}</tr>`;
  });
  return [`<table class="leaderboard" data-sortable>`, `<thead><tr>${head}</tr></thead>`, "<tbody>", ...rows, "</tbody>", "</table>"].join("\n");
}
