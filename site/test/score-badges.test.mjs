import assert from "node:assert/strict";
import test from "node:test";
import { criticals, hasOwnCritical } from "../src/signalk-audit.mjs";
import { badgeEmoji, badgeHtml, scoreBadge } from "../src/score-badges.mjs";

test("badges follow the score", () => {
  for (const [score, badge] of [[100, "gold"], [99, "silver"], [90, "silver"], [89, "bronze"], [80, "bronze"], [79, null], [50, null], [49, "warning"], [0, "warning"], [undefined, null]])
    assert.equal(scoreBadge({ score }), badge, `score ${score}`);
});

test("a critical vulnerability replaces the score's badge", () => {
  assert.equal(scoreBadge({ score: 80, critical: true }), "critical");
  assert.equal(scoreBadge({ critical: true }), "critical");
});

test("the emoji has hover text, and unknown badges show nothing", () => {
  assert.match(badgeHtml("gold"), /^ <span role="img" title="Gold: [^"]+" aria-label="[^"]+">🥇<\/span>$/);
  for (const bad of [null, undefined, "toString", "<b>"]) assert.equal(badgeHtml(bad) + badgeEmoji(bad), "");
});

const report = {
  vulnerabilities: {
    lodash: { via: [{ severity: "critical", url: "https://github.com/advisories/GHSA-a" }, { severity: "high", url: "https://github.com/advisories/GHSA-b" }] },
    plugin: { via: ["lodash"] },
  },
};

test("only critical advisories count, once, on the vulnerable package", () => {
  assert.deepEqual(criticals(report), [{ id: "https://github.com/advisories/GHSA-a", package: "lodash" }]);
  assert.deepEqual(criticals({}), []);
});

test("a critical the server shares is left out, unless it's a direct dependency", () => {
  const found = criticals(report);
  const server = new Set(["https://github.com/advisories/GHSA-a"]);
  assert.equal(hasOwnCritical(found, new Set(["request"]), server), false);
  assert.equal(hasOwnCritical(found, new Set(["lodash"]), server), true);
  assert.equal(hasOwnCritical(found, new Set(), new Set()), true);
  assert.equal(hasOwnCritical([], new Set(), new Set()), false);
});
