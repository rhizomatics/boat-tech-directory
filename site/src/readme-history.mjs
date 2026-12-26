// What was added to the directory and the site, and when, from git history: for the What's New
// page and feed (scripts/build-whats-new.mjs) and the newsletter (scripts/build-newsletter.mjs).
// How an entry's date and the site news are worked out is described in build-whats-new.mjs.
//
// It also finds the editor's picks: entries marked in README.md with a comment at the end of
// their line, which GitHub doesn't show and scripts/sync-readme.mjs takes off the site:
//
//   - [Name](https://example.org) - Description. <!-- editors-pick -->
//   - [Name](https://example.org) - Description. <!-- editors-pick: Why I like it. -->
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractEntries, isDirectoryPage } from "./directory-entries.mjs";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(siteDir, "..");
const docsDir = resolve(siteDir, "src/content/docs");
const REPO = "https://github.com/rhizomatics/boat-tech-directory";
export const ADVISORY = /\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\b/gi;

// Link URLs compare without scheme, "www.", case or a trailing slash; names without case.
export const urlKey = (url) =>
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
export function firstSeen() {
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

export function siteNews() {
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

// Every directory entry on the generated pages, newest first, with the date it was first added.
// Entries there from the start have none, and come last, only if `undated` asks for them.
export function datedEntries(seen, { undated = false } = {}) {
  const entries = [];
  for (const file of readdirSync(docsDir).sort()) {
    const slug = file.replace(/\.md$/, "");
    if (!file.endsWith(".md") || !isDirectoryPage(slug)) continue;
    const { title, body } = parseFrontmatter(readFileSync(resolve(docsDir, file), "utf8"));
    for (const entry of extractEntries(body)) {
      if (!entry.href || entry.href.startsWith("#")) continue;
      const dates = [seen.get(nameKey(entry.name)), seen.get(urlKey(entry.href))];
      // Known under either key with no date means it was there from the start.
      const known = dates.includes(null) ? [] : dates.filter(Boolean);
      if (!known.length && !undated) continue;
      const added = known.length ? new Date(Math.min(...known.map((d) => d.getTime()))) : null;
      const where = [title, ...entry.category.filter((h) => h && h !== title)].join(" › ");
      entries.push({ ...entry, slug, where, added });
    }
  }
  return entries.sort((a, b) => (b.added ?? 0) - (a.added ?? 0) || a.name.localeCompare(b.name));
}

const PICK = /<!--\s*editors?-pick\b\s*:?\s*([\s\S]*?)\s*-->/i;

// The picks marked in some README text: urlKey -> the editor's note, or "".
export function picksIn(markdown) {
  const picks = new Map();
  for (const line of markdown.split("\n")) {
    const pick = line.match(PICK);
    const link = pick && line.match(LIST_LINK);
    if (link) picks.set(urlKey(link[2]), pick[1]);
  }
  return picks;
}

// The month (YYYY-MM) a pick belongs to: the one its entry was added in, if it was marked by
// the end of the next month's first week, while that month's newsletter is being written;
// otherwise the month it was marked in.
const PICK_GRACE_DAYS = 7;
export function pickMonth(added, marked) {
  if (added) {
    const deadline = Date.UTC(added.getUTCFullYear(), added.getUTCMonth() + 1, 1 + PICK_GRACE_DAYS);
    if (marked.getTime() < deadline) return added.toISOString().slice(0, 7);
  }
  return marked.toISOString().slice(0, 7);
}

// The entries marked as picks in README.md now, each with its `note` and `month`. A mark's date
// is the first commit that has it on the entry's line; one not committed yet counts as today.
export function editorsPicks(entries) {
  const marked = new Map();
  const log = git("log", "--reverse", "--no-renames", "--format=%x00%cI", "-p", "--unified=0", "--", "README.md");
  for (const commit of log.split("\0").slice(1)) {
    const newline = commit.indexOf("\n");
    const date = new Date(commit.slice(0, newline).trim());
    const added = commit.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    for (const key of picksIn(added.map((line) => line.slice(1)).join("\n")).keys()) if (!marked.has(key)) marked.set(key, date);
  }
  const picks = picksIn(readFileSync(resolve(repoDir, "README.md"), "utf8"));
  const seen = new Set();
  return entries.flatMap((entry) => {
    const key = urlKey(entry.href);
    // An entry can be listed in more than one section.
    if (!picks.has(key) || seen.has(key)) return [];
    seen.add(key);
    return [{ ...entry, note: picks.get(key), month: pickMonth(entry.added, marked.get(key) ?? new Date()) }];
  });
}
