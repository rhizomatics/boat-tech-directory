import assert from "node:assert/strict";
import test from "node:test";
import { monthly, naturalBreak, parsePeriod, yearly } from "../src/newsletter.mjs";
import { pickMonth, picksIn } from "../src/readme-history.mjs";

const date = (text) => new Date(`${text}T12:00:00Z`);

test("periods: a month, a year, or the last full one", () => {
  const january = date("2027-01-01");
  assert.equal(parsePeriod(undefined, january).key, "2026-12");
  assert.equal(parsePeriod("last-year", january).key, "2026");
  assert.equal(parsePeriod("2026-12").end.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(parsePeriod("2026").kind, "year");
  for (const bad of ["2026-13", "26", "december"]) assert.throws(() => parsePeriod(bad));
});

test("the cut follows the biggest drop, within its limits", () => {
  assert.equal(naturalBreak([100, 95, 90, 85, 20, 19, 18], 3, 25), 4);
  // A runaway pair doesn't leave a list of two.
  assert.equal(naturalBreak([1000, 900, 50, 48, 10, 9], 3, 25), 4);
  assert.equal(naturalBreak([5, 4], 3, 25), 2);
  assert.equal(naturalBreak([], 3, 25), 0);
  assert.ok(naturalBreak(Array.from({ length: 100 }, (_, i) => 1000 - i), 3, 25) <= 25);
});

test("editor's picks are read from comments on entry lines", () => {
  const picks = picksIn(
    ["- [A](https://a.example/) - One. <!-- editors-pick -->", "- [B](https://b.example) - Two. <!-- editors-pick: Try it. -->", "- [C](https://c.example) - Three. <!-- note -->", "<!-- editors-pick -->"].join("\n"),
  );
  assert.deepEqual([...picks], [["u:a.example", ""], ["u:b.example", "Try it."]]);
});

test("a pick goes with its entry's month if marked in time, else the month it's marked", () => {
  assert.equal(pickMonth(date("2026-12-20"), date("2026-12-26")), "2026-12");
  assert.equal(pickMonth(date("2026-12-20"), date("2027-01-05")), "2026-12");
  assert.equal(pickMonth(date("2026-12-20"), date("2027-01-15")), "2027-01");
  assert.equal(pickMonth(null, date("2027-01-05")), "2027-01");
});

const plugin = (name, more = {}) => ({ name, description: "", published: "2026-12-10T00:00:00.000Z", firstPublished: null, version: "1.0.0", scoreBadge: null, serverBundled: false, downloads: { weekly: 1, monthly: 10, yearly: 20 }, ...more });
const empty = { entries: [], picks: [], news: [], plugins: [], releases: [], serverFeatures: [], sections: [{ slug: "social", label: "Social" }] };

test("the monthly draft sorts new and established plugins, and escapes npm's text", () => {
  const { markdown, title } = monthly(parsePeriod("2026-12"), {
    ...empty,
    plugins: [
      plugin("fresh", { firstPublished: "2026-12-05", scoreBadge: "gold", description: "<script>x</script> [y](javascript:z)" }),
      plugin("busy"),
      plugin("stale", { published: "2026-11-30T00:00:00.000Z" }),
      plugin("bundled", { serverBundled: true }),
    ],
  });
  assert.equal(title, "What's New in Boat Tech: December 2026");
  const [, fresh, hot] = markdown.split(/## (?:New SignalK plugins|What's hot in SignalK)/);
  assert.match(fresh, /\*\*\[fresh\]\([^)]+\)\*\* 🥇/);
  assert.match(hot, /\[busy\]/);
  assert.doesNotMatch(hot, /\[fresh\]/);
  assert.doesNotMatch(markdown, /\[stale\]|\[bundled\]|[^\\]<script|[^\\]\]\(javascript/);
});

test("a pick heads the monthly draft and isn't listed twice", () => {
  const entry = { name: "A", href: "https://a.example", description: "One.", slug: "social", added: date("2026-12-05") };
  const { markdown } = monthly(parsePeriod("2026-12"), { ...empty, entries: [entry], picks: [{ ...entry, note: "Try it." }] });
  assert.match(markdown, /## Editor's picks\n\n- ⭐ \*\*\[A\]\(https:\/\/a\.example\)\*\* - One\.\n\n {2}\*Try it\.\*/);
  assert.equal(markdown.split("https://a.example").length, 2);
});

test("an empty month still makes a draft, without empty headings", () => {
  const { markdown } = monthly(parsePeriod("2026-12"), empty);
  assert.doesNotMatch(markdown, /^##/m);
});

test("the year's draft groups plugins by downloads and dates server changes", () => {
  const feature = { text: "New API", pr: 1, url: "https://github.com/SignalK/signalk-server/pull/1" };
  const { markdown } = yearly(parsePeriod("2026"), {
    plugins: [900, 850, 800, 100, 90, 80, 70, 60, 30].map((yearDownloads, i) => plugin(`p${i}`, { created: date("2026-03-01"), yearDownloads })),
    total: 700,
    releases: [{ version: "2.1.0", date: "2026-05-01T00:00:00.000Z", url: "", features: [feature], fixes: 3 }],
    serverFeatures: [feature],
    picks: [],
  });
  const [main, also] = markdown.split("### Also popular");
  assert.match(main, /\[p2\]/);
  assert.doesNotMatch(main, /\[p3\]/);
  assert.match(also, /\[p7\]/);
  assert.doesNotMatch(also, /\[p8\]/);
  assert.match(markdown, /New API\]\([^)]+\) \*\(2\.1\.0, May\)\*/);
});
