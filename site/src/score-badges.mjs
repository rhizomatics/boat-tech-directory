// The emoji shown after a SignalK plugin's name, from its SignalK Plugin Registry score, much
// as Home Assistant grades its integrations:
//
//   🛑 a critical vulnerability in its dependencies (see ./signalk-audit.mjs); replaces the rest
//   🥇 100   🥈 90-99   🥉 80-89   ⚠️ under 50
//
// Nothing for 50-79, or for a package the registry hasn't scored. On the site the emoji has
// hover text; in the newsletter (./newsletter.mjs), which can't have any, BADGE_KEY explains it.

const BADGES = {
  critical: { emoji: "🛑", text: "Critical vulnerability in its dependencies, by npm audit" },
  gold: { emoji: "🥇", text: "Gold: scores 100 out of 100 in the SignalK Plugin Registry" },
  silver: { emoji: "🥈", text: "Silver: scores 90 to 99 in the SignalK Plugin Registry" },
  bronze: { emoji: "🥉", text: "Bronze: scores 80 to 89 in the SignalK Plugin Registry" },
  warning: { emoji: "⚠️", text: "Scores under 50 in the SignalK Plugin Registry" },
};

export const BADGE_KEY =
  "🥇 scores 100 in the registry, 🥈 90 to 99, 🥉 80 to 89 and ⚠️ under 50. 🛑 has a critical vulnerability in its dependencies, other than any that come with the SignalK server too.";

/** @returns {keyof typeof BADGES | null} */
export function scoreBadge({ score, critical = false }) {
  if (critical) return "critical";
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  if (score >= 100) return "gold";
  if (score >= 90) return "silver";
  if (score >= 80) return "bronze";
  return score < 50 ? "warning" : null;
}

// Both take a badge read back from generated JSON, so anything but a known key gives "".
const known = (badge) => (typeof badge === "string" && Object.hasOwn(BADGES, badge) ? BADGES[badge] : null);

export const badgeEmoji = (badge) => (known(badge) ? ` ${known(badge).emoji}` : "");

export function badgeHtml(badge) {
  const found = known(badge);
  return found ? ` <span role="img" title="${found.text}" aria-label="${found.text}">${found.emoji}</span>` : "";
}
