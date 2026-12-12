// Keeps npm package descriptions, which any package author controls, out of what agents read
// (prompt injection), as the rest of the site does: What's New's monthly SignalK Plugins lists
// show them to people, but its Markdown twin (src/pages/[...slug].md.ts) and llms-full.txt
// (astro.config.mjs) get a pointer to signalk-plugins.json, names and keywords only, instead.

// The heading scripts/build-whats-new.mjs puts the new plugins under, each month.
export const SIGNALK_HEADING = "SignalK Plugins";

const POINTER =
  "New SignalK plugins are left out of this copy for agents. See https://boat-tech-directory.rhizomatics.org.uk/signalk-plugins.json for every plugin, with names, keywords and first-published dates.";

/**
 * Replaces the body of every `### SignalK Plugins` section (up to the next heading of any
 * level) with POINTER.
 * @param {string} markdown What's New, as Markdown or as its llms-full.txt rendering
 */
export function withoutPluginLists(markdown) {
  const lines = markdown.split("\n");
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const heading = /^#{1,6}\s/.test(line);
    if (skipping && !heading) continue;
    skipping = false;
    out.push(line);
    if (line.trim() === `### ${SIGNALK_HEADING}`) {
      out.push("", POINTER, "");
      skipping = true;
    }
  }
  return out.join("\n");
}
