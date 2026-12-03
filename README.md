# dsh-plugin-index

Format 1 index for DSH Discover. The index is commit-pinned. The validator supports this organization's existing GitHub/root-package subset of upstream format 1; new schema features are rejected until reviewed, not silently accepted. It does not replace the official DSH parser or prove runtime installation.

## Local validation (Node.js 22+, no npm install)

```sh
node --test scripts/index.test.mjs
node scripts/validate-index.mjs
node scripts/validate-index.mjs candidate.json
node scripts/validate-index.mjs --remote
```

Remote audit uses INDEX_TOKEN, GH_TOKEN or GITHUB_TOKEN with read access to all listed repos. It verifies each historical source and reports mismatches (including timestamps); it does not repair history. Structural validation needs no token. Private repositories require appropriate access.

## Safe publication

Set ORG, PLUGIN_REPO, TAG, SHA (actual full commit), INDEX_TOKEN (read source repos, write index). Run:

```sh
node scripts/update-index.mjs --dry-run
node scripts/update-index.mjs
```

The publisher reads a single authenticated contents snapshot, checks the new pinned manifest, derives the commit timestamp, validates the whole candidate, conditionally writes using the original blob SHA, reads back the committed candidate and checks current main. Conflicts abort; reread and reconcile. No automatic pruning, repinning, force-push or rollback. The updater remains standalone and retains the existing environment contract, including compatibility with workflows that download only update-index.mjs. The validator CLI imports the same implementation; no new Actions workflow is introduced. See AGENTS.md for manual/connector edits. Upstream parser: https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/util/plugin-market-index.
