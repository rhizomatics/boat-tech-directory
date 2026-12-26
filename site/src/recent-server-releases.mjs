// The last 30 days' SignalK server releases for the What's Hot hero (components/ServerReleaseHero.astro),
// written by scripts/build-signalk-server.mjs. Null if there were none, or GitHub couldn't be reached.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** @returns {{ releases: Array<{ version: string, date: string, url: string }>,
 *   highlights: Array<{ text: string, url: string | null }>, moreFeatures: number, fixes: number } | null} */
export function recentServerReleases() {
  const path = resolve(process.cwd(), "generated/signalk-server.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}
