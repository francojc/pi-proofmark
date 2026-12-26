# Development baseline

Imported from the published [unscoped `pi-watch@0.1.0` tarball](https://registry.npmjs.org/pi-watch/-/pi-watch-0.1.0.tgz), by Kao Felix. The original MIT license and copyright notice are in `LICENSE`. No code from the scoped fork was used.

- Upstream: <https://github.com/kaofelix/pi-watch>
- npm integrity: `sha512-5LpxZC7eOKQK1725PbKxi4P52A4KHSejthF4gw0QC0S66jUGjxTacmrPMALr34gFnGwUy/bQAInKy+KNHk9R2A==`
- Runtime code is unchanged. The relative-path test fixture now uses the checkout's working directory rather than the author's home directory.

## Verify

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm test
```

The peer-dependency flag avoids installing the old Pi package named in upstream metadata. The tests don't need Pi; the extension loads into the host Pi process. Verified with Node 26 and Pi 1.11.0: a save in a scratch directory reached Pi as an extension-sourced `AI!` message, intercepted before any model call.

## Before regular use

- Require standalone markers (`OpenAI!` currently triggers an edit). Distinguish edit, question, and context markers in both the parser and dispatch code.
- Support one-line Markdown HTML comments and skip fenced examples.
- Keep watch mode opt-in. Restrict what can be watched and avoid replaying unchanged triggers; the baseline currently drops all file events that arrive while Pi is busy.
- Keep question turns read-only and don't automatically remove comments by default. The baseline doesn't rewrite files itself, but its edit prompt instructs the model to remove comments.
