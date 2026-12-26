#!/usr/bin/env node
// Writes generated/signalk-server.json, the SignalK server releases of the last DAYS, for the
// hero on the What's Hot page (src/components/ServerReleaseHero.astro). With no release in that
// time, or if GitHub can't be reached, the file isn't there and neither is the hero.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bySize, serverReleases } from "../src/signalk-server.mjs";

const DAYS = 30;
const FEATURES = 5;
const path = resolve(dirname(fileURLToPath(import.meta.url)), "../generated/signalk-server.json");
rmSync(path, { force: true });
mkdirSync(dirname(path), { recursive: true });

try {
  const releases = await serverReleases(new Date(Date.now() - DAYS * 24 * 3600 * 1000));
  if (releases.length) {
    const features = await bySize(releases.flatMap((r) => r.features));
    writeFileSync(
      path,
      JSON.stringify({
        releases: releases.map(({ version, date, url }) => ({ version, date, url })),
        highlights: features.slice(0, FEATURES),
        moreFeatures: Math.max(0, features.length - FEATURES),
        fixes: releases.reduce((sum, r) => sum + r.fixes, 0),
      }) + "\n",
    );
  }
  console.log(`build-signalk-server: ${releases.length} server releases in the last ${DAYS} days`);
} catch (error) {
  console.warn(`build-signalk-server: couldn't fetch the server's releases, so no hero (${error.message})`);
}
