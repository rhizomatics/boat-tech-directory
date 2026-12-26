<!-- hq:begin -->
<!-- Generated in rhizomatics/hq (lines/signalk/agents.md) and copied in by sync-admin: change it there, never here. -->

This repo is a Rhizomatics product on the [SignalK line](https://hq.rhizomatics.org.uk/lines/signalk/), run from
[Rhizomatics HQ](https://hq.rhizomatics.org.uk/). HQ's policies are the rules here, and this file adds only what is
particular to the repo. Read the policies a task touches before starting it:

- [Development](https://hq.rhizomatics.org.uk/policies/development/): How a change to a product is made and checked:
  recorded decisions first, tests, a running instance, the standard commands.
- [Design](https://hq.rhizomatics.org.uk/policies/design/): RFCs, design principles and roadmaps in each product repo's
  `docs/`, where decisions are written down, and pull requests checked against them.
- [Agent instructions](https://hq.rhizomatics.org.uk/policies/agent_instructions/): One AGENTS.md at each repo's root:
  HQ's block, then only what is particular to the repo. No CLAUDE.md, symlinks or copied agents.
- [SignalK Alignment](https://hq.rhizomatics.org.uk/policies/signalk-alignment/): SignalK plugins as exemplary citizens:
  TypeScript, npm release conventions, tested across six months of releases.
- [SignalK Versions](https://hq.rhizomatics.org.uk/policies/signalk_versions/): Support a rolling six months of
  signalk-server releases, and the Node versions they need.
- See also the [SignalK strategy](https://hq.rhizomatics.org.uk/strategies/signalk/) for where the line is heading, and
  [every policy](https://hq.rhizomatics.org.uk/policies/).

Standard commands ([Development](https://hq.rhizomatics.org.uk/policies/development/#standard-commands)); below, this
file lists any that differ:

- Install, as CI does: `npm ci`
- Run the tests: `npm test`
- Tests with the coverage floor: `npm run test:coverage`, or `npm run coverage` in the TypeScript plugins
- Build (TypeScript plugins only): `npm run build`
- Lint: `npm run lint`
- Format, or check it: `npm run fmt`, `npm run fmt:check`
- Every pre-commit hook on staged files: `prek run`
- Refresh dependencies and tools: `mise run refresh`

<!-- hq:end -->
