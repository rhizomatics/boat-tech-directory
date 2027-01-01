# RFC 0001: Newsletter drafts, score badges and release news

| Raised | Status | Closed | Implementation |
|---|---|---|---|
| 2026-12-26 | Implemented | 2026-12-26 | [#94](https://github.com/rhizomatics/boat-tech-directory/pull/94) |

## Summary

Promote the directory with what it already knows: a monthly newsletter and a yearly review on
[Boat Tech Projects](https://automatedboat.substack.com), drafted from the site's data; emoji that grade SignalK
plugins at a glance; and news of SignalK server releases and the newsletter on the pages people come back to. How each
works is in [BUILD.md](../../../BUILD.md).

## Decisions

- 2026-12-26: Drafts only. The maintainer edits and posts each newsletter by hand.
- 2026-12-26: Each draft opens an issue assigned to the maintainer, as a finished workflow tells nobody.
- 2026-12-26: A script writes the drafts, from the same data as the site, so the two agree. The introduction and other
  news are the maintainer's.
- 2026-12-26: The yearly review has no fixed number of plugins. It's cut where downloads drop off most.
- 2026-12-26: Badges are an emoji after the plugin's name, with hover text: 🥇 100, 🥈 90 to 99, 🥉 80 to 89, ⚠️ under
  50, nothing between, and 🛑 for a critical vulnerability in place of any of them.
- 2026-12-26: 🛑 leaves out a vulnerability that comes through another package, if the current SignalK server has it as
  well: the boat has it with or without the plugin. Only the badge is published, not which vulnerability it is.
- 2026-12-26: Editor's picks are marked by a comment in `README.md`, and appear only in the newsletter.
