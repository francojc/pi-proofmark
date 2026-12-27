import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	createProofMessage,
	parseCommentsInFile,
	reconcileRequests,
} from "./core.js";

const root = process.cwd();
const file = join(root, "example.lua");
const parse = (source: string) => parseCommentsInFile(file, source);

describe("Proofmark cues", () => {
	it("requires uppercase prefix cues, a literal colon, and nonblank content", async () => {
		const source = [
			"-- description PMEDIT: no",
			"-- pmask: no",
			"-- PMEDIT : no",
			"-- PMASK:",
			"-- PM! no",
			"-- AI! no",
			"-- Introducing OpenAI!",
			"-- PMASK: yes",
		].join("\n");
		expect(await parse(source)).toMatchObject([
			{ kind: "ask", text: "yes", lineNumber: 8, eligible: true },
		]);
		expect(await parse(source)).toHaveLength(1);
	});

	it("associates preceding notes only with the next request in the file", async () => {
		expect(
			await parse(
				"-- PMNOTE: one\n-- PMNOTE: two\n-- PMEDIT: edit\n-- PMASK: ask\n",
			),
		).toMatchObject([
			{ kind: "edit", notes: ["one", "two"] },
			{ kind: "ask", notes: [] },
		]);
	});

	it("requires a standalone cutoff and prevents notes below it from leaking", async () => {
		const requests = await parse(
			"local x = 1 -- PMIGNORE: inline\n-- PMASK: first\n-- PMNOTE: orphan\n-- PMIGNORE: drafts\n-- PMNOTE: secret\n-- PMEDIT: draft\n-- PMIGNORE:\n-- PMASK: still draft\n",
		);
		expect(requests).toMatchObject([
			{ text: "first", notes: [], eligible: true },
			{ text: "draft", notes: [], eligible: false },
			{ text: "still draft", notes: [], eligible: false },
		]);
		expect(createProofMessage(requests[0], root)).toContain("example.lua:2:1");
		expect(createProofMessage(requests[0], root)).not.toMatch(
			/secret|orphan|still draft/,
		);
	});
});

describe("saved snapshots", () => {
	it("does not key by position, refreshes notes, preserves duplicate identities and detects promotion", async () => {
		let id = 0;
		const next = () => ++id;
		const before = await parse(
			"-- PMNOTE: old note\n-- PMASK: same\n-- PMIGNORE:\n-- PMASK: same\n",
		);
		const first = reconcileRequests([], before, next);
		expect(first.newlyEligible.map((m) => m.id)).toEqual([1]);
		const after = await parse(
			"\n-- PMNOTE: new note\n-- PMASK: same\n-- PMASK: same\n-- PMIGNORE:\n",
		);
		const second = reconcileRequests(first.snapshot, after, next);
		expect(second.snapshot).toMatchObject([
			{ id: 1, notes: ["new note"], lineNumber: 3 },
			{ id: 2, lineNumber: 4 },
		]);
		expect(second.newlyEligible.map((m) => m.id)).toEqual([2]);
		expect(
			reconcileRequests(second.snapshot, after, next).newlyEligible,
		).toEqual([]);
	});

	it("treats edited text as a replacement", async () => {
		let id = 0;
		const next = () => ++id;
		const first = reconcileRequests([], await parse("-- PMEDIT: old"), next);
		const second = reconcileRequests(
			first.snapshot,
			await parse("-- PMEDIT: new"),
			next,
		);
		expect(second.newlyEligible).toMatchObject([{ id: 2, text: "new" }]);
		expect(second.snapshot).toHaveLength(1);
	});
});
