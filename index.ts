import { relative, resolve } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { parseCommentsInFile } from "./core.js";
import { openProject } from "./project.js";
import { registerProofTurns } from "./turns.js";
import type { ProofRequest } from "./types.js";
import { CommentWatcher } from "./watcher.js";

const statusLimit = 8;
const previewLimit = 20;

function visible(text: string): string {
	return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
}

function describe(request: ProofRequest, root: string): string {
	const text = visible(request.text);
	const preview = text.length > 80 ? `${text.slice(0, 79)}…` : text;
	const cue = request.kind === "edit" ? "PMEDIT" : "PMASK";
	return `${visible(relative(root, request.filePath))}:${request.lineNumber}:${request.column} ${cue}: ${preview}`;
}

export default function (pi: ExtensionAPI) {
	let active:
		| (Awaited<ReturnType<typeof openProject>> & { watcher: CommentWatcher })
		| undefined;
	let starting = false;
	let generation = 0;

	const turns = registerProofTurns(pi, () => {
		void active?.watcher.wake();
	});
	const notify = (
		ctx: ExtensionContext,
		text: string,
		type: "info" | "warning" | "error" = "info",
	) => {
		if (ctx.hasUI) ctx.ui.notify(text, type);
	};

	async function start(ctx: ExtensionContext) {
		if (active || starting) {
			notify(
				ctx,
				active
					? `Proofmark is already watching ${active.root}.`
					: "Proofmark is starting.",
			);
			return;
		}
		starting = true;
		const token = ++generation;
		try {
			const [{ watch }, project] = await Promise.all([
				import("chokidar"),
				openProject(ctx.cwd),
			]);
			if (token !== generation) return;
			const watcher = new CommentWatcher({
				root: project.root,
				watch,
				ignore: project.ignorePath,
				ignoreWatch: project.ignoreWatch,
				read: project.read,
				isIdle: () => turns.isIdle(ctx),
				dispatch: (request) => turns.dispatch(request, ctx),
				onReady: () => notify(ctx, `Proofmark watching ${project.root}.`),
				onError: (error) =>
					notify(
						ctx,
						`Proofmark: ${error instanceof Error ? error.message : String(error)}`,
						"error",
					),
			});
			active = { ...project, watcher };
			try {
				watcher.start();
			} catch (error) {
				await stop();
				throw error;
			}
		} catch (error) {
			notify(
				ctx,
				`Could not start Proofmark: ${error instanceof Error ? error.message : String(error)}`,
				"error",
			);
		} finally {
			if (token === generation) starting = false;
		}
	}

	async function stop() {
		generation++;
		starting = false;
		const previous = active;
		active = undefined;
		await previous?.watcher.close();
	}

	async function inspect(path: string, ctx: ExtensionContext) {
		try {
			const session = active;
			const project = session ?? (await openProject(ctx.cwd));
			const file = resolve(project.root, path);
			const source = await project.read(file);
			if (source === undefined) {
				notify(
					ctx,
					"Proofmark: file is not readable or is excluded from watching.",
					"warning",
				);
				return;
			}
			const marks = await parseCommentsInFile(file, source);
			const watcher = session === active ? session?.watcher : undefined;
			const states = watcher?.preview(file, marks);
			const lines = [
				`Proofmark preview of saved file ${visible(relative(project.root, file))}${watcher ? "" : " (watcher off; eligible marks would run on the first observed save)"}.`,
			];
			for (const [i, mark] of marks.slice(0, previewLimit).entries()) {
				const state = states?.[i] ?? (mark.eligible ? "eligible" : "draft");
				lines.push(`[${state}] ${describe(mark, project.root)}`);
			}
			if (!marks.length) lines.push("No recognized PMEDIT or PMASK requests.");
			if (marks.length > previewLimit)
				lines.push(`…and ${marks.length - previewLimit} more requests.`);
			notify(ctx, lines.join("\n"));
		} catch (error) {
			notify(
				ctx,
				`Proofmark preview failed: ${visible(error instanceof Error ? error.message : String(error))}`,
				"error",
			);
		}
	}

	pi.registerFlag("proof", {
		type: "boolean",
		default: false,
		description: "Watch this project for Proofmark comments",
	});
	pi.registerCommand("proof", {
		description:
			"Start Proofmark, or use /proof stop, status, clear, or inspect <path>",
		handler: async (args, ctx) => {
			const input = args.trim();
			const path = /^inspect\s+(.+)$/u.exec(input)?.[1];
			if (path) {
				await inspect(path, ctx);
				return;
			}
			switch (input) {
				case "":
					await start(ctx);
					break;
				case "stop":
					await stop();
					notify(ctx, "Proofmark is off.");
					break;
				case "clear": {
					const count = active?.watcher.clearPending();
					const message =
						count === undefined
							? "Proofmark is not watching."
							: count === 0
								? "Proofmark has no queued requests to clear."
								: `Proofmark cleared ${count} queued ${count === 1 ? "request" : "requests"}.`;
					notify(
						ctx,
						`${message}${turns.currentRequest ? " The in-flight request was not interrupted." : ""}`,
					);
					break;
				}
				case "status": {
					const current = turns.currentRequest;
					const lines = [
						active
							? `Proofmark watching ${visible(active.root)}; ${active.watcher.pendingCount} pending.`
							: starting
								? "Proofmark is starting."
								: "Proofmark is off.",
					];
					if (current)
						lines.push(
							`In flight: ${describe(current, active?.root ?? ctx.cwd)}`,
						);
					if (active) {
						const pending = active.watcher.getPendingRequests(statusLimit);
						for (const request of pending)
							lines.push(`Queued: ${describe(request, active.root)}`);
						const more = active.watcher.pendingCount - pending.length;
						if (more) lines.push(`…and ${more} more queued.`);
					}
					notify(ctx, lines.join("\n"));
					break;
				}
				default:
					notify(
						ctx,
						"Usage: /proof [stop|status|clear|inspect <path>]",
						"warning",
					);
			}
		},
	});
	pi.on("session_start", async (_event, ctx) => {
		if (pi.getFlag("proof")) await start(ctx);
	});
	pi.on("session_shutdown", async () => {
		await stop();
	});
}
