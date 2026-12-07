// The top SignalK plugin publishers, for the home page hero (components/LeaderboardHero.astro):
// downloads last week across all their App Store packages. Read from generated/signalk-plugins.json,
// written by scripts/build-signalk-plugins.mjs; empty if its fetch failed (then there's no
// leaderboard page either). Every value is re-checked by safePublishers before it's rendered.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { safePublishers } from "./signalk-format.mjs";

/** @returns {Array<{ name: string, url: string, packages: number, weekly: number }>} */
export function signalkTopPublishers(count) {
  const path = resolve(process.cwd(), "generated/signalk-plugins.json");
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(data.top) && data.top.length ? safePublishers(data.publishers, count) : [];
}
