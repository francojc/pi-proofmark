# Pi Proofmark – implementation plan

## Context

Bring Aider’s save-to-ask and save-to-edit workflow to Pi without leaving the editor. Build on the MIT `pi-watch@0.1.0` import in `~/.local/dev/pi-proofmark/`, preserve its license and provenance, and keep Neovim snippets and todo-comments configuration user-owned.

## Approach

Use uppercase, prefix-only `KEYWORD:` cues at the start of real native comment bodies, after optional comment padding. Use the same literal colon in every language; no `AI` or punctuation aliases. Accept one-line comments, including trailing comments where the language supports them. Start with these native wrappers:

| Files             | Examples                                   |
| ----------------- | ------------------------------------------ |
| Markdown, HTML    | `<!-- PMEDIT: Tighten this paragraph. -->` |
| Lua               | `-- PMASK: Why is this cached?`            |
| Bash, R, Python   | `# PMNOTE: Preserve the output format.`    |
| Typst, TypeScript | `// PMEDIT: Extract a helper.`             |

| Cue         | Behavior                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `PMEDIT:`   | Start a Pi edit turn; keep the mark in source.                                                                                             |
| `PMASK:`    | Start a separate read-only Pi turn; keep the mark in source.                                                                               |
| `PMNOTE:`   | Attach preceding notes to the next actionable mark in file order. Context stays in that file; changing a note alone never triggers a turn. |
| `PMIGNORE:` | Stop scanning that file at the first standalone marker. Allow an optional reason. No resume marker in v1.                                  |

Require nonblank request/note bodies. Ignore marker text inside strings, prose, and Markdown examples. `PMIGNORE:` affects only Proofmark, never Neovim highlighting or search. Moving it below an unchanged draft promotes that mark on save; marks that stayed eligible do not replay. Moving it above a queued mark cancels the pending dispatch, but cannot undo a turn already sent to Pi.

Proofmark is off by default, even when installed. Activate it only by launching `pi --proof` or by running `/proof` inside an existing Pi session. Until activated, the extension only registers its flag and command: no watcher, file scans, or dispatch. Activation applies to the current project/session only. No sends on startup or activation. On each file’s first observed save, send its existing eligible requests even if the save didn’t change their text. After that, dispatch additions, request-text changes, and transitions from below the cutoff to above it. Each request gets its own turn. Batch a save into an ordered queue, not a combined prompt. Across files, use arrival order. Keep dispatch history in memory only; the first-save rule applies again after restarting or reloading the watcher.

## Files to modify

Paths below are relative to `~/.local/dev/pi-proofmark/`.

- `core.ts`, `types.ts`, new `comments.ts`: typed cues, native comment extraction, eligibility, and prompt formatting.
- `watcher.ts`, `index.ts`: snapshot reconciliation, job delivery, and Pi lifecycle.
- `core.test.ts`, `watcher.test.ts`, new `test/fixtures/` and Pi smoke harness: parser, watcher, and integration coverage.
- `README.md`, `DEVELOPMENT.md`, `package.json`, `package-lock.json`: document and package Proofmark, preserving `LICENSE`.

## Reuse

- `watcher.ts`: retain the injectable `CommentWatcher`, Chokidar save stabilization, and event wiring. Replace the busy pause that currently drops incoming saves.
- `core.ts`: retain the parser/grouping entry point and relative path formatting; replace regex-only detection and avoid the current line-number-based key for deduplication. Remove the upstream prompt’s instruction to delete comments.
- `index.ts`: retain explicit opt-in, session start/shutdown, and idle delivery with `pi.sendUserMessage()`, following Pi’s `examples/extensions/send-user-message.ts`. Use `agent_settled`, not `agent_end`, to resume dispatch after retries/compaction. Use Pi’s tool-selection and `tool_call` hooks to isolate questions.

## Steps

- [x] Record the MIT baseline, rename package and lockfile metadata to `pi-proofmark`, and align the Pi peer dependency/imports with the installed API. Keep the upstream MIT notice and source provenance.
- [x] Prototype syntax-aware extraction with pinned Tree-sitter WASM grammars, loaded lazily by file type. Qualify comment node/range handling and Markdown fenced/inline code exclusion against real fixtures before integrating. Do not fall back to match-anywhere regex if a grammar is unavailable, a file type is unsupported, or syntax is ambiguous around a candidate. Use regex only after the native comment range has been validated. Recognize common shell script extensions and Bash shebangs for extensionless files.
- [x] Extract ordered marks and apply the first standalone cutoff. Keep draft positions in per-file snapshots for reconciliation, but never send draft content or context to Pi. Match unchanged requests by type and text with occurrence-aware sequence matching rather than line numbers; use latest coordinates to render prompts. Treat an edited request as replacing the old pending request. Keep eligible notes for their target request and refresh context at dispatch.
- [x] Keep Chokidar’s ignore-initial and stabilized-save behavior. Maintain a Proofmark-owned queue, process one request when Pi is idle, and re-read/revalidate before dispatch. Drop queued requests for deleted files, changed marks, or marks now under the cutoff. Defer while Pi is busy without losing saves. Report dispatch failures without deleting marks or retrying unboundedly. Stop or session shutdown closes watchers and clears pending work.
- [x] Gate `PMASK` to known read-only built-ins (`read`, `grep`, `find`, `ls` if active); enforce the allowlist at tool-call time, including blocking `bash` and custom tools. Track the actual Proofmark run rather than matching arbitrary user prompt text, keep the guard through retries, and restore prior tool selection on settlement. `PMEDIT` uses the session’s normal tools; neither prompt asks Pi to remove marks.
- [x] Register `--proof` (default off) and `/proof` to start watching. Expose `/proof stop` and `/proof status`; stopping returns Proofmark to its inactive state. Resolve one project root, reject paths outside it and skip symlinks, Git-ignored paths, dependency/build dirs, oversized or non-text files. Show the watch root and pending count. Keep global config untouched; document Neovim `keywords` and snippet examples in the README rather than changing editor settings.
- [x] Run automated and scratch-repo checks before recommending installation.

## Verification

- Run `npm ci --ignore-scripts` and `npm test`; update the install command if the revised peer dependency requires it. Run a pack dry-run to verify the published artifact includes licensed parser assets if bundled.
- Test native comments and inline comments per language; reject strings, fenced Markdown examples, inline code, shell heredocs, commented-looking HTML attributes, malformed syntax, and non-prefix cues. Verify markers under the cutoff still exist in source.
- Test that plain `pi` stays inactive, that `pi --proof` and `/proof` each activate watching without dispatching existing marks until a save, and that `/proof stop` disables it. Test first-save dispatch, unchanged re-saves, changed text, line shifts, identical duplicate marks, moving the boundary both ways, same-file context, and file delete/rename. Test mixed requests as separate turns in file order, saves while busy, revalidation before dispatch, and failure/shutdown behavior.
- Smoke-test a watched scratch repo with Pi 1.11.0 or the documented supported version, intercepting requests before any network calls; exercise allow/deny behavior with a test tool harness, and verify normal edit tools return after a question settles.
- In Neovim, register the custom keywords on stock todo-comments search patterns, verify `:TodoQuickFix keywords=PMEDIT,PMASK` lists marks above and below `PMIGNORE:`, then move the boundary and save; only newly eligible marks should dispatch after the first-save pass.

## Future features and caveats

- **Caveats:** A save watcher sees filesystem changes, not the person or process that made them. Enable it only in trusted projects; agent instructions should not create actionable cues. Grammar versions may differ from Neovim’s, and todo-comments search may surface strings or examples Proofmark intentionally ignores. First-save behavior can send old eligible marks in a new session; put drafts under the boundary before enabling watch. A save that does not generate a filesystem event cannot trigger the watcher.
- **Future:** multiline instructions, richer source scoping (including embedded languages), optional cleanup, more languages, persistent dispatch history, and editor-originated saves that distinguish user changes from automated writes. Add syntax or controls such as a resume marker only if the single-cutoff workflow proves limiting.
