# Pi Proofmark

Leave a comment where you’re working. Save to ask Pi a question or request an edit.

## Start watching

With the extension available to Pi, start it explicitly with **`pi --proof`** or **`/proof`** in an existing session. Plain `pi` does not watch or scan files. Enable only in projects you trust: anyone or anything that can save a watched file can introduce a request.

- `/proof status` shows the watch root, the in-flight request, and pending requests in order, with file, line, and a short preview.
- `/proof inspect path/to/file` reads the saved file without dispatching anything. Shows recognized requests that are queued, already seen, eligible on the next observed save, or drafts below the cutoff. Works with the watcher off, too. Use a path relative to the project root or an absolute path inside it.
- `/proof clear` drops requests currently in the queue without interrupting any in-flight request or forgetting observed marks. An unchanged resave won't requeue a cleared mark; change the request text to try again. Saves not yet observed can still enqueue work.
- `/proof stop` stops watching and clears the queue. An in-flight turn can still finish.

Proofmark watches the Git root (or the working directory outside Git). It skips Git-ignored paths, symlinks, common dependency/build directories, non-UTF-8 or binary files, and files larger than 512 KiB. For local development, load it without installing into your Pi settings:

```sh
pi -e ~/.local/dev/pi-proofmark/index.ts --proof
```

## Cues

Use uppercase cues at the start of a real one-line comment body. A request or note needs text after the colon.

| Cue         | Effect                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------- |
| `PMEDIT:`   | One edit turn with Pi’s normal tools.                                                        |
| `PMASK:`    | One question turn with only active built-in read tools.                                      |
| `PMNOTE:`   | Context for the next request in the same file. Never triggers by itself.                     |
| `PMIGNORE:` | Stop processing cues below this standalone comment in this file. An optional reason is fine. |

Example snippet expansions (replace `TEXT` with a placeholder in your snippet engine):

| File type                          | Edit                    | Question               |
| ---------------------------------- | ----------------------- | ---------------------- |
| Markdown, Quarto, R Markdown, HTML | `<!-- PMEDIT: TEXT -->` | `<!-- PMASK: TEXT -->` |
| Lua                                | `-- PMEDIT: TEXT`       | `-- PMASK: TEXT`       |
| Bash, R, Python                    | `# PMEDIT: TEXT`        | `# PMASK: TEXT`        |
| Typst, TypeScript                  | `// PMEDIT: TEXT`       | `// PMASK: TEXT`       |

Put `PMEDIT:` on the line just before the text or code you want changed. Pi uses the comment as the edit anchor: it edits the relevant content below it or inserts new content directly below the comment. Name a different target explicitly if needed. The comment itself stays in place unless you ask Pi to change it.

Use the same wrappers for `PMNOTE:` and `PMIGNORE:`. Quarto (`.qmd`) and R Markdown (`.Rmd`) use Markdown comments in prose; marks inside fenced code chunks do not run. Proofmark recognises `.sh`, `.bash`, `.bats` and extensionless Bash scripts with a Bash shebang; TypeScript includes `.tsx`, `.mts`, and `.cts`. Strings, Markdown code examples, and unsupported or syntactically ambiguous files don’t trigger turns.

Nothing fires on activation. A file’s **first observed save** sends all eligible requests it contains, including older ones. After that, only added, changed, or newly unblocked requests fire. A save has to generate a filesystem event. Put drafts below `PMIGNORE:` and move the boundary down to send them when ready. Each request gets a separate turn in order; unchanged marks remain in the source without replaying in that watcher session. Restarting the watcher resets that history. Manual and automated writes are indistinguishable to the watcher. The cutoff prevents dispatch and keeps draft text out of the generated request; it does not hide that text from Pi if the agent reads the source file.

## Neovim

### Avoid conflicting edits

Proofmark sees files on disk, not unsaved changes in your buffer. For a `PMEDIT` on a normally writable file, hand off the buffer while Pi works:

1. In Neovim, run `:write | setlocal nomodifiable readonly`. This saves the mark and keeps you from accidentally editing or writing that buffer while Pi works. You can review it or switch to another file. If the request spans several files, avoid editing those too.
2. In Pi, wait for the edit to settle. Use `/proof status` to check for in-flight or queued edits that might still touch the file. Wait for the save to register before treating an empty queue as an all-clear; saves are debounced. `/proof clear` can drop pending work, but does not stop a running turn.
3. Back in Neovim, run `:setlocal autoread`, then `:checktime`. Verify the buffer shows the disk changes before running `:setlocal modifiable noreadonly` to resume. If the buffer was already modified, don't force-reload it: keep a copy of your unsaved text and compare it with the disk version first.

### Highlight cues

Merge these keys into your `todo-comments.nvim` options; no search or highlight regex changes are needed:

```lua
keywords = {
  PMEDIT = { icon = "E ", color = "warning" },
  PMASK = { icon = "? ", color = "info" },
  PMNOTE = { icon = "N ", color = "hint", signs = false },
  PMIGNORE = { icon = "- ", color = "default", signs = false },
}
```

`:TodoQuickFix keywords=PMEDIT,PMASK` lists marks above **and** below `PMIGNORE:`. That boundary is for Pi, not Neovim. Editor highlighting and search can differ from what Proofmark recognises as a real comment.

## License

MIT. Derived from Kao Felix’s `pi-watch@0.1.0`; see [DEVELOPMENT.md](DEVELOPMENT.md) for provenance and [LICENSE](LICENSE) for the original notice.
