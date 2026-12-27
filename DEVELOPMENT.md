# Development baseline

Imported from the published [unscoped `pi-watch@0.1.0` tarball](https://registry.npmjs.org/pi-watch/-/pi-watch-0.1.0.tgz), by Kao Felix. The original MIT license and copyright notice are in `LICENSE`. No code from the scoped fork was used.

- Upstream: <https://github.com/kaofelix/pi-watch>
- npm integrity: `sha512-5LpxZC7eOKQK1725PbKxi4P52A4KHSejthF4gw0QC0S66jUGjxTacmrPMALr34gFnGwUy/bQAInKy+KNHk9R2A==`
- The original source import and portable relative-path fixture are recorded in baseline commit `4b087d3`. Proofmark builds on that import with a new grammar-based parser and queue.

## Verify

```sh
npm ci --ignore-scripts
npm test
python3 test/smoke.py
npm pack --dry-run --ignore-scripts
```

Target: Pi 1.11.0 or compatible 1.x releases. The smoke harness opens temporary Pi RPC sessions with an in-process faux provider (no model network calls). It checks both activation paths, edit/question ordering, question tool restrictions, and draft promotion. Grammar binaries are shipped by the pinned `tree-sitter-wasm` dependency, not bundled in this package. Only grammars for encountered file types are loaded, but the dependency’s install footprint includes other grammars. Parser errors fail closed; use a fixture for each new grammar or cue form.

## Limits and future work

- The watcher can’t identify whether a human, agent, or formatter saved a file. Use it only in trusted projects and don’t ask the agent to generate live marks. Known ignored directories pruned at activation may require a watcher restart if they are later unignored.
- Identical marks are tracked by occurrence in source order, not line number. Identical copies have no independent identity if reordered.
- Consider multiline instructions, more languages, an explicit cleanup command, editor-originated saves, and persistent history separately.
