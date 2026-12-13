// Whether this build has the SignalK plugin listings, for the SignalK webapp plugin's home page
// note (components/PluginBuildNote.astro). scripts/build-signalk-plugins.mjs fetches them from npm
// and the SignalK Plugin Registry during the build, and writes generated/signalk-plugins.json
// only if that worked.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const hasSignalkPlugins = () => existsSync(resolve(process.cwd(), "generated/signalk-plugins.json"));
