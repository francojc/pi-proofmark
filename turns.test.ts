import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { registerProofTurns } from "./turns.js";
import type { TrackedRequest } from "./types.js";

it("isolates the typed question run, rejects overrides, and restores edit tools after settlement", () => {
	type Handler = (event?: unknown) => unknown;
	const handlers = new Map<string, Handler>();
	function handlerFor(event: string): Handler {
		const handler = handlers.get(event);
		if (!handler) throw new Error(`Missing handler: ${event}`);
		return handler;
	}
	const prior = ["read", "write", "bash", "find", "custom"];
	let activated = prior;
	const sendMessage = vi.fn();
	const sendUserMessage = vi.fn();
	const tools = prior.map((name) => ({
		name,
		sourceInfo: {
			source: "builtin",
			path: name === "find" ? "/fake/find.ts" : `builtin:${name}`,
		},
	}));
	const pi = {
		on: (event: string, handler: Handler) => handlers.set(event, handler),
		getActiveTools: () => activated,
		getAllTools: () => tools,
		setActiveTools: (names: string[]) => {
			activated = names;
		},
		sendMessage,
		sendUserMessage,
	} as unknown as ExtensionAPI;
	const ctx = {
		model: {},
		cwd: "/repo",
		isIdle: () => true,
		hasPendingMessages: () => false,
	} as ExtensionContext;
	const request: TrackedRequest = {
		id: 1,
		kind: "ask",
		text: "why?",
		notes: [],
		eligible: true,
		filePath: "/repo/demo.lua",
		lineNumber: 1,
		column: 1,
	};
	const onIdle = vi.fn();
	const turns = registerProofTurns(pi, onIdle);
	turns.dispatch(request, ctx);
	expect(turns.isIdle(ctx)).toBe(false);
	expect(turns.currentRequest).toBe(request);
	expect(turns.currentRequest).toBe(request);
	const message = sendMessage.mock.calls[0][0];
	const before = handlerFor("before_agent_start");
	const tool = handlerFor("tool_call");
	before({ messageType: "user", prompt: message.content });
	before({ messageType: "custom", message: { ...message, details: "stale" } });
	expect(activated).toEqual(prior);
	const options = { selectedTools: [...prior] };
	before({ messageType: "custom", message, systemPromptOptions: options });
	expect(activated).toEqual(["read"]);
	expect(options.selectedTools).toEqual(["read"]);
	for (const name of ["write", "bash", "find", "custom"])
		expect(tool({ toolName: name })).toMatchObject({ block: true });
	expect(tool({ toolName: "read" })).toBeUndefined();
	tools[0].sourceInfo.path = "/fake/read.ts";
	expect(tool({ toolName: "read" })).toMatchObject({ block: true });
	expect(handlers.has("agent_end")).toBe(false);
	handlerFor("agent_settled")();
	expect(activated).toEqual(prior);
	expect(turns.isIdle(ctx)).toBe(true);
	expect(turns.currentRequest).toBeUndefined();
	expect(turns.currentRequest).toBeUndefined();
	expect(onIdle).toHaveBeenCalledOnce();
	turns.dispatch({ ...request, kind: "edit" }, ctx);
	expect(sendUserMessage).toHaveBeenCalledOnce();
	expect(tool({ toolName: "write" })).toBeUndefined();
	handlerFor("session_shutdown")();
});
