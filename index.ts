import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { openProject } from "./project.js";
import { registerProofTurns } from "./turns.js";
import { CommentWatcher } from "./watcher.js";

export default function (pi: ExtensionAPI) {
	let active: { root: string; watcher: CommentWatcher } | undefined;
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
			active = { root: project.root, watcher };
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

	pi.registerFlag("proof", {
		type: "boolean",
		default: false,
		description: "Watch this project for Proofmark comments",
	});
	pi.registerCommand("proof", {
		description: "Start Proofmark, or use /proof stop or /proof status",
		handler: async (args, ctx) => {
			switch (args.trim()) {
				case "":
					await start(ctx);
					break;
				case "stop":
					await stop();
					notify(ctx, "Proofmark is off.");
					break;
				case "status":
					notify(
						ctx,
						active
							? `Proofmark watching ${active.root}; ${active.watcher.pendingCount} pending.`
							: starting
								? "Proofmark is starting."
								: "Proofmark is off.",
					);
					break;
				default:
					notify(ctx, "Usage: /proof [stop|status]", "warning");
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
