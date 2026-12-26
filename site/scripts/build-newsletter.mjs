#!/usr/bin/env node
// Drafts the Boat Tech Projects newsletter (https://automatedboat.substack.com), to be edited and
// posted by hand: Substack has no API for posts. Run by .github/workflows/newsletter.yml, or:
//
//   npm run newsletter              the last full month
//   npm run newsletter -- 2026-12   that month
//   npm run newsletter -- 2026      Year in SignalK, for that year ("last-year" for the last full one)
//
// Writes generated/newsletter/<period>.html, to open in a browser and copy into Substack, and the
// same as .md. Set GH_TOKEN (`GH_TOKEN=$(gh auth token)`) to list server features biggest first.
//
// It reads what the site's own build wrote (src/content/docs/ and generated/signalk-plugins.json), so
// it runs after sync-readme and build-signalk-plugins, as `npm run newsletter` does. The plugins are as of
// now, so a month long past only gets part of its own.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { sections } from "../sections.mjs";
import { fetchJson, sleep } from "../src/fetch-json.mjs";
import { copyPage, monthly, parsePeriod, yearly } from "../src/newsletter.mjs";
import { datedEntries, editorsPicks, firstSeen, siteNews } from "../src/readme-history.mjs";
import { bySize, serverReleases } from "../src/signalk-server.mjs";

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(siteDir, "generated/newsletter");
const REGISTRY = "https://registry.npmjs.org/";
const DOWNLOADS = "https://api.npmjs.org/downloads/range/";
const DAY_MS = 24 * 3600 * 1000;
// npm's downloads API: at most this many unscoped names, and days, in a request.
const BULK_MAX = 128;
const RANGE_DAYS = 365;
const PAUSE_MS = 2000;
const CONCURRENCY = 8;

const day = (date) => date.toISOString().slice(0, 10);
const encode = (name) => name.replaceAll("/", "%2F");

// The packages first published in the year, with their downloads in it, all versions together.
// Exact publish dates, unlike the site's (build-signalk-plugins.mjs), at a request per package:
// too many for every build, but fine for once a year.
async function newInYear(plugins, { start, end }) {
  // Anything new in the year has had a release since it began.
  const queue = plugins.filter((p) => !p.serverBundled && p.published >= day(start));
  const fresh = [];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const created = new Date((await fetchJson(REGISTRY + encode(p.name))).time?.created);
        if (created >= start && created < end) fresh.push({ ...p, created, yearDownloads: 0 });
      }
    }),
  );
  const byName = new Map(fresh.map((p) => [p.name, p]));
  const unscoped = fresh.filter((p) => !p.name.startsWith("@")).map((p) => p.name);
  const batches = fresh.filter((p) => p.name.startsWith("@")).map((p) => [p.name]);
  for (let i = 0; i < unscoped.length; i += BULK_MAX) batches.push(unscoped.slice(i, i + BULK_MAX));
  const last = new Date(Math.min(end, Date.now()) - DAY_MS);
  for (let from = start; from <= last; from = new Date(from.getTime() + RANGE_DAYS * DAY_MS)) {
    const to = new Date(Math.min(from.getTime() + (RANGE_DAYS - 1) * DAY_MS, last.getTime()));
    for (const batch of batches) {
      const body = await fetchJson(`${DOWNLOADS}${day(from)}:${day(to)}/${batch.map(encode).join(",")}`);
      for (const [name, range] of Object.entries(batch.length === 1 ? { [batch[0]]: body } : body))
        for (const d of range?.downloads ?? []) byName.get(name).yearDownloads += d.downloads;
      await sleep(PAUSE_MS);
    }
  }
  return fresh;
}

const period = parsePeriod(process.argv[2]);
const inPeriod = (date) => date && date >= period.start && date < period.end;
const { plugins } = JSON.parse(readFileSync(resolve(siteDir, "generated/signalk-plugins.json"), "utf8"));
const entries = datedEntries(firstSeen(), { undated: true });
const picks = editorsPicks(entries).filter((e) => e.month.startsWith(period.key));
const releases = await serverReleases(period.start, period.end);
const serverFeatures = await bySize(releases.flatMap((r) => r.features));

const article =
  period.kind === "year"
    ? yearly(period, { plugins: await newInYear(plugins, period), total: plugins.length, releases, serverFeatures, picks })
    : monthly(period, {
        entries: entries.filter((e) => inPeriod(e.added)),
        picks,
        news: siteNews().filter((n) => inPeriod(n.added)),
        plugins,
        releases,
        serverFeatures,
        sections,
      });

mkdirSync(outDir, { recursive: true });
const { code } = await (await createMarkdownProcessor()).render(article.markdown);
writeFileSync(resolve(outDir, `${period.key}.html`), copyPage(article, code));
writeFileSync(resolve(outDir, `${period.key}.md`), `# ${article.title}\n\n*${article.subtitle}*\n\n${article.markdown}`);
if (article.notes) console.log(`New plugins by downloads, and where the lists were cut:\n${article.notes.join("\n")}`);
console.log(`build-newsletter: "${article.title}" is in ${resolve(outDir, `${period.key}.html`)}`);
