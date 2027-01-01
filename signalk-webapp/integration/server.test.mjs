// Checks the packed plugin as a running SignalK server serves it: listed as a webapp, with its pages, icon and
// offline search. Install the package in a server and start it, then run `npm run test:integration`, with
// SIGNALK_URL if it isn't on http://localhost:3000. .github/workflows/signalk-ci.yml does this on the oldest and
// latest supported servers.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const server = process.env.SIGNALK_URL ?? "http://localhost:3000";
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const mount = `${server}/${pkg.name}/`;

const get = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, url);
  return response;
};

before(async () => {
  for (let tries = 60; ; tries--) {
    const up = await fetch(`${server}/signalk`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) return;
    assert.ok(tries > 0, `no SignalK server at ${server}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
});

test("the server lists the webapp, at this version", async () => {
  const webapps = await (await get(`${server}/skServer/webapps`)).json();
  const webapp = webapps.find(({ name }) => name === pkg.name);
  assert.ok(webapp, `${pkg.name} isn't among ${webapps.map(({ name }) => name).join(", ")}`);
  assert.equal(webapp.version, pkg.version);
  assert.equal(webapp.signalk?.displayName, pkg.signalk.displayName);
});

test("serves the home page and sections under its mount path", async () => {
  for (const path of ["", "charts/", "open-source-projects/", "signalk-plugins/", "whats-new/"]) {
    assert.match(await (await get(mount + path)).text(), /<title>[^<]*Boat Tech Directory/, path || "home page");
  }
});

test("serves its icon, and the search index as JavaScript", async () => {
  assert.match((await get(mount + pkg.signalk.appIcon)).headers.get("content-type"), /^image\//);
  assert.match((await get(`${mount}pagefind/pagefind.js`)).headers.get("content-type"), /javascript/);
});
