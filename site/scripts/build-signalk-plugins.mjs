#!/usr/bin/env node
// Generates the SignalK Plugins pages: an index page listing the categories, and a page per
// SignalK App Store category, built from the same live data the App Store itself uses:
//
//   - npm search, for the keywords the App Store searches (name, description, category
//     keywords, last published date)
//   - the SignalK Plugin Registry (https://signalk.org/signalk-plugin-registry/), for the
//     composite score, test results and GitHub stars
//   - npm's downloads API, for live weekly and monthly downloads (see liveDownloads)
//
// A "Top 50" page, the leaderboard, ranks the packages by their downloads last week, leaving
// out the ones the server installs along with itself (see serverBundled).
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
import { CATEGORIES, DEFAULT_MODULE_CAT_KEYWORDS, DEPRECATED, SIGNALK_GROUPS, SIGNALK_TOP, signalkPageTitle } from "../src/signalk-categories.mjs";
import {
  cleanKeywords,
  escapeMarkdown,
  formatDate,
  formatEntry,
  formatLeaderboard,
  isVersion,
  parseCount,
  parseDate,
  parseName,
  parseScore,
  parseUser,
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
const internalDataPath = resolve(siteDir, "generated/signalk-plugins.json");
const SITE = "https://boat-tech-directory.rhizomatics.org.uk";

const SEARCH_KEYWORDS = ["signalk-node-server-plugin", "signalk-embeddable-webapp", "signalk-webapp"];
const WEBAPP_KEYWORDS = new Set(["signalk-embeddable-webapp", "signalk-webapp"]);
const REGISTRY_URL = "https://signalk.org/signalk-plugin-registry/index.json";
const REGISTRY_PAGE = "https://signalk.org/signalk-plugin-registry/";
const DOWNLOADS_URL = "https://api.npmjs.org/downloads/range/last-month/";
const PACKAGE_URL = "https://registry.npmjs.org/";
const SERVER_PACKAGE = "signalk-server";
const TIMEOUT_MS = 60_000;
const ACTIVE_DAYS = 90;
// The downloads API takes up to 128 unscoped names per request; scoped ones one at a time.
const BULK_MAX = 128;
// Live figures are fetched for this many packages, the most downloaded by npm search's figures.
const SHORTLIST = 100;
const PAUSE_MS = 500;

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
async function fetchJson(url, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return res.json();
    if (attempt >= attempts || (res.status !== 429 && res.status < 500)) throw new HttpError(url, res.status);
    const retryAfter = Number(res.headers.get("retry-after"));
    await sleep((retryAfter > 0 ? Math.min(retryAfter, 60) : 5 * 2 ** (attempt - 1)) * 1000);
  }
}

// Weekly and monthly downloads from one /downloads/range/last-month response: the last 7
// and all 30 of its days, which match npm's own last-week and last-month figures.
function sumRange(range) {
  const days = Array.isArray(range?.downloads) ? [...range.downloads] : [];
  if (!days.length || !days.every((d) => parseCount(d?.downloads) !== undefined && typeof d.day === "string")) return null;
  days.sort((a, b) => a.day.localeCompare(b.day));
  const total = (list) => list.reduce((sum, d) => sum + d.downloads, 0);
  return { weekly: total(days.slice(-7)), monthly: total(days), end: parseDate(days.at(-1).day) };
}

// npm search's download figures are a cached snapshot, sometimes days old, so the packages
// that could make the Top 50 get live ones: about 20 requests a week, not one per package.
// Names are already validated (parseName), so they need no encoding but the scope's "/".
async function liveDownloads(names) {
  const unscoped = names.filter((n) => !n.startsWith("@"));
  const requests = [];
  for (let i = 0; i < unscoped.length; i += BULK_MAX) {
    const batch = unscoped.slice(i, i + BULK_MAX);
    requests.push({ url: DOWNLOADS_URL + batch.join(","), read: (body) => (batch.length === 1 ? { [batch[0]]: body } : body) });
  }
  for (const name of names.filter((n) => n.startsWith("@"))) {
    requests.push({ url: DOWNLOADS_URL + name.replaceAll("/", "%2F"), read: (body) => ({ [name]: body }) });
  }
  const live = new Map();
  for (const [i, { url, read }] of requests.entries()) {
    if (i) await sleep(PAUSE_MS);
    try {
      for (const [name, range] of Object.entries(read(await fetchJson(url)))) {
        const sums = sumRange(range);
        if (sums && names.includes(name)) live.set(name, sums);
      }
    } catch (error) {
      console.warn(`build-signalk-plugins: no live downloads (${error.message})`);
      // Still throttled after every retry: stop, and leave the rest on npm search's figures.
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

  const shortlist = plugins
    .filter((p) => !p.bundled)
    .sort((a, b) => Math.max(b.downloads?.weekly ?? 0, b.registryWeekly) - Math.max(a.downloads?.weekly ?? 0, a.registryWeekly))
    .slice(0, SHORTLIST);
  const live = await liveDownloads(shortlist.map((p) => p.name));
  let downloadsEnd = null;
  for (const plugin of plugins) {
    const sums = live.get(plugin.name);
    if (!sums) continue;
    plugin.downloads = { weekly: sums.weekly, monthly: sums.monthly };
    if (sums.end && (!downloadsEnd || sums.end > downloadsEnd)) downloadsEnd = sums.end;
  }
  console.log(`build-signalk-plugins: live downloads for ${live.size} of ${shortlist.length} shortlisted packages`);

  // Sort by the name shown, without the npm scope, so "@signalk/charts-plugin" files under C.
  plugins.sort((a, b) => a.shortName.localeCompare(b.shortName, "en", { sensitivity: "base" }) || a.name.localeCompare(b.name));
  return { plugins, registry, downloadsEnd, bundledKnown: bundled !== null };
}

mkdirSync(pagesDir, { recursive: true });
rmSync(dataPath, { force: true });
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

// Page title and meta description, phrased the way people search ("SignalK AIS plugins").
const pageTitle = signalkPageTitle;
const pageDescription = ({ name, description, plugins: members }) =>
  `${members.length} ${name === UNCATEGORIZED.name ? "uncategorized" : name} SignalK server plugins and webapps from the App Store. ${description}`;

const scoreNote = `Scores out of 100 come from the [SignalK Plugin Registry](${REGISTRY_PAGE}), which installs, loads and activates each plugin on a real server, and checks its tests and security audit.`;

for (const group of groups) {
  const { name, slug, description, plugins: members } = group;
  // Links to every other category, so each page is reachable from every other one.
  const otherCategories = [SIGNALK_TOP, ...groups]
    .map((g) => (g.slug === slug ? `**${g.name}**` : `[${g.name}](../${g.slug}/)`))
    .join(" · ");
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

// The leaderboard: the top 50 by downloads last week; ties go to the busier month, then the
// name. Packages the server installs itself are left out (or, if they couldn't be found, kept).
const top = plugins
  .filter((p) => p.downloads && !p.bundled)
  .sort(
    (a, b) =>
      b.downloads.weekly - a.downloads.weekly ||
      (b.downloads.monthly ?? 0) - (a.downloads.monthly ?? 0) ||
      a.name.localeCompare(b.name),
  )
  .slice(0, SIGNALK_TOP.count);
// Publishers by downloads last week across all their App Store packages, the server's own
// left out as on the leaderboard. A scope ("@signalk") is a publisher; so is the npm user who
// published an unscoped package (see publisherOf). Packages outside the leaderboard's shortlist
// count npm search's figure.
const publishers = [
  ...plugins
    .filter((p) => p.downloads && !p.bundled && publisherOf(p))
    .reduce((totals, p) => {
      const name = publisherOf(p);
      const total = totals.get(name) ?? { name, url: publisherUrl(p), packages: 0, weekly: 0 };
      total.packages++;
      total.weekly += p.downloads.weekly;
      return totals.set(name, total);
    }, new Map())
    .values(),
].sort((a, b) => b.weekly - a.weekly || a.name.localeCompare(b.name));
const topWeek = downloadsEnd ? `the week to ${formatDate(downloadsEnd)}` : "the latest week npm reports";
{
  const categories = [SIGNALK_TOP, ...groups]
    .map((g) => (g === SIGNALK_TOP ? `**${g.name}**` : `[${g.name}](../${g.slug}/)`))
    .join(" · ");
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
    `The ${top.length} most downloaded SignalK server plugins and webapps from the **Appstore**, ranked by their npm downloads in ${topWeek}. Select a column heading to sort by it, and again to reverse the order.`,
    "",
    `[All categories](../): ${categories}`,
    "",
    formatLeaderboard(
      top.map((p) => ({
        ...p,
        categoryLinks: p.categories.length
          ? p.categories.map((keyword) => ({ name: CATEGORIES[keyword][0], slug: CATEGORIES[keyword][1] }))
          : [{ name: UNCATEGORIZED.name, slug: UNCATEGORIZED.slug }],
      })),
    ),
    "",
    "---",
    "",
    bundledNote,
    "",
    "Downloads also count CI runs and mirrors, so read them as a guide to popularity rather than a count of boats. Downloads/month covers the last 30 days. Stars are the source repository's GitHub stars, as recorded by the SignalK Plugin Registry.",
    "",
    scoreNote,
  ].join("\n");
  writePage(
    resolve(pagesDir, `${SIGNALK_TOP.slug}.md`),
    signalkPageTitle(SIGNALK_TOP.name),
    `The ${top.length} most downloaded SignalK server plugins and webapps from the App Store last week, with weekly and monthly npm downloads, publisher, latest release, GitHub stars and SignalK Plugin Registry scores. Updated weekly.`,
    body,
    ["tableOfContents: false"],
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

The same data is available as JSON at [signalk-plugins.json](../signalk-plugins.json).

- [${SIGNALK_TOP.name}](./${SIGNALK_TOP.slug}/) - The leaderboard: the ${top.length} most downloaded from the Appstore in ${topWeek}, with downloads, stars and scores.
${categoryList}
`;
writePage(
  indexPath,
  INDEX_TITLE,
  `Browse ${plugins.length} SignalK server plugins and webapps from the SignalK App Store by category, with SignalK Plugin Registry scores. Updated weekly.`,
  indexBody,
);

// Category names per package, for the JSON. Official is a grouping here, not an App Store
// category, so it's a separate flag.
const categoryNames = (plugin) =>
  plugin.categories.length ? plugin.categories.map((keyword) => CATEGORIES[keyword][0]) : [UNCATEGORIZED.name];

const pluginJson = (p) => ({
  name: p.name,
  scope: p.scope,
  publisher: publisherOf(p),
  keywords: p.keywords,
  version: p.version,
  published: p.date?.toISOString() ?? null,
  official: p.official,
  webapp: p.webapp,
  categories: categoryNames(p),
  score: p.score ?? null,
  badges: p.badges,
  downloads: p.downloads ? { weekly: p.downloads.weekly, monthly: p.downloads.monthly ?? null } : null,
  stars: p.stars ?? null,
  serverBundled: p.bundled,
  testStatus: p.testStatus ?? null,
  npmUrl: `https://www.npmjs.com/package/${p.name}`,
  sourceUrl: p.sourceUrl,
});
const json = {
  name: "SignalK Plugins",
  description:
    "SignalK server plugins and webapps from the SignalK App Store, with App Store categories, SignalK Plugin Registry scores, npm downloads (last 7 and 30 days) and GitHub stars. `top` lists the most downloaded last week, in order, leaving out packages the SignalK server installs along with itself (`serverBundled`); `publishers` totals the same downloads by npm scope, or by npm user for unscoped packages. Deprecated packages are left out. Package descriptions are left out; see each package's npm page.",
  homepage: `${SITE}/signalk-plugins/`,
  sources: ["https://registry.npmjs.org", "https://api.npmjs.org/downloads", REGISTRY_URL],
  generated: generated.toISOString(),
  downloadsTo: downloadsEnd?.toISOString().slice(0, 10) ?? null,
  count: plugins.length,
  top: top.map((p) => p.name),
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

console.log(`Wrote signalk-plugins pages: ${plugins.length} packages in ${groups.length} categories.`);
