import assert from "node:assert/strict";
import test from "node:test";
import { parseNotes, parseReleases } from "../src/signalk-server.mjs";

const NOTES = `## 🚀 Main New Features

- feat(appstore): **redesigned App Store**
   - PR: #1

## 🚀 Features
- feat(appstore): **redesigned App Store**
   - PR: #1
- Add database category
   - PR: #2
- feat(plugin-ci): add a job
   - PR: #3
- ci: run tests on Node 26
   - PR: #4

## 🐛 Fixes

- fix(ui): <img src=x onerror=alert(1)>
   - PR: #5

## 📦 Uncategorized

- fix(resources): keep the default provider
   - PR: #6
- docs: describe targets
   - PR: #7`;

test("release notes give features, once each, and a count of fixes", () => {
  const { features, fixes } = parseNotes(NOTES);
  assert.deepEqual(features, [
    { text: "Redesigned App Store", pr: 1, url: "https://github.com/SignalK/signalk-server/pull/1" },
    { text: "Add database category", pr: 2, url: "https://github.com/SignalK/signalk-server/pull/2" },
  ]);
  assert.equal(fixes, 2);
});

test("an empty release has nothing in it", () => {
  for (const body of ["- no changes", "", null]) assert.deepEqual(parseNotes(body), { features: [], fixes: 0 });
});

test("prereleases, drafts and unexpected tags are left out, newest first", () => {
  const release = { tag_name: "v2.1.0", published_at: "2026-12-01T00:00:00Z", body: "" };
  const found = parseReleases([
    release,
    { ...release, tag_name: "v2.2.0", published_at: "2026-12-02T00:00:00Z" },
    { ...release, prerelease: true },
    { ...release, draft: true },
    { ...release, tag_name: "v2.3.0/../../evil" },
    { ...release, published_at: null },
  ]);
  assert.deepEqual(found.map((r) => r.version), ["2.2.0", "2.1.0"]);
  assert.equal(found[0].url, "https://github.com/SignalK/signalk-server/releases/tag/v2.2.0");
});
