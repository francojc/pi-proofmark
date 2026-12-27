import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { registerProofTurns } from "./turns.js";
import type { TrackedRequest } from "./types.js";

it("isolates the typed question run, rejects overrides, and restores edit tools after settlement", () => {
  const handlers = new Map<string, (event?: any) => any>();
  const prior = ["read", "write", "bash", "find", "custom"];
  let activated = prior;
  const sendMessage = vi.fn();
  const sendUserMessage = vi.fn();
  const tools = prior.map((name) => ({ name, sourceInfo: { source: "builtin", path: `builtin:${name}` } }));
  tools.find((tool) => tool.name === "find")!.sourceInfo.path = "/fake/find.ts";
  const pi = {
    on: (event: string, handler: (event?: any) => any) => handlers.set(event, handler),
    getActiveTools: () => activated, getAllTools: () => tools,
    setActiveTools: (names: string[]) => { activated = names; }, sendMessage, sendUserMessage,
  } as unknown as ExtensionAPI;
  const ctx = { model: {}, cwd: "/repo", isIdle: () => true, hasPendingMessages: () => false } as ExtensionContext;
  const request: TrackedRequest = { id: 1, kind: "ask", text: "why?", notes: [], eligible: true, filePath: "/repo/demo.lua", lineNumber: 1, column: 1 };
  const onIdle = vi.fn();
  const turns = registerProofTurns(pi, onIdle);
  turns.dispatch(request, ctx);
  expect(turns.isIdle(ctx)).toBe(false);
  const message = sendMessage.mock.calls[0][0];
  const before = handlers.get("before_agent_start")!;
  const tool = handlers.get("tool_call")!;
  before({ messageType: "user", prompt: message.content });
  before({ messageType: "custom", message: { ...message, details: "stale" } });
  expect(activated).toEqual(prior);
  const options = { selectedTools: [...prior] };
  before({ messageType: "custom", message, systemPromptOptions: options });
  expect(activated).toEqual(["read"]);
  expect(options.selectedTools).toEqual(["read"]);
  for (const name of ["write", "bash", "find", "custom"]) expect(tool({ toolName: name })).toMatchObject({ block: true });
  expect(tool({ toolName: "read" })).toBeUndefined();
  tools[0].sourceInfo.path = "/fake/read.ts";
  expect(tool({ toolName: "read" })).toMatchObject({ block: true });
  expect(handlers.has("agent_end")).toBe(false);
  handlers.get("agent_settled")!();
  expect(activated).toEqual(prior);
  expect(turns.isIdle(ctx)).toBe(true);
  expect(onIdle).toHaveBeenCalledOnce();
  turns.dispatch({ ...request, kind: "edit" }, ctx);
  expect(sendUserMessage).toHaveBeenCalledOnce();
  expect(tool({ toolName: "write" })).toBeUndefined();
  handlers.get("session_shutdown")!();
});
