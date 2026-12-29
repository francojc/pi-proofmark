import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { FauxResponseFactory } from "@earendil-works/pi-ai";
import {
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	getCurrentTools,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
	const logPath = process.env.PROOF_SMOKE_LOG;
	if (!logPath) throw new Error("PROOF_SMOKE_LOG is required");
	const record = (entry: unknown) =>
		appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
	const provider = fauxProvider({
		provider: "proof-smoke",
		models: [{ id: "offline" }],
	});
	let ask = false;
	let calls = 0;
	const answer: FauxResponseFactory = async (context) => {
		provider.appendResponses([answer]);
		record({
			event: "provider",
			tools: getCurrentTools(context.messages).map((tool) => tool.name),
		});
		if (ask && calls++ === 0) {
			const gate = process.env.PROOF_SMOKE_GATE;
			if (gate && !existsSync(gate)) {
				const deadline = Date.now() + 10_000;
				while (!existsSync(gate) && Date.now() < deadline) await sleep(20);
			}
			return fauxAssistantMessage(
				[
					fauxToolCall("read", { path: "visible.lua" }),
					fauxToolCall("write", {
						path: "must-not-exist.txt",
						content: "blocked",
					}),
					fauxToolCall("bash", {
						command: "printf blocked > must-not-exist.txt",
					}),
					fauxToolCall("proof_smoke_mutator", {}),
				],
				{ stopReason: "toolUse" },
			);
		}
		return fauxAssistantMessage("Offline smoke response");
	};
	provider.setResponses([answer]);
	pi.registerProvider(provider.provider);
	pi.registerTool({
		name: "proof_smoke_mutator",
		label: "Smoke test mutator",
		description: "Must be blocked for Proofmark questions",
		parameters: Type.Object({}),
		execute: async () => {
			record({ event: "unexpected-mutation" });
			return {
				content: [{ type: "text", text: "unexpected mutation" }],
				details: {},
			};
		},
	});
	pi.on("before_agent_start", (event) => {
		calls = 0;
		ask =
			event.messageType === "custom" &&
			event.message.customType === "pi-proofmark:question";
		record({
			event: "start",
			ask,
			text:
				event.messageType === "custom" ? event.message.content : event.prompt,
		});
	});
	pi.on("tool_execution_end", (event) =>
		record({
			event: "tool",
			tool: event.toolName,
			isError: event.isError,
			result: event.result,
		}),
	);
	pi.on("agent_settled", () =>
		record({ event: "settled", tools: pi.getActiveTools() }),
	);
}
