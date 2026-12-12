#!/usr/bin/env node
// Generates the SignalK Plugins pages: an index page listing the categories, and a page per
// SignalK App Store category, built from the same live data the App Store itself uses:
//
//   - npm search, for the keywords the App Store searches (name, description, category
//     keywords, last published date)
//   - the SignalK Plugin Registry (https://signalk.org/signalk-plugin-registry/), for the
//     composite score, test results and GitHub stars
//   - npm's downloads API, for live weekly, monthly and yearly downloads (see liveDownloads)
//
// A "Top 50" page, the leaderboard, ranks the packages by their downloads over the last 12
// months, leaving out the ones the server installs along with itself (see serverBundled). A
// "What's Hot" page ranks the packages released in the last two weeks by their downloads last
// week. An RSS feed (public/signalk-plugins-new.xml) lists the packages first published in the
// last NEW_DAYS, across all categories.
//
// Categories follow the App Store's rules (see ../src/signalk-categories.mjs). Packages the
// server marks deprecated are left out. `@signalk/` packages also get an "Official" page.
//
// Must run *after* sync-readme.mjs, which wipes src/content/docs/. If the data can't be
// fetched (offline dev, npm outage), it writes a placeholder index page and carries on, so
// the rest of the build still works.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORIES, DEFAULT_MODULE_CAT_KEYWORDS, DEPRECATED, SIGNALK_GROUPS, SIGNALK_HOT, SIGNALK_NEW, SIGNALK_TOP, signalkPageTitle } from "../src/signalk-categories.mjs";
import {
  cleanKeywords,
  escapeHtml,
  escapeMarkdown,
  formatDate,
  formatEntry,
  formatLeaderboard,
  formatNewPlugin,
  isVersion,
  parseCount,
  parseDate,
  parseName,
  parseScore,
  parseUser,
  plainText,
  publisherOf,
  publisherUrl,
  sourceUrl,
} from "../src/signalk-format.mjs";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = resolve(siteDir, "src/content/docs");
const pagesDir = resolve(docsDir, "signalk-plugins");
// Structured copies of the same data:
// - public/signalk-plugins.json, for agents (linked from llms.txt). Names and keywords only:
//   no free-text descriptions, which any package author controls (prompt injection).
// - generated/signalk-plugins.json, not published, with descriptions, for the pages'
//   schema.org JSON-LD (src/components/Head.astro).
const dataPath = resolve(siteDir, "public/signalk-plugins.json");
const feedPath = resolve(siteDir, "public/signalk-plugins-new.xml");
const internalDataPath = resolve(siteDir, "generated/signalk-plugins.json");
const SITE = "https://boat-tech-directory.rhizomatics.org.uk";

const SEARCH_KEYWORDS = ["signalk-node-server-plugin", "signalk-embeddable-webapp", "signalk-webapp"];
const WEBAPP_KEYWORDS = new Set(["signalk-embeddable-webapp", "signalk-webapp"]);
const REGISTRY_URL = "https://signalk.org/signalk-plugin-registry/index.json";
const REGISTRY_PAGE = "https://signalk.org/signalk-plugin-registry/";
// One year of daily figures per package: the week, month and year all come from one request.
const DOWNLOADS_URL = "https://api.npmjs.org/downloads/range/last-year/";
const PACKAGE_URL = "https://registry.npmjs.org/";
const SERVER_PACKAGE = "signalk-server";
const TIMEOUT_MS = 60_000;
const ACTIVE_DAYS = 90;
// The downloads API takes up to 128 unscoped names per request; scoped ones one at a time.
const BULK_MAX = 128;
// Live figures are fetched for the packages that could make the Top 50 or What's Hot: the
// SHORTLIST most downloaded by npm search's weekly figures, the SHORTLIST most by its monthly
// ones, and everything released in the last RECENT_DAYS (for What's Hot, the new plugins feed
// and What's New, which need to know which are new: see sumRange). Unscoped ones come in bulk, BULK_MAX to a
// request; scoped ones need a request each, so at most MAX_SCOPED of them, the busiest first.
// That keeps a build to about 15 requests, two seconds apart, and the first throttled (429)
// answer ends them without a retry (see liveDownloads). A longer horizon than a year would
// need several requests per package, so isn't attempted.
const SHORTLIST = 100;
const MAX_SCOPED = 12;
const PAUSE_MS = 2000;
const HOT_DAYS = 14;
// The feed lists packages whose downloads started in the last NEW_DAYS (see sumRange); What's
// New (scripts/build-whats-new.mjs) those in its own 90 days, so the shortlist covers that.
const NEW_DAYS = 30;
const RECENT_DAYS = 90;
const DAY_MS = 24 * 3600 * 1000;

const OFFICIAL = SIGNALK_GROUPS[0];
const UNCATEGORIZED = SIGNALK_GROUPS.at(-1);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

class HttpError extends Error {
  constructor(url, status) {
    super(`${url}: HTTP ${status}`);
    this.status = status;
  }
}

// Retries a throttled (429) or failed (5xx) request, waiting as long as Retry-After asks (at
// most a minute), or backing off 5, 10, 20, 40s, so a busy npm slows the build rather than failing it.
// The downloads API passes retryThrottled: false, to stop at the first 429 instead.
async function fetchJson(url, attempts = 5, { retryThrottled = true } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return res.json();
    if (attempt >= attempts || (res.status !== 429 && res.status < 500) || (res.status === 429 && !retryThrottled))
      throw new HttpError(url, res.status);
    const retryAfter = Number(res.headers.get("retry-after"));
    await sleep((retryAfter > 0 ? Math.min(retryAfter, 60) : 5 * 2 ** (attempt - 1)) * 1000);
  }
}

// Weekly, monthly and yearly downloads from one /downloads/range/last-year response: its last
// 7 and 30 days, which match npm's own last-week and last-month figures, and all 365. If the
// year starts with no downloads at all, the package is newer than that: `firstDay` is the
// first day it was downloaded, near enough the day it was first published. (npm search and the
// registry only give the latest release's date, and a package's full history costs a request.)
function sumRange(range) {
  const days = Array.isArray(range?.downloads) ? [...range.downloads] : [];
  if (days.length < 30 || !days.every((d) => parseCount(d?.downloads) !== undefined && typeof d.day === "string")) return null;
  days.sort((a, b) => a.day.localeCompare(b.day));
  const total = (list) => list.reduce((sum, d) => sum + d.downloads, 0);
  const first = days.findIndex((d) => d.downloads > 0);
  return {
    weekly: total(days.slice(-7)),
    monthly: total(days.slice(-30)),
    yearly: total(days),
    end: parseDate(days.at(-1).day),
    firstDay: first > 0 ? parseDate(days[first].day) : null,
  };
}

// npm search's download figures are a cached snapshot, sometimes days old, and have no yearly
// figure, so the packages that could make the Top 50 or What's Hot get live ones (see
// SHORTLIST). `names` is in priority order.
// Names are already validated (parseName), so they need no encoding but the scope's "/".
async function liveDownloads(names) {
  const unscoped = names.filter((n) => !n.startsWith("@"));
  const requests = [];
  for (let i = 0; i < unscoped.length; i += BULK_MAX) {
    const batch = unscoped.slice(i, i + BULK_MAX);
    requests.push({ url: DOWNLOADS_URL + batch.join(","), read: (body) => (batch.length === 1 ? { [batch[0]]: body } : body) });
  }
  for (const name of names.filter((n) => n.startsWith("@")).slice(0, MAX_SCOPED)) {
    requests.push({ url: DOWNLOADS_URL + name.replaceAll("/", "%2F"), read: (body) => ({ [name]: body }) });
  }
  const live = new Map();
  for (const [i, { url, read }] of requests.entries()) {
    if (i) await sleep(PAUSE_MS);
    try {
      for (const [name, range] of Object.entries(read(await fetchJson(url, 3, { retryThrottled: false })))) {
        const sums = sumRange(range);
        if (sums && names.includes(name)) live.set(name, sums);
      }
    } catch (error) {
      console.warn(`build-signalk-plugins: no live downloads (${error.message})`);
      // Throttled: don't push it. Stop, and leave the rest on npm search's figures.
      if (error.status === 429) break;
    }
  }
  return live;
}

// The App Store packages the SignalK server installs along with itself: its dependencies and
// optional dependencies, and theirs in turn (KIP brings sk-ais-status-plugin, for one). Their
// downloads count server installs and updates, not App Store installs, so the leaderboard
// leaves them out. One request per package, to the registry (not the downloads API).
async function serverBundled(appStore) {
  const bundled = new Set();
  const queue = [SERVER_PACKAGE];
  while (queue.length) {
    const manifest = await fetchJson(`${PACKAGE_URL}${queue.shift().replaceAll("/", "%2F")}/latest`);
    for (const deps of [manifest?.dependencies, manifest?.optionalDependencies]) {
      for (const dep of Object.keys(deps && typeof deps === "object" ? deps : {})) {
        if (appStore.has(dep) && !bundled.has(dep)) {
          bundled.add(dep);
          queue.push(dep);
        }
      }
    }
  }
  return bundled;
}

// Same paging as the App Store's searchByKeyword: npm's `total` is an estimate, so stop on
// an empty page as well.
async function searchNpm(keyword) {
  const results = [];
  for (let page = 0; page < 20; page++) {
    const url = `https://registry.npmjs.org/-/v1/search?size=250&from=${results.length}&text=keywords:${keyword}`;
    const { objects, total } = await fetchJson(url);
    if (!Array.isArray(objects) || objects.length === 0) break;
    results.push(...objects);
    if (results.length >= total) break;
  }
  return results;
}

// App Store category names for a package, following getCategories() in signalk-server.
function categoryKeywords(pkg) {
  // Own-property checks: a keyword or package name like "constructor" mustn't match the
  // objects' inherited properties.
  const defaults = Object.hasOwn(DEFAULT_MODULE_CAT_KEYWORDS, pkg.name) ? DEFAULT_MODULE_CAT_KEYWORDS[pkg.name] : [];
  if (defaults.includes(DEPRECATED)) return null;
  const isCategory = (keyword) => typeof keyword === "string" && Object.hasOwn(CATEGORIES, keyword);
  const own = (Array.isArray(pkg.keywords) ? pkg.keywords : []).filter(isCategory);
  return [...new Set(own.length ? own : defaults.filter(isCategory))];
}

function writePage(path, title, description, body, extra = []) {
  const frontmatter = [
    "---",
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    ...extra,
    "---",
    "",
    "<!-- Generated by scripts/build-signalk-plugins.mjs from npm and the SignalK Plugin Registry — do not edit directly. -->",
    "",
  ].join("\n");
  writeFileSync(path, frontmatter + body.trim() + "\n");
}

const INDEX_TITLE = "SignalK Plugins";
const INDEX_DESCRIPTION = "SignalK server plugins and webapps from the App Store, by category.";

async function loadPlugins() {
  const [searches, registry] = await Promise.all([
    Promise.all(SEARCH_KEYWORDS.map(searchNpm)),
    fetchJson(REGISTRY_URL).catch((error) => {
      console.warn(`build-signalk-plugins: no registry scores (${error.message})`);
      return null;
    }),
  ]);

  const scores = new Map((registry?.plugins ?? []).map((entry) => [entry.name, entry]));
  const packages = new Map();
  for (const { package: pkg, downloads } of searches.flat()) {
    if (typeof pkg?.name === "string" && !packages.has(pkg.name)) packages.set(pkg.name, { pkg, downloads });
  }

  const plugins = [];
  for (const { pkg, downloads } of packages.values()) {
    // The feed is untrusted (see ../src/signalk-format.mjs): skip anything whose name or
    // version npm itself wouldn't accept, as the App Store does for versions.
    const parsed = parseName(pkg.name);
    if (!parsed || !isVersion(pkg.version)) {
      console.warn(`build-signalk-plugins: skipping invalid package ${JSON.stringify(pkg.name)}`);
      continue;
    }
    const categories = categoryKeywords(pkg);
    if (categories === null) continue; // deprecated
    const keywords = Array.isArray(pkg.keywords) ? pkg.keywords : [];
    const scored = scores.get(pkg.name);
    const weekly = parseCount(downloads?.weekly);
    plugins.push({
      name: pkg.name,
      ...parsed,
      description: typeof pkg.description === "string" ? pkg.description : "",
      keywords: cleanKeywords(pkg.keywords),
      version: pkg.version,
      date: parseDate(pkg.date),
      official: pkg.name.startsWith("@signalk/"),
      webapp:
        typeof scored?.webapp === "boolean"
          ? scored.webapp
          : keywords.some((k) => WEBAPP_KEYWORDS.has(k)) && !keywords.includes("signalk-node-server-plugin"),
      // Packages released by npm trusted publishing have "GitHub Actions" as their publisher,
      // which isn't a user (parseUser drops it): fall back to the first of their npm owners.
      publisher:
        parseUser(pkg.publisher?.username) ??
        (Array.isArray(pkg.maintainers) ? pkg.maintainers.map((m) => parseUser(m?.username)).find(Boolean) : null) ??
        null,
      score: parseScore(scored?.composite_stable),
      badges: Array.isArray(scored?.badges_stable) ? scored.badges_stable.filter((b) => typeof b === "string") : [],
      testStatus: typeof scored?.test_status === "string" ? scored.test_status : undefined,
      stars: parseCount(scored?.stars),
      downloads: weekly === undefined ? null : { weekly, monthly: parseCount(downloads?.monthly) },
      // The registry's own (weekly) figure, only to help pick the shortlist below.
      registryWeekly: parseCount(scored?.downloads_per_week) ?? 0,
      sourceUrl: sourceUrl(scored?.github_url ?? pkg.links?.repository),
      categories,
    });
  }

  const bundled = await serverBundled(new Set(plugins.map((p) => p.name))).catch((error) => {
    console.warn(`build-signalk-plugins: couldn't find the server's own packages (${error.message})`);
    return null;
  });
  for (const plugin of plugins) plugin.bundled = bundled?.has(plugin.name) ?? false;

  const candidates = plugins.filter((p) => !p.bundled);
  const byWeek = [...candidates].sort(
    (a, b) => Math.max(b.downloads?.weekly ?? 0, b.registryWeekly) - Math.max(a.downloads?.weekly ?? 0, a.registryWeekly),
  );
  const byMonth = [...candidates].sort((a, b) => (b.downloads?.monthly ?? 0) - (a.downloads?.monthly ?? 0));
  const recentSince = Date.now() - RECENT_DAYS * DAY_MS;
  const recent = byWeek.filter((p) => p.date && p.date.getTime() >= recentSince);
  // Interleaved, so the scoped cap (MAX_SCOPED) keeps the busiest of each list.
  const shortlist = [];
  for (let i = 0; i < Math.max(SHORTLIST, recent.length); i++) {
    for (const list of [byWeek.slice(0, SHORTLIST), byMonth.slice(0, SHORTLIST), recent]) {
      if (list[i] && !shortlist.includes(list[i])) shortlist.push(list[i]);
    }
  }
  const live = await liveDownloads(shortlist.map((p) => p.name));
  let downloadsEnd = null;
  for (const plugin of plugins) {
    const sums = live.get(plugin.name);
    if (!sums) continue;
    plugin.downloads = { weekly: sums.weekly, monthly: sums.monthly, yearly: sums.yearly };
    plugin.firstDay = sums.firstDay;
    if (sums.end && (!downloadsEnd || sums.end > downloadsEnd)) downloadsEnd = sums.end;
  }
  console.log(`build-signalk-plugins: live downloads for ${live.size} of ${shortlist.length} shortlisted packages`);

  // Sort by the name shown, without the npm scope, so "@signalk/charts-plugin" files under C.
  plugins.sort((a, b) => a.shortName.localeCompare(b.shortName, "en", { sensitivity: "base" }) || a.name.localeCompare(b.name));
  return { plugins, registry, downloadsEnd, bundledKnown: bundled !== null };
}

mkdirSync(pagesDir, { recursive: true });
rmSync(dataPath, { force: true });
rmSync(feedPath, { force: true });
rmSync(internalDataPath, { force: true });
mkdirSync(dirname(internalDataPath), { recursive: true });
const indexPath = resolve(docsDir, "signalk-plugins.md");

let data;
try {
  data = await loadPlugins();
} catch (error) {
  console.warn(`build-signalk-plugins: couldn't fetch plugin data, writing a placeholder (${error.message})`);
  writePage(
    indexPath,
    INDEX_TITLE,
    INDEX_DESCRIPTION,
    "The plugin list couldn't be fetched when this copy of the site was built. Browse the **Appstore** in your SignalK server's Admin UI instead.",
  );
  process.exit(0);
}

const { plugins, registry, downloadsEnd, bundledKnown } = data;
const generated = parseDate(registry?.generated) ?? new Date();
const asOf = formatDate(generated);
const activeSince = Date.now() - ACTIVE_DAYS * 24 * 3600 * 1000;

const groups = SIGNALK_GROUPS.map((group) => ({
  ...group,
  plugins: plugins.filter((p) =>
    group === OFFICIAL ? p.official : group === UNCATEGORIZED ? p.categories.length === 0 : p.categories.includes(group.keyword),
  ),
}));

// Category names per package, for the JSON. Official is a grouping here, not an App Store
// category, so it's a separate flag.
const categoryNames = (plugin) =>
  plugin.categories.length ? plugin.categories.map((keyword) => CATEGORIES[keyword][0]) : [UNCATEGORIZED.name];

const feedNote = `New packages are also in an [RSS feed](${SITE}/signalk-plugins-new.xml), across all categories.`;

// Links to every SignalK Plugins page but `current`, which is shown in bold.
const allCategories = (current) =>
  [SIGNALK_HOT, SIGNALK_NEW, SIGNALK_TOP, ...groups]
    .map((g) => (g === current ? `**${g.label ?? g.name}**` : `[${g.label ?? g.name}](../${g.slug}/)`))
    .join(" · ");

// Page title and meta description, phrased the way people search ("SignalK AIS plugins").
const pageTitle = signalkPageTitle;
const pageDescription = ({ name, description, plugins: members }) =>
  `${members.length} ${name === UNCATEGORIZED.name ? "uncategorized" : name} SignalK server plugins and webapps from the App Store. ${description}`;

const scoreNote = `Scores out of 100 come from the [SignalK Plugin Registry](${REGISTRY_PAGE}), which installs, loads and activates each plugin on a real server, and checks its tests and security audit.`;

for (const group of groups) {
  const { name, slug, description, plugins: members } = group;
  // Links to every other category, so each page is reachable from every other one.
  const otherCategories = allCategories(group);
  const body = [
    description,
    "",
    `${members.length} packages, as of ${asOf}. Install them from the **Appstore** in your SignalK server's Admin UI. ${scoreNote}`,
    "",
    `[All categories](../): ${otherCategories}`,
    "",
    members.map(formatEntry).join("\n"),
  ].join("\n");
  writePage(resolve(pagesDir, `${slug}.md`), pageTitle(name), pageDescription(group), body);
}

// The leaderboard: the top 50 by downloads over the last 12 months; ties go to the busier
// month, then the name. If too few live yearly figures came back (npm busy or down), it ranks
// by the month instead. Packages the server installs itself are left out (or, if they couldn't
// be found, kept).
const ranked = plugins.filter((p) => p.downloads && !p.bundled);
const byYear = ranked.filter((p) => p.downloads.yearly !== undefined).length >= SIGNALK_TOP.count;
const top = (byYear ? ranked.filter((p) => p.downloads.yearly !== undefined) : ranked)
  .sort(
    (a, b) =>
      (byYear ? b.downloads.yearly - a.downloads.yearly : 0) ||
      (b.downloads.monthly ?? 0) - (a.downloads.monthly ?? 0) ||
      b.downloads.weekly - a.downloads.weekly ||
      a.name.localeCompare(b.name),
  )
  .slice(0, SIGNALK_TOP.count);
// What's Hot: released in the last two weeks, ranked by downloads last week.
const hotSince = Date.now() - HOT_DAYS * DAY_MS;
const hot = ranked
  .filter((p) => p.date && p.date.getTime() >= hotSince)
  .sort((a, b) => b.downloads.weekly - a.downloads.weekly || a.name.localeCompare(b.name))
  .slice(0, SIGNALK_HOT.count);
const withCategoryLinks = (list) =>
  list.map((p) => ({
    ...p,
    categoryLinks: p.categories.length
      ? p.categories.map((keyword) => ({ name: CATEGORIES[keyword][0], slug: CATEGORIES[keyword][1] }))
      : [{ name: UNCATEGORIZED.name, slug: UNCATEGORIZED.slug }],
  }));
// Publishers by the leaderboard's own figure (downloads over the last 12 months, or 30 days if
// it fell back) across all their App Store packages, the server's own left out as on the
// leaderboard. A scope ("@signalk") is a publisher; so is the npm user who published an
// unscoped package (see publisherOf). `packages` counts them all, but only those with a live
// yearly figure (the busiest: see SHORTLIST) add to a yearly total.
const rankFigure = (p) => (byYear ? p.downloads.yearly : p.downloads.monthly) ?? 0;
const publishers = [
  ...plugins
    .filter((p) => p.downloads && !p.bundled && publisherOf(p))
    .reduce((totals, p) => {
      const name = publisherOf(p);
      const total = totals.get(name) ?? { name, url: publisherUrl(p), packages: 0, downloads: 0 };
      total.packages++;
      total.downloads += rankFigure(p);
      return totals.set(name, total);
    }, new Map())
    .values(),
].sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name));
const topWeek = downloadsEnd ? `the week to ${formatDate(downloadsEnd)}` : "the latest week npm reports";
const topPeriod = byYear
  ? downloadsEnd
    ? `the 12 months to ${formatDate(downloadsEnd)}`
    : "the last 12 months"
  : downloadsEnd
    ? `the 30 days to ${formatDate(downloadsEnd)}`
    : "the last 30 days";
const trendNote =
  "Downloads/week is <span class=\"trend-up\">green</span> when last week was busier than the weekly average over the last 30 days, and <span class=\"trend-down\">red</span> when it was quieter. Before comparing, the busier figure is rounded down and the quieter one up, in half-steps of the leading digit (500s in the thousands, 50s in the hundreds), so only clear changes are coloured.";
{
  const categories = allCategories(SIGNALK_TOP);
  const bundledList = plugins
    .filter((p) => p.bundled)
    .map((p) => `[${escapeMarkdown(p.name)}](https://www.npmjs.com/package/${p.name})`)
    .join(", ");
  const bundledNote = bundledKnown
    ? `The SignalK server installs some packages along with itself, so their downloads count every server install and update. They're left out, so the downloads here are, roughly, installs and updates from the **Appstore**. The packages left out are ${bundledList}.`
    : "This copy couldn't check which packages the SignalK server installs along with itself, so it may include some. Their downloads count every server install and update, not just installs from the **Appstore**.";
  // The notes on the figures go under the table, as a footnote (smaller: see
  // src/components/SortableTable.astro).
  const body = [
    `The ${top.length} most downloaded SignalK server plugins and webapps from the **Appstore**, ranked by their npm downloads in ${topPeriod}. For what's busy right now, see [What's Hot](../${SIGNALK_HOT.slug}/). Select a column heading to sort by it, and again to reverse the order.`,
    "",
    `[All categories](../): ${categories}`,
    "",
    formatLeaderboard(withCategoryLinks(top)),
    "",
    "---",
    "",
    bundledNote,
    "",
    "Downloads also count CI runs and mirrors, so read them as a guide to popularity rather than a count of boats. Downloads/year covers the last 365 days, and Downloads/month the last 30. Stars are the source repository's GitHub stars, as recorded by the SignalK Plugin Registry.",
    "",
    trendNote,
    "",
    scoreNote,
  ].join("\n");
  writePage(
    resolve(pagesDir, `${SIGNALK_TOP.slug}.md`),
    signalkPageTitle(SIGNALK_TOP.name),
    `The ${top.length} most downloaded SignalK server plugins and webapps from the App Store over the last 12 months, with yearly, weekly and monthly npm downloads, publisher, latest release, GitHub stars and SignalK Plugin Registry scores. Updated weekly.`,
    body,
    ["tableOfContents: false"],
  );
}
{
  const body = [
    `The SignalK server plugins and webapps from the **Appstore** released in the last ${HOT_DAYS} days, ranked by their npm downloads in ${topWeek}. A new release brings a burst of downloads as boats update, so this is where to see what's new and being picked up. For the long-term favourites, see the [${SIGNALK_TOP.name}](../${SIGNALK_TOP.slug}/).`,
    "",
    `[All categories](../): ${allCategories(SIGNALK_HOT)}`,
    "",
    hot.length ? formatLeaderboard(withCategoryLinks(hot)) : `Nothing was released in the last ${HOT_DAYS} days.`,
    "",
    feedNote,
    "",
    "---",
    "",
    "Packages the SignalK server installs along with itself are left out, as on the leaderboard. Downloads also count CI runs and mirrors, so read them as a guide to popularity rather than a count of boats.",
    "",
    trendNote,
    "",
    scoreNote,
  ].join("\n");
  writePage(
    resolve(pagesDir, `${SIGNALK_HOT.slug}.md`),
    signalkPageTitle(SIGNALK_HOT.name),
    `SignalK server plugins and webapps from the App Store released in the last ${HOT_DAYS} days, ranked by npm downloads last week. Updated weekly.`,
    body,
    ["tableOfContents: false"],
  );
}

// New Plugins: everything first published in the last SIGNALK_NEW.days, by month, then by App
// Store category (a package under its own first one, in the pages' order), newest first. What's
// New (scripts/build-whats-new.mjs) shows each month's busiest and links to the month here.
{
  const since = Date.now() - SIGNALK_NEW.days * DAY_MS;
  const fresh = plugins.filter((p) => p.firstDay && p.firstDay.getTime() >= since);
  const groupOrder = SIGNALK_GROUPS.slice(1).map((g) => g.name);
  const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const months = new Map();
  for (const p of fresh) {
    const key = p.firstDay.toISOString().slice(0, 7);
    if (!months.has(key)) months.set(key, { month: monthFormat.format(p.firstDay), groups: new Map() });
    const group = categoryNames(p)[0];
    const groups = months.get(key).groups;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(p);
  }
  const monthsMd = [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([, { month, groups }]) =>
      [
        `## ${month}`,
        ...[...groups]
          .sort(([a], [b]) => groupOrder.indexOf(a) - groupOrder.indexOf(b))
          .map(([group, members]) => {
            const lines = members
              .sort((a, b) => b.firstDay - a.firstDay || a.name.localeCompare(b.name))
              .map((p) =>
                formatNewPlugin(
                  { ...p, firstPublished: p.firstDay.toISOString().slice(0, 10), categoryLinks: withCategoryLinks([p])[0].categoryLinks },
                  "../",
                ),
              )
              .filter(Boolean);
            return `### ${group}\n\n${lines.join("\n")}`;
          }),
      ].join("\n\n"),
    )
    .join("\n\n");
  const body = [
    `The ${fresh.length} SignalK server plugins and webapps first published to the **Appstore** in the last ${SIGNALK_NEW.days} days, by month, then by category, newest first. A package with more than one category is listed under its first. ${feedNote}`,
    "",
    `[All categories](../): ${allCategories(SIGNALK_NEW)}`,
    "",
    monthsMd || `Nothing new in the last ${SIGNALK_NEW.days} days.`,
    "",
    "---",
    "",
    "npm only records a package's latest release, so \"first published\" is the first day it was downloaded, near enough the same. It's known for the packages released in the last 90 days, and for the busiest others; a few scoped packages (`@scope/name`) may be missing.",
  ].join("\n");
  writePage(
    resolve(pagesDir, `${SIGNALK_NEW.slug}.md`),
    signalkPageTitle(SIGNALK_NEW.name),
    `SignalK server plugins and webapps first published in the last ${SIGNALK_NEW.days} days, by month and App Store category. Updated weekly.`,
    body,
  );
}

// Don't recommend the SignalK plugin from inside it (`npm run build:signalk`).
const offlineNote = process.env.SIGNALK_PLUGIN_BUILD === "true" ? "" : ", including offline in the Boat Tech Directory's SignalK plugin";
const active = plugins.filter((p) => p.date && p.date.getTime() >= activeSince).length;
const categoryList = groups
  .map(({ name, slug, description, plugins: members }) => `- [${name}](./${slug}/) - ${description} (${members.length})`)
  .join("\n");

const indexBody = `The SignalK server's **Appstore** lists ${plugins.length} plugins and webapps, but only inside the Admin UI. These pages list the same packages, grouped by the Appstore's own categories, so you can browse them from anywhere${offlineNote}.

The list is rebuilt every week from npm and the [SignalK Plugin Registry](${REGISTRY_PAGE}). This copy is as of ${asOf}. ${active} packages were published in the last ${ACTIVE_DAYS} days.

A package can belong to more than one category, so it may appear on more than one page. Packages the SignalK server marks as deprecated are left out.

The same data is available as JSON at [signalk-plugins.json](../signalk-plugins.json). ${feedNote}

- [${SIGNALK_HOT.name}](./${SIGNALK_HOT.slug}/) - Released in the last ${HOT_DAYS} days, ranked by downloads in ${topWeek}.
- [${SIGNALK_NEW.label}](./${SIGNALK_NEW.slug}/) - First published in the last ${SIGNALK_NEW.days} days, by month and category.
- [${SIGNALK_TOP.name}](./${SIGNALK_TOP.slug}/) - The leaderboard: the ${top.length} most downloaded from the Appstore in ${topPeriod}, with downloads, stars and scores.
${categoryList}
`;
writePage(
  indexPath,
  INDEX_TITLE,
  `Browse ${plugins.length} SignalK server plugins and webapps from the SignalK App Store by category, with SignalK Plugin Registry scores. Updated weekly.`,
  indexBody,
);

const pluginJson = (p) => ({
  name: p.name,
  scope: p.scope,
  publisher: publisherOf(p),
  keywords: p.keywords,
  version: p.version,
  published: p.date?.toISOString() ?? null,
  // When downloads began, near enough first published; only known for packages newer than a
  // year that had live figures fetched (see sumRange).
  firstPublished: p.firstDay?.toISOString().slice(0, 10) ?? null,
  official: p.official,
  webapp: p.webapp,
  categories: categoryNames(p),
  score: p.score ?? null,
  badges: p.badges,
  downloads: p.downloads
    ? { weekly: p.downloads.weekly, monthly: p.downloads.monthly ?? null, yearly: p.downloads.yearly ?? null }
    : null,
  stars: p.stars ?? null,
  serverBundled: p.bundled,
  testStatus: p.testStatus ?? null,
  npmUrl: `https://www.npmjs.com/package/${p.name}`,
  sourceUrl: p.sourceUrl,
});
const json = {
  name: "SignalK Plugins",
  description:
    "SignalK server plugins and webapps from the SignalK App Store, with App Store categories, SignalK Plugin Registry scores, npm downloads (last 7, 30 and, for the busiest, 365 days) and GitHub stars. `top` lists the most downloaded over the last 12 months (or, if `topBy` is `monthly`, 30 days), in order, and `hot` those released in the last two weeks by downloads last week, both leaving out packages the SignalK server installs along with itself (`serverBundled`); `publishers` totals the downloads `top` ranks by (`topBy`) by npm scope, or by npm user for unscoped packages. Deprecated packages are left out. Package descriptions are left out; see each package's npm page.",
  homepage: `${SITE}/signalk-plugins/`,
  sources: ["https://registry.npmjs.org", "https://api.npmjs.org/downloads", REGISTRY_URL],
  generated: generated.toISOString(),
  downloadsTo: downloadsEnd?.toISOString().slice(0, 10) ?? null,
  count: plugins.length,
  top: top.map((p) => p.name),
  topBy: byYear ? "yearly" : "monthly",
  hot: hot.map((p) => p.name),
  publishers,
  categories: groups.map(({ name, slug, description, plugins: members }) => ({
    name,
    description,
    count: members.length,
    url: `${SITE}/signalk-plugins/${slug}/`,
  })),
  plugins: plugins.map(pluginJson),
};
writeFileSync(dataPath, JSON.stringify(json, null, 2) + "\n");
writeFileSync(
  internalDataPath,
  JSON.stringify({ ...json, plugins: plugins.map((p) => ({ ...pluginJson(p), description: p.description })) }) + "\n",
);

// The new plugins feed: packages whose downloads started in the last NEW_DAYS, newest first.
// Text from npm is untrusted: names are validated (parseName), and the description is
// flattened and XML-escaped, so a feed reader shows it as text, never markup.
{
  const xml = (text) => escapeHtml(text);
  const newSince = Date.now() - NEW_DAYS * DAY_MS;
  const fresh = plugins
    .filter((p) => p.firstDay && p.firstDay.getTime() >= newSince)
    .sort((a, b) => b.firstDay - a.firstDay || a.name.localeCompare(b.name));
  const items = fresh.map((p) => {
    const facts = [categoryNames(p).join(", "), `v${p.version}`, publisherOf(p) && `by ${publisherOf(p)}`].filter(Boolean).join(" · ");
    const html = `<p>${xml(plainText(p.description))}</p><p>${xml(facts)}</p>`;
    return [
      "    <item>",
      `      <title>${xml(p.name)}</title>`,
      `      <link>https://www.npmjs.com/package/${p.name}</link>`,
      `      <guid isPermaLink="false">signalk-plugin:${p.name}</guid>`,
      `      <pubDate>${p.firstDay.toUTCString()}</pubDate>`,
      ...categoryNames(p).map((c) => `      <category>${xml(c)}</category>`),
      `      <description>${xml(html)}</description>`,
      "    </item>",
    ].join("\n");
  });
  writeFileSync(
    feedPath,
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>New SignalK Plugins</title>
    <link>${SITE}/signalk-plugins/</link>
    <atom:link href="${SITE}/signalk-plugins-new.xml" rel="self" type="application/rss+xml"/>
    <description>SignalK server plugins and webapps first published to the App Store in the last ${NEW_DAYS} days, across all categories. Updated weekly.</description>
    <language>en-gb</language>
    <lastBuildDate>${generated.toUTCString()}</lastBuildDate>
${items.join("\n")}
  </channel>
</rss>
`,
  );
  console.log(`build-signalk-plugins: ${fresh.length} new packages in the feed`);
}

console.log(`Wrote signalk-plugins pages: ${plugins.length} packages in ${groups.length} categories.`);
