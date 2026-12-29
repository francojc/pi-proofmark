import { randomUUID } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { createProofMessage } from "./core.js";
import type { TrackedRequest } from "./types.js";

const questionType = "pi-proofmark:question";
const readOnly = new Set(["read", "grep", "find", "ls"]);

export function registerProofTurns(pi: ExtensionAPI, onIdle: () => void) {
	let pending: { request: TrackedRequest; token: string } | undefined;
	let guard: { prior: string[]; allowed: Set<string> } | undefined;
	let watchdog: ReturnType<typeof setInterval> | undefined;

	const isBuiltin = (name: string) =>
		pi
			.getAllTools()
			.some(
				(tool) =>
					tool.name === name &&
					tool.sourceInfo.path === `builtin:${name}` &&
					tool.sourceInfo.source === "builtin",
			);

	function clear() {
		clearInterval(watchdog);
		watchdog = undefined;
		pending = undefined;
		if (guard) {
			const prior = guard.prior;
			guard = undefined;
			pi.setActiveTools(prior);
		}
	}

	pi.on("before_agent_start", (event) => {
		if (
			pending?.request.kind !== "ask" ||
			event.messageType !== "custom" ||
			event.message.customType !== questionType ||
			event.message.details !== pending.token ||
			guard
		)
			return;
		const prior = pi.getActiveTools();
		const allowed = new Set(
			prior.filter((name) => readOnly.has(name) && isBuiltin(name)),
		);
		guard = { prior, allowed };
		pi.setActiveTools([...allowed]);
		event.systemPromptOptions.selectedTools = [...allowed];
	});

	pi.on("tool_call", (event) => {
		if (
			guard &&
			(!guard.allowed.has(event.toolName) || !isBuiltin(event.toolName))
		) {
			return {
				block: true,
				reason: "Proofmark questions only allow built-in read-only tools.",
			};
		}
	});

	pi.on("agent_settled", () => {
		clear();
		onIdle();
	});
	pi.on("session_shutdown", () => {
		clear();
	});

	return {
		get currentRequest() {
			return pending?.request;
		},
		isIdle(ctx: ExtensionContext): boolean {
			return !pending && ctx.isIdle() && !ctx.hasPendingMessages();
		},
		dispatch(request: TrackedRequest, ctx: ExtensionContext): void {
			if (!ctx.model) throw new Error("No Pi model is selected.");
			const content = createProofMessage(request, ctx.cwd);
			const token = randomUUID();
			pending = { request, token };
			try {
				if (request.kind === "ask") {
					// A typed message identifies the exact run in before_agent_start. Ordinary user
					// prompts and transcript replays cannot accidentally enter question mode.
					pi.sendMessage(
						{
							customType: questionType,
							content,
							display: true,
							details: token,
						},
						{ triggerTurn: true },
					);
				} else {
					pi.sendUserMessage(content);
				}
			} catch (error) {
				clear();
				throw error;
			}
			// Pi's send APIs are fire-and-forget. If a start fails asynchronously (or another
			// extension consumes the input), release our reservation without retrying the mark.
			watchdog = setInterval(() => {
				if (pending?.token !== token || !ctx.isIdle()) return;
				clear();
				ctx.ui.notify(
					"Proofmark request did not start a Pi turn. Edit the mark to try again.",
					"warning",
				);
				onIdle();
			}, 2000);
			watchdog.unref();
		},
	};
}
