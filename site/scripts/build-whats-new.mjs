#!/usr/bin/env node
// Generates the What's New page and its RSS feed (public/rss.xml) from git history, so there's
// nothing to date or log by hand. The page groups each month's news under the site's own
// sections, then new SignalK plugins, then news about the site itself:
//
// - New directory entries: adding one to README.md is all it takes.
// - News about the site itself, from commit message trailers (git interpret-trailers):
//     Site-News: <one line>   a new feature or enhancement
//     Security: <one line>    a serious security fix
//   A trailer may start with a date (YYYY-MM-DD) to override the commit's, to backfill news.
//   A commit that names a CVE or GHSA advisory id anywhere in its message counts as a security
//   fix even without a trailer, with its subject as the text.
//   Commits that change nothing but the SignalK webapp plugin (signalk-webapp/), such as the
//   monthly release's version bump (.github/workflows/release-monthly.yml), aren't site news,
//   whatever their message says. News about the plugin goes on a commit that changes the site too.
// - New SignalK plugins: each month's PLUGINS_PER_MONTH busiest of those first published that
//   month, from generated/signalk-plugins.json (see build-signalk-plugins.mjs), and a link to
//   that month on the New Plugins page, which lists them all. Only on the page: they have a feed
//   of their own.
//
// It also writes generated/whats-new.json, the last 30 days' counts, for the home page hero
// (src/components/WhatsNewHero.astro).
//
// An entry's date is the first commit that added a list item with its link URL or its name,
// whichever came first. Editing an entry's description, moving it, renaming it, or fixing its
// link doesn't make it new again. Entries added on the README's first day of history (the
// original import) aren't counted as new.
//
// Needs the full history: the publish workflow checks out with fetch-depth 0. In a shallow
// clone, or without git, it writes a placeholder page and no feed, and the build carries on.
//
// Must run *after* sync-readme.mjs, which wipes src/content/docs/ and writes the pages whose
// entries this reads, and after build-signalk-plugins.mjs, for the new plugins.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractEntries, isDirectoryPage } from "../src/directory-entries.mjs";
import { sections } from "../sections.mjs";
import { CATEGORIES, SIGNALK_GROUPS, SIGNALK_NEW } from "../src/signalk-categories.mjs";
import { formatNewPlugin, parseCount } from "../src/signalk-format.mjs";
import { SIGNALK_HEADING } from "../src/agent-safe.mjs";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(siteDir, "..");
const docsDir = resolve(siteDir, "src/content/docs");
const pagePath = resolve(docsDir, "whats-new.md");
const pluginsPath = resolve(siteDir, "generated/signalk-plugins.json");
const countsPath = resolve(siteDir, "generated/whats-new.json");
const PLUGINS_PER_MONTH = 5;
const HERO_DAYS = 30;
const feedPath = resolve(siteDir, "public/rss.xml");
const SITE = "https://boat-tech-directory.rhizomatics.org.uk";
const TITLE = "What's New";
const DESCRIPTION = "New entries in the Boat Tech Directory, and new features and security fixes on the site, newest first.";
// The page shows this many days of additions; the feed the latest FEED_ITEMS of them.
const PAGE_DAYS = 90;
const FEED_ITEMS = 50;
const REPO = "https://github.com/rhizomatics/boat-tech-directory";
const ADVISORY = /\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\b/gi;

// Link URLs compare without scheme, "www.", case or a trailing slash; names without case.
const urlKey = (url) =>
  "u:" +
  url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");
const nameKey = (name) => "n:" + name.trim().toLowerCase().replace(/\s+/g, " ");

// A list item's first Markdown link: [text](url).
const LIST_LINK = /^\s*[-*+]\s+.*?\[([^\]]+)\]\(([^)\s]+)/;

const git = (...args) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

// key -> Date first added, from every commit that touched README.md, oldest first.
function firstSeen() {
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") throw new Error("shallow clone");
  const log = git("log", "--reverse", "--no-renames", "--format=%x00%cI", "-p", "--unified=0", "--", "README.md");
  const seen = new Map();
  let firstDay = null;
  for (const commit of log.split("\0").slice(1)) {
    const newline = commit.indexOf("\n");
    const date = new Date(commit.slice(0, newline).trim());
    if (!Number.isFinite(date.getTime())) continue;
    const day = date.toISOString().slice(0, 10);
    firstDay ??= day;
    for (const line of commit.slice(newline + 1).split("\n")) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      const match = line.slice(1).match(LIST_LINK);
      if (!match) continue;
      // The import day counts as "always there", not new.
      const when = day === firstDay ? null : date;
      for (const key of [urlKey(match[2]), nameKey(match[1])]) if (!seen.has(key)) seen.set(key, when);
    }
  }
  return seen;
}

// Site news from commit trailers, and security fixes from advisory ids: [{ kind, text, added, link }].
const FIELD = "\x1f";
const LIST = "\x1e";
// Commits whose every change is under signalk-webapp/.
function pluginOnlyCommits() {
  const hashes = (...pathspec) => git("log", "--no-merges", "--format=%H", "--", ...pathspec).split("\n").filter(Boolean);
  const elsewhere = new Set(hashes(".", ":(exclude)signalk-webapp"));
  return new Set(hashes("signalk-webapp").filter((hash) => !elsewhere.has(hash)));
}

function siteNews() {
  const pluginOnly = pluginOnlyCommits();
  const format = ["%H", "%cI", "%s", `%(trailers:key=Site-News,valueonly,separator=%x1e)`, `%(trailers:key=Security,valueonly,separator=%x1e)`, "%B"].join("%x1f");
  const news = [];
  for (const record of git("log", "-z", `--format=${format}`).split("\0")) {
    const [hash, date, subject, features, fixes, message] = record.replace(/^\n/, "").split(FIELD);
    const committed = new Date(date);
    if (!/^[0-9a-f]{40}$/.test(hash ?? "") || !Number.isFinite(committed.getTime())) continue;
    if (pluginOnly.has(hash)) continue;
    const link = `${REPO}/commit/${hash}`;
    const add = (kind, value) => {
      const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})\s+(.+)$/s);
      const text = (match ? match[2] : value).replace(/\s+/g, " ").trim();
      const dated = match ? new Date(`${match[1]}T12:00:00Z`) : committed;
      if (text) news.push({ kind, text, added: Number.isFinite(dated.getTime()) ? dated : committed, link, hash });
    };
    for (const value of features ? features.split(LIST) : []) add("feature", value);
    const securityTrailers = fixes ? fixes.split(LIST) : [];
    for (const value of securityTrailers) add("security", value);
    // Merge commits repeat their branch's messages ("Merge pull request ... CVE-..."): skip them.
    if (!securityTrailers.length && !/^Merge /.test(subject) && (message ?? "").match(ADVISORY)) add("security", subject);
  }
  return news;
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return { title: "", body: raw };
  const title = match[1].match(/title:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "";
  return { title, body: raw.slice(match[0].length) };
}

// Every directory entry on the generated pages, with the date it was first added (or null).
function datedEntries(seen) {
  const entries = [];
  for (const file of readdirSync(docsDir).sort()) {
    const slug = file.replace(/\.md$/, "");
    if (!file.endsWith(".md") || !isDirectoryPage(slug)) continue;
    const { title, body } = parseFrontmatter(readFileSync(resolve(docsDir, file), "utf8"));
    for (const entry of extractEntries(body)) {
      if (!entry.href || entry.href.startsWith("#")) continue;
      const dates = [seen.get(nameKey(entry.name)), seen.get(urlKey(entry.href))];
      // Known under either key with no date means it was there from the start.
      if (dates.includes(null)) continue;
      const known = dates.filter(Boolean);
      if (!known.length) continue;
      const added = new Date(Math.min(...known.map((d) => d.getTime())));
      const where = [title, ...entry.category.filter((h) => h && h !== title)].join(" › ");
      entries.push({ ...entry, slug, where, added });
    }
  }
  return entries.sort((a, b) => b.added - a.added || a.name.localeCompare(b.name));
}

const escapeXml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
// Link text and descriptions are the README's own, flattened to plain text by extractEntries;
// escape what would read as Markdown link or emphasis syntax again.
const mdText = (text) => text.replace(/[\\`*_[\]<>|]/g, "\\$&");

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function writePage(body) {
  const frontmatter = [
    "---",
    `title: ${JSON.stringify(TITLE)}`,
    `description: ${JSON.stringify(DESCRIPTION)}`,
    "---",
    "",
    "<!-- Generated by scripts/build-whats-new.mjs from README.md's git history — do not edit directly. -->",
    "",
  ].join("\n");
  writeFileSync(pagePath, frontmatter + body.trim() + "\n");
}

rmSync(feedPath, { force: true });

let entries;
let news;
try {
  entries = datedEntries(firstSeen());
  news = siteNews();
} catch (error) {
  console.warn(`build-whats-new: no README history, writing a placeholder (${error.message})`);
  writePage("The list of recent additions couldn't be worked out when this copy of the site was built.");
  rmSync(countsPath, { force: true });
  process.exit(0);
}

const since = Date.now() - PAGE_DAYS * 24 * 3600 * 1000;
// Advisory ids link to their records; everything else is the commit author's own text.
const linkAdvisories = (text) =>
  mdText(text).replace(ADVISORY, (id) =>
    /^cve/i.test(id) ? `[${id}](https://www.cve.org/CVERecord?id=${id.toUpperCase()})` : `[${id}](https://github.com/advisories/${id})`,
  );
// Features need no label under the Boat Tech Directory heading; security fixes are flagged.
const formatNews = (n) =>
  `- ${n.kind === "security" ? "**Security fix:** " : ""}${linkAdvisories(n.text)} *(${dayFormat.format(n.added)}, [details](${n.link}))*`;
// The section is the heading above, so the entry only names its category within it, if any.
const formatEntry = (e) => {
  const within = e.where.split(" › ").slice(1).join(" › ");
  return `- [${mdText(e.name)}](${e.href})${e.description ? ` - ${mdText(e.description)}` : ""} *(added ${dayFormat.format(e.added)}, [${within ? mdText(within) : "see entry"}](../${e.slug}/#${e.anchorId}))*`;
};

// New SignalK plugins, from the plugin build's data: [{ added, line }]. Category names map back
// to the site's own page slugs; formatNewPlugin re-checks everything read from the file.
function newPlugins() {
  if (!existsSync(pluginsPath)) return [];
  const data = JSON.parse(readFileSync(pluginsPath, "utf8"));
  const slugs = new Map([...Object.values(CATEGORIES).map(([name, slug]) => [name, slug]), [SIGNALK_GROUPS.at(-1).name, SIGNALK_GROUPS.at(-1).slug]]);
  return (Array.isArray(data.plugins) ? data.plugins : []).flatMap((p) => {
    const categoryLinks = (Array.isArray(p?.categories) ? p.categories : []).filter((c) => slugs.has(c)).map((name) => ({ name, slug: slugs.get(name) }));
    const line = formatNewPlugin({ ...p, categoryLinks });
    // Ranked by downloads since release: for a package under a year old, its yearly figure.
    const downloads = parseCount(p.downloads?.yearly) ?? parseCount(p.downloads?.monthly) ?? 0;
    return line ? [{ added: new Date(`${p.firstPublished}T12:00:00Z`), name: p.name, line, downloads }] : [];
  });
}

// Each month: the directory's sections in site order, then new SignalK plugins, then the site's
// own news. Newest first within each.
const SITE_HEADING = "Boat Tech Directory";
const sectionOrder = sections.map((section) => section.slug);
const sectionLabel = new Map(sections.map((section) => [section.slug, section.label]));
const recentNews = news.filter((n) => n.added.getTime() >= since).sort((a, b) => b.added - a.added);
const recent = entries.filter((e) => e.added.getTime() >= since);
const plugins = newPlugins()
  .filter((p) => p.added.getTime() >= since)
  .sort((a, b) => b.added - a.added || a.name.localeCompare(b.name));

const months = new Map();
const add = (date, group, order, line) => {
  const key = date.toISOString().slice(0, 7);
  if (!months.has(key)) months.set(key, { month: monthFormat.format(date), groups: new Map() });
  const groups = months.get(key).groups;
  if (!groups.has(group)) groups.set(group, { order, lines: [] });
  groups.get(group).lines.push(line);
};
for (const e of recent) {
  const index = sectionOrder.indexOf(e.slug);
  add(e.added, sectionLabel.get(e.slug) ?? e.where.split(" › ")[0], index < 0 ? sectionOrder.length : index, formatEntry(e));
}
// Each month's busiest new plugins, then a link to the month's full list.
const pluginMonths = new Map();
for (const p of plugins) {
  const key = p.added.toISOString().slice(0, 7);
  if (!pluginMonths.has(key)) pluginMonths.set(key, []);
  pluginMonths.get(key).push(p);
}
for (const list of pluginMonths.values()) {
  const busiest = [...list].sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name)).slice(0, PLUGINS_PER_MONTH);
  for (const p of busiest) add(p.added, SIGNALK_HEADING, sectionOrder.length + 1, p.line);
  const month = monthFormat.format(list[0].added);
  // The month's heading on the New Plugins page: Starlight slugs "December 2026" as december-2026.
  const anchor = month.toLowerCase().replace(/\s+/g, "-");
  const what = list.length > busiest.length ? `The ${busiest.length} most downloaded of ${list.length} new plugins.` : "";
  add(list[0].added, SIGNALK_HEADING, sectionOrder.length + 1, `\n${what} [All new SignalK plugins in ${month}](../signalk-plugins/${SIGNALK_NEW.slug}/#${anchor}), by category.`.replace("\n ", "\n"));
}
for (const n of recentNews) add(n.added, SITE_HEADING, sectionOrder.length + 2, formatNews(n));

const sectionsMd = [...months]
  .sort(([a], [b]) => b.localeCompare(a))
  .map(([, { month, groups }]) =>
    [
      `## ${month}`,
      ...[...groups]
        .sort(([, a], [, b]) => a.order - b.order)
        .map(([heading, { lines }]) => `### ${heading}\n\n${lines.join("\n")}`),
    ].join("\n\n"),
  )
  .join("\n\n");

writePage(
  [
    `New entries in the directory, new SignalK plugins, and new features and security fixes on this site, over the last ${PAGE_DAYS} days, by month.${recent.length || recentNews.length || plugins.length ? "" : " Nothing new in that time."}`,
    "",
    // Absolute: the feed is only published on the public site, not the SignalK plugin.
    `Follow new entries and site news with the [RSS feed](${SITE}/rss.xml), and new SignalK plugins with [their own feed](${SITE}/signalk-plugins-new.xml), in any feed reader.`,
    "",
    sectionsMd,
  ].join("\n"),
);

// For the home page hero: what's new in the last HERO_DAYS.
{
  const heroSince = Date.now() - HERO_DAYS * 24 * 3600 * 1000;
  const within = (list) => list.filter((item) => item.added.getTime() >= heroSince).length;
  writeFileSync(
    countsPath,
    JSON.stringify({ days: HERO_DAYS, entries: within(entries), plugins: within(newPlugins()), news: within(news) }) + "\n",
  );
}

const feedItems = [
  ...entries.map((e) => ({
    title: e.name,
    link: `${SITE}/${e.slug}/#${e.anchorId}`,
    // Stable across anchor renames: the entry's own link, not the page it's on.
    guid: urlKey(e.href).slice(2),
    added: e.added,
    category: e.where,
    html: `${e.description ? `<p>${escapeXml(e.description)}</p>` : ""}<p><a href="${escapeXml(e.href)}">${escapeXml(e.href)}</a></p>`,
  })),
  ...news.map((n) => ({
    title: `${n.kind === "security" ? "Security fix" : "Site"}: ${n.text}`,
    link: n.link,
    guid: `${n.kind}:${n.hash}:${n.text}`,
    added: n.added,
    category: SITE_HEADING,
    html: `<p>${escapeXml(n.text)}</p>`,
  })),
]
  .sort((a, b) => b.added - a.added)
  .slice(0, FEED_ITEMS);
const items = feedItems.map((item) =>
  [
    "    <item>",
    `      <title>${escapeXml(item.title)}</title>`,
    `      <link>${escapeXml(item.link)}</link>`,
    `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
    `      <pubDate>${item.added.toUTCString()}</pubDate>`,
    `      <category>${escapeXml(item.category)}</category>`,
    `      <description>${escapeXml(item.html)}</description>`,
    "    </item>",
  ].join("\n"),
);
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Boat Tech Directory: What's New</title>
    <link>${SITE}/whats-new/</link>
    <atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>
    <description>${escapeXml(DESCRIPTION)}</description>
    <language>en-gb</language>
${feedItems[0] ? `    <lastBuildDate>${feedItems[0].added.toUTCString()}</lastBuildDate>\n` : ""}${items.join("\n")}
  </channel>
</rss>
`;
writeFileSync(feedPath, feed);
console.log(`Wrote whats-new.md (${recent.length} entries, ${plugins.length} plugins, ${recentNews.length} site news in ${PAGE_DAYS} days) and rss.xml (${items.length} items).`);
