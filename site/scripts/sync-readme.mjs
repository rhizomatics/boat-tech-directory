#!/usr/bin/env node
// Regenerates the docs content pages from the repo README.md so the two never drift.
// Re-run automatically before `dev`/`build` (see package.json pre* scripts).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sections as siteSections } from "../sections.mjs";
import { faviconFor } from "../src/favicons.mjs";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = resolve(siteDir, "..");

// Editor's picks are marked with a comment (src/readme-history.mjs), only for the newsletter: off
// the site altogether, its page source and agent copies included.
const readme = readFileSync(resolve(rootDir, "README.md"), "utf8").replace(/[ \t]*<!--\s*editors?-pick\b[\s\S]*?-->/gi, "");

// Extract each `<!-- --8<-- [start:X] --> ... <!-- --8<-- [end:X] -->` marked section.
const sections = new Map();
for (const match of readme.matchAll(
  /<!-- --8<-- \[start:([\w-]+)\] -->\n([\s\S]*?)<!-- --8<-- \[end:\1\] -->/g,
)) {
  sections.set(match[1], match[2].trim());
}

// GitHub alerts (`> [!NOTE]`, `> [!TIP]`, ...), which GitHub renders on the README itself,
// -> Starlight asides (`:::note[title] ... :::`). A bold first line becomes the aside's title,
// as GitHub shows it as one:
//
//   > [!NOTE]
//   > **Not all NMEA is what it seems**
//   > A tiny subset of NMEA 0183 ...
const ASIDE_TYPES = { note: "note", tip: "tip", important: "note", warning: "caution", caution: "danger" };
function convertAlerts(markdown) {
  return markdown.replace(
    /^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n((?:>.*(?:\n|$))*)/gim,
    (_match, type, quoted) => {
      let body = quoted.replace(/^> ?/gm, "").trim();
      const title = body.match(/^\*\*(.+?)\*\*[ \t]*(?:\n|$)/);
      if (title) body = body.slice(title[0].length).trim();
      const asideType = ASIDE_TYPES[type.toLowerCase()];
      return `${title ? `:::${asideType}[${title[1]}]` : `:::${asideType}`}\n${body}\n:::\n`;
    },
  );
}

// The README links to the public site by absolute URL, which is what works on GitHub. On the
// site, make those links relative so they also work in the SignalK plugin build, which is
// served from the boat's own server under a different base path. Plain links only, not
// images; making_changes.md is left alone, as its badge snippet is for other sites to copy.
const SITE_LINK = /(^|[^!])\[([^\]]*)\]\(https:\/\/boat-tech-directory\.rhizomatics\.org\.uk(?:\/([^)\s]*))?\)/g;
function rewriteSiteLinks(markdown, depth) {
  const prefix = depth === 0 ? "./" : "../".repeat(depth);
  return markdown.replace(SITE_LINK, (_match, before, text, path = "") => `${before}[${text}](${prefix}${path})`);
}

// Prefix each markdown link `[text](https://...)` to a known host with its favicon, as raw
// HTML using the same `docs/images/` path convention as the README so `rewriteImagePaths`
// resolves it. Image links (`![...]`) are left alone.
function addFavicons(markdown) {
  return markdown.replace(
    /(^|[^!\]])\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g,
    (match, before, text, url) => {
      const icon = faviconFor(url)?.icon;
      if (!icon) return match;
      return `${before}<img src="docs/images/icons/${icon}" alt="" width="16" height="16"> [${text}](${url})`;
    },
  );
}

// Favicons are injected as raw HTML `<img src="docs/images/...">` (see addFavicons). Astro's asset pipeline only optimizes/rewrites
// markdown-syntax `![]()` images, not raw HTML, so these need a literal path that resolves
// from wherever the generated page actually lives — `public/images/...` (raw, unhashed,
// works the same under either `base`) reached via a plain relative `../` climb, not the
// `src/assets` import path used for the markdown-syntax logo below.
function rewriteImagePaths(markdown, depth) {
  return markdown.replaceAll("docs/images/", "../".repeat(depth) + "images/");
}

const outDir = resolve(siteDir, "src/content/docs");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// Starlight already renders the frontmatter `title` as the page's h1, so a leading
// `#`/`##` heading carried over from the README/contributing source would duplicate it.
function stripLeadingHeading(markdown) {
  return markdown.replace(/^#{1,2}\s+.*\n+/, "");
}

function writePage(slug, title, description, body, { depth = 1, extra = {}, siteLinks = true } = {}) {
  const frontmatter = [
    "---",
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    ...Object.entries(extra).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "---",
    "",
    `<!-- Generated from ../../../../README.md by scripts/sync-readme.mjs — do not edit directly. -->`,
    "",
  ].join("\n");
  let processed = stripLeadingHeading(rewriteImagePaths(convertAlerts(body), depth));
  if (siteLinks) processed = rewriteSiteLinks(processed, depth);
  writeFileSync(resolve(outDir, `${slug}.md`), frontmatter + processed + "\n");
}

const pages = [
  {
    marker: "social",
    slug: "social",
    title: "Social",
    description: "Blogs, vlogs, video channels and forums.",
  },
  {
    marker: "charts",
    slug: "charts",
    title: "Charts and Data",
    description: "Open and volunteer charting projects.",
  },
  {
    marker: "open-source-projects",
    slug: "open-source-projects",
    title: "Open Source Projects",
    description: "Software and firmware, including NMEA libraries.",
  },
  {
    marker: "protocols",
    slug: "protocols",
    title: "Standards and Protocols",
    description: "NMEA, Seatalk, SAE and other marine networking standards.",
  },
  {
    marker: "vendors",
    slug: "vendors",
    title: "Vendors",
    description: "Hardware and software vendors, and specialist consultants.",
  },
    {
    marker: "news",
    slug: "news",
    title: "News",
    description: "News",
  },
  {
    marker: "education",
    slug: "education",
    title: "Education",
    description: "Education sites and vendors.",
  },
    {
    marker: "shows",
    slug: "shows",
    title: "Shows and Exhibitions",
    description: "Marine tech shows, conferences, exhibitions and events.",
  },
    {
    marker: "checklists",
    slug: "checklists",
    title: "Checklists and Templates",
    description: "Reusable and example checklists and passage planning templates.",
  },
    {
    marker: "servicing",
    slug: "servicing",
    title: "Servicing and Spares",
    description: "Servicing and Spares.",
  },
    {
    marker: "reference",
    slug: "reference",
    title: "Reference",
    description: "Reference material, including checklists.",
  },
];

for (const { marker, slug, title, description } of pages) {
  const body = sections.get(marker);
  if (!body) {
    throw new Error(`README.md is missing the "${marker}" --8<-- marker`);
  }
  writePage(slug, title, description, addFavicons(body));
}

// making_changes.md is a standalone root file (not a README marker).
const makingChanges = readFileSync(resolve(rootDir, "contributing.md"), "utf8").trim();
writePage(
  "making_changes",
  "Making Changes",
  "How to suggest links or corrections to the Boat Tech Directory.",
  makingChanges,
  { depth: 1, siteLinks: false },
);

// Home page: README's intro-text section plus the same short "Making Changes" blurb and
// "Sections" link list that the old docs/index.md carried (hand-authored here, not
// worth round-tripping through a README marker for a handful of stable lines).
const introText = sections.get("intro-text");
if (!introText) {
  throw new Error(`README.md is missing the "intro-text" --8<-- marker`);
}
// Same sections and order as the sidebar (both come from ../sections.mjs). Top level only:
// child pages are reached from their section's own page.
const sectionList = siteSections
  .map(({ label, slug, description }) => `- [${label}](./${slug}/) — ${description}`)
  .join("\n");
const homeBody = `${introText}

![Boat Tech Directory blueprint of a sailing yacht in side and stern view](../../assets/images/blueprint.jpg)

### Suggest a Change

Suggestions welcome! Find out how at [making changes](./making_changes/).

## Sections

${sectionList}

`;
writePage(
  "index",
  "Boat Tech Directory",
  "A curated list of marine electronics, NMEA, SignalK, OpenCPN and other open source boat tech projects, vendor hardware and software, blogs and forums.",
  homeBody,
  { depth: 0 },
);

// Starlight looks up a "404" docs entry to let it override the default 404 page's
// content; hand-authored here since there's no corresponding README section.
writePage(
  "404",
  "Page Not Found",
  "The page you're looking for doesn't exist.",
  "The page you're looking for doesn't exist.",
  { depth: 0, extra: { template: "splash", editUrl: false } },
);

// Images: one copy under src/assets (Astro's optimized, base-aware asset pipeline, for
// images referenced from page content) and one copy under public/ (raw, unhashed, stable
// path — needed so the SignalK webapp package can point package.json's `appIcon` at a
// filename known ahead of build time).
const imagesSrc = resolve(rootDir, "docs/images");
for (const dest of [resolve(siteDir, "src/assets/images"), resolve(siteDir, "public/images")]) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  cpSync(imagesSrc, dest, { recursive: true, filter: (src) => !src.endsWith(".DS_Store") });
}
