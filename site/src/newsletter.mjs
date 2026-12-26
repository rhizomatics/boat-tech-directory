// Writes the Boat Tech Projects newsletter drafts as Markdown, from data that
// scripts/build-newsletter.mjs gathers: the monthly What's New in Boat Tech, and January's Year
// in SignalK. They're drafts: ✏️ marks each place for the editor's own words.
//
// Substack's editor takes headings, lists, links, bold, italics and rules from a paste, but not
// tables or HTML, so that's all these use. Text from npm and GitHub is escaped (escapeMarkdown).
import { badgeEmoji, BADGE_KEY } from "./score-badges.mjs";
import { escapeMarkdown, formatCount, plainText } from "./signalk-format.mjs";

const SITE = "https://boat-tech-directory.rhizomatics.org.uk";
const TOP_NEW = 10;
const TOP_HOT = 10;
const SERVER_FEATURES = 8;
const YEAR_FEATURES = 12;
const DESCRIPTION_LENGTH = 180;

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
const monthYearFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const plural = (n, one, many = `${one}s`) => `${formatCount(n)} ${n === 1 ? one : many}`;
const listing = (parts) => parts.join(", ").replace(/, ([^,]*)$/, " and $1");

/**
 * What a newsletter covers: "2026-12" is that month, "2026" that year, and nothing the last
 * full month. "last-year" is the last full year.
 */
export function parsePeriod(text, now = new Date()) {
  const year = now.getUTCFullYear();
  let match;
  if (!text) {
    const start = new Date(Date.UTC(year, now.getUTCMonth() - 1, 1));
    return { kind: "month", key: start.toISOString().slice(0, 7), start, end: new Date(Date.UTC(year, now.getUTCMonth(), 1)) };
  }
  if (text === "last-year") return parsePeriod(String(year - 1), now);
  if ((match = text.match(/^(20\d\d)-(0[1-9]|1[0-2])$/)))
    return { kind: "month", key: text, start: new Date(Date.UTC(+match[1], +match[2] - 1, 1)), end: new Date(Date.UTC(+match[1], +match[2], 1)) };
  if (/^20\d\d$/.test(text)) return { kind: "year", key: text, start: new Date(Date.UTC(+text, 0, 1)), end: new Date(Date.UTC(+text + 1, 0, 1)) };
  throw new Error(`"${text}" isn't a month (2026-12), a year (2026) or "last-year"`);
}

function shorten(text) {
  const flat = plainText(text ?? "");
  if (flat.length <= DESCRIPTION_LENGTH) return flat;
  return `${flat.slice(0, DESCRIPTION_LENGTH).replace(/\s+\S*$/, "")}…`;
}

const pluginLine = (p, facts) => {
  const text = shorten(p.description);
  // Names are checked against npm's rules by the plugin build, so need no escaping.
  return `- **[${p.name}](https://www.npmjs.com/package/${p.name})**${badgeEmoji(p.scoreBadge)}${text ? ` - ${escapeMarkdown(text)}` : ""} *(${facts})*`;
};
// The directory's own text, so shown in full.
const entryLine = (e) => `- [${escapeMarkdown(e.name)}](${e.href})${e.description ? ` - ${escapeMarkdown(e.description, 2000)}` : ""}`;
const featureLine = (f) => `- ${f.url ? `[${escapeMarkdown(f.text)}](${f.url})` : escapeMarkdown(f.text)}`;
const pickLines = (picks) =>
  picks.map((e) => `${entryLine(e).replace(/^- \[(.*?)\]\(([^)]*)\)/, "- ⭐ **[$1]($2)**")}${e.note ? `\n\n  *${escapeMarkdown(e.note, 2000)}*` : ""}`);

const closing = (text) => [
  "---",
  "",
  `${text} Know something that's missing? [Suggest a listing](${SITE}/making_changes/).`,
];
const lines = (...parts) => `${parts.flat(Infinity).filter((p) => p !== null && p !== false && p !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;

/**
 * @param {{ start: Date, end: Date }} period
 * @param {{ entries: object[], picks: object[], news: object[], plugins: object[], releases: object[],
 *   serverFeatures: object[], sections: Array<{ slug: string, label: string }> }} data  `entries`,
 *   `picks`, `news` and `releases` for the month only; `serverFeatures` its releases' features, biggest first
 */
export function monthly({ start, end }, { entries, picks, news, plugins, releases, serverFeatures, sections }) {
  const month = monthYearFormat.format(start);
  const [from, to] = [start, end].map((d) => d.toISOString().slice(0, 10));
  const ours = plugins.filter((p) => !p.serverBundled);
  const total = (p) => p.downloads?.yearly ?? p.downloads?.monthly ?? 0;
  const byName = (a, b) => a.name.localeCompare(b.name);
  const fresh = ours.filter((p) => p.firstPublished >= from && p.firstPublished < to).sort((a, b) => total(b) - total(a) || byName(a, b));
  const names = new Set(fresh.map((p) => p.name));
  // A package's latest release is all npm search gives, so one released again since the month
  // ended still counts: the draft is written in the first days of the next.
  const hot = ours
    .filter((p) => p.published >= from && p.downloads?.monthly && !names.has(p.name))
    .sort((a, b) => b.downloads.monthly - a.downloads.monthly || byName(a, b))
    .slice(0, TOP_HOT);
  const fixes = releases.reduce((sum, r) => sum + r.fixes, 0);
  const moreFeatures = serverFeatures.length - SERVER_FEATURES;

  const picked = new Set(picks.map((e) => e.href));
  const bySection = sections
    .map(({ slug, label }) => ({ label, members: entries.filter((e) => e.slug === slug && !picked.has(e.href)) }))
    .filter(({ members }) => members.length);

  const summary = [
    entries.length && plural(entries.length, "new link"),
    fresh.length && plural(fresh.length, "new SignalK plugin"),
    releases.length && `SignalK server ${releases[0].version}`,
  ].filter(Boolean);
  const anchor = month.toLowerCase().replace(/\s+/g, "-");
  return {
    title: `What's New in Boat Tech: ${month}`,
    subtitle: summary.length ? `${listing(summary)}` : `The month in boat tech and SignalK`,
    markdown: lines(
      "✏️ **Your introduction**",
      "",
      picks.length > 0 && ["## Editor's picks", "", pickLines(picks), ""],
      bySection.length > 0 && [
        "## New in the directory",
        "",
        bySection.map(({ label, members }) => [`### ${label}`, "", members.map(entryLine), ""]),
      ],
      releases.length > 0 && [
        "## SignalK server",
        "",
        `${listing(releases.map((r) => `[${r.version}](${r.url}) came out on ${dayFormat.format(new Date(r.date))}`))}.`,
        "",
        serverFeatures.length > 0 && ["What's new:", "", serverFeatures.slice(0, SERVER_FEATURES).map(featureLine), ""],
        (moreFeatures > 0 || fixes > 0) &&
          `Plus ${listing([moreFeatures > 0 && plural(moreFeatures, "more feature"), fixes > 0 && plural(fixes, "fix", "fixes")].filter(Boolean))}.`,
        "",
      ],
      fresh.length > 0 && [
        "## New SignalK plugins",
        "",
        fresh.length > TOP_NEW
          ? `The ${TOP_NEW} most downloaded of ${fresh.length} plugins and webapps new to the App Store. [See them all](${SITE}/signalk-plugins/new/#${anchor}).`
          : `New to the App Store this month. [More on the site](${SITE}/signalk-plugins/new/#${anchor}).`,
        "",
        fresh.slice(0, TOP_NEW).map((p) => pluginLine(p, plural(total(p), "download"))),
        "",
      ],
      hot.length > 0 && [
        "## What's hot in SignalK",
        "",
        `The busiest of the established plugins with a new release, by downloads over the last 30 days. [This week's list](${SITE}/signalk-plugins/whats-hot/).`,
        "",
        hot.map((p) => pluginLine(p, `v${p.version}, ${plural(p.downloads.monthly, "download")}`)),
        "",
      ],
      (fresh.length > 0 || hot.length > 0) && [`*${BADGE_KEY}*`, ""],
      news.length > 0 && [
        "## On the site",
        "",
        news.map((n) => `- ${n.kind === "security" ? "**Security fix:** " : ""}${escapeMarkdown(n.text)}`),
        "",
      ],
      closing(`Everything here is from the [Boat Tech Directory](${SITE}), where [What's New](${SITE}/whats-new/) is kept up to date through the month.`),
    ),
  };
}

/**
 * Where a ranked list falls off: the cut, between `min` and `max` items, before the biggest
 * drop from one figure to the next, as a ratio. So a year with five runaway plugins gives five,
 * and one with a crowd of popular ones gives the crowd.
 * @param {number[]} figures  highest first
 */
export function naturalBreak(figures, min, max) {
  if (figures.length <= min) return figures.length;
  let best = { at: Math.min(max, figures.length), ratio: 0 };
  for (let at = min; at <= max && at < figures.length; at++) {
    const ratio = figures[at - 1] / Math.max(figures[at], 1);
    if (ratio > best.ratio) best = { at, ratio };
  }
  return best.at;
}

/**
 * @param {{ start: Date, key: string }} period
 * @param {{ plugins: Array<{ name: string, created: Date, yearDownloads: number }>, total: number,
 *   releases: object[], serverFeatures: object[], picks: object[] }} data  `plugins` those first
 *   published in the year, `total` how many the App Store has
 */
export function yearly({ key: year }, { plugins, total, releases, serverFeatures, picks }) {
  const ranked = plugins.filter((p) => p.yearDownloads > 0).sort((a, b) => b.yearDownloads - a.yearDownloads || a.name.localeCompare(b.name));
  const figures = ranked.map((p) => p.yearDownloads);
  const top = naturalBreak(figures, 3, 25);
  const next = top + naturalBreak(figures.slice(top), 5, 20);
  const line = (p) => pluginLine(p, `${plural(p.yearDownloads, "download")} since ${monthFormat.format(p.created)}`);
  const features = serverFeatures.length;
  const fixes = releases.reduce((sum, r) => sum + r.fixes, 0);
  const released = new Map(releases.flatMap((r) => r.features.map((f) => [f.pr ?? f.text, r])));
  const major = serverFeatures.slice(0, YEAR_FEATURES);
  return {
    title: `The Year in SignalK: ${year}`,
    subtitle: `The new plugins that took off, and what changed in the server`,
    markdown: lines(
      "✏️ **Your introduction**",
      "",
      "## The year in numbers",
      "",
      `- **${plural(plugins.length, "new plugin")}** and webapps in the App Store, which now has ${formatCount(total)}`,
      releases.length > 0 && [
        `- **${plural(releases.length, "server release")}**, from ${releases.at(-1).version} to ${releases[0].version}`,
        `- **${plural(features, "new server feature")}** and ${plural(fixes, "fix", "fixes")}`,
      ],
      "",
      ranked.length > 0 && [
        "## The new plugins of the year",
        "",
        `Of the plugins first published in ${year}, these were downloaded the most, counting every version released during the year.`,
        "",
        ranked.slice(0, top).map(line),
        "",
        next > top && ["### Also popular", "", ranked.slice(top, next).map(line), ""],
        `*Downloads are npm's, and count updates, test runs and mirrors as well as boats. ${BADGE_KEY}*`,
        "",
      ],
      major.length > 0 && [
        "## The biggest changes in SignalK server",
        "",
        major.map((f) => {
          const r = released.get(f.pr ?? f.text);
          return `${featureLine(f)}${r ? ` *(${r.version}, ${monthFormat.format(new Date(r.date))})*` : ""}`;
        }),
        "",
        "Every change is in the [release notes](https://github.com/SignalK/signalk-server/releases).",
        "",
      ],
      picks.length > 0 && ["## Editor's picks of the year", "", pickLines(picks), ""],
      "## Other news",
      "",
      "✏️ **Your own news of the year**",
      "",
      closing(`Every SignalK plugin is listed, scored and updated weekly in the [Boat Tech Directory](${SITE}/signalk-plugins/).`),
    ),
    // For the editor, who may want to move the line: the figures around the two cuts.
    notes: ranked.slice(0, next + 10).map((p, i) => `${i + 1 === top + 1 || i + 1 === next + 1 ? "--- cut ---\n" : ""}${i + 1}. ${p.name}: ${formatCount(p.yearDownloads)}`),
  };
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** A page to open in a browser and copy into Substack's editor, a part at a time. */
export const copyPage = ({ title, subtitle }, articleHtml) => `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Draft: ${escapeHtml(title)}</title>
<style>
  body { max-width: 44rem; margin: 2rem auto; padding: 0 1rem; font: 1.05rem/1.6 Georgia, serif; color: #222; background: #fff; }
  h1, h2, h3, button, .hint { font-family: system-ui, sans-serif; }
  h1 { margin-bottom: 0; } #subtitle { font-size: 1.2rem; color: #555; }
  .part { display: flex; gap: 1rem; align-items: center; justify-content: space-between; }
  .hint { font-size: 0.9rem; background: #eef4fb; padding: 0.75rem 1rem; border-radius: 0.5rem; }
  button { flex-shrink: 0; padding: 0.4rem 0.8rem; cursor: pointer; }
</style>
</head>
<body>
<p class="hint">Copy each part into a new Substack post, then replace every ✏️ with your own words. Add a Subscribe button from Substack's toolbar.</p>
<div class="part"><h1 id="title">${escapeHtml(title)}</h1><button data-copy="title">Copy title</button></div>
<div class="part"><p id="subtitle">${escapeHtml(subtitle)}</p><button data-copy="subtitle">Copy subtitle</button></div>
<p><button data-copy="article">Copy article</button></p>
<hr>
<article id="article">
${articleHtml}
</article>
<script>
  for (const button of document.querySelectorAll("[data-copy]")) {
    const label = button.textContent;
    button.addEventListener("click", () => {
      // A selection copies as rich text, which works from a file:// page as well.
      getSelection().selectAllChildren(document.getElementById(button.dataset.copy));
      button.textContent = document.execCommand("copy") ? "Copied" : "Press Ctrl+C or ⌘C";
      setTimeout(() => (button.textContent = label), 2000);
    });
  }
</script>
</body>
</html>
`;
