// The top SignalK plugin publishers, for the home page hero (components/LeaderboardHero.astro):
// downloads across all their App Store packages, over the same period the Top 50 ranks by. Read from generated/signalk-plugins.json,
// written by scripts/build-signalk-plugins.mjs; empty if its fetch failed (then there's no
// leaderboard page either). Every value is re-checked by safePublishers before it's rendered.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { safePublishers } from "./signalk-format.mjs";

/** @returns {Array<{ name: string, url: string, packages: number, downloads: number }>} */
export function signalkTopPublishers(count) {
  const path = resolve(process.cwd(), "generated/signalk-plugins.json");
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(data.top) && data.top.length ? safePublishers(data.publishers, count) : [];
}

// The period those downloads cover, for the hero's wording: "yearly" (the last 12 months) unless
// the build fell back to "monthly" (the last 30 days).
export function signalkTopPeriod() {
  const path = resolve(process.cwd(), "generated/signalk-plugins.json");
  if (!existsSync(path)) return "yearly";
  return JSON.parse(readFileSync(path, "utf8")).topBy === "monthly" ? "monthly" : "yearly";
}
