// The last 30 days' counts for the home page's What's New hero (components/WhatsNewHero.astro),
// read from generated/whats-new.json, written by scripts/build-whats-new.mjs. Null if it isn't
// there (no git history) or any value isn't a plain count.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseCount } from "./signalk-format.mjs";

/** @returns {{ days: number, entries: number, plugins: number, news: number } | null} */
export function whatsNewCounts() {
  const path = resolve(process.cwd(), "generated/whats-new.json");
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, "utf8"));
  const counts = { days: parseCount(data?.days), entries: parseCount(data?.entries), plugins: parseCount(data?.plugins), news: parseCount(data?.news) };
  return Object.values(counts).every((n) => n !== undefined) && counts.days > 0 ? counts : null;
}
