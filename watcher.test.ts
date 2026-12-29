import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { parseCommentsInFile } from "./core.js";
import type { TrackedRequest } from "./types.js";
import { CommentWatcher } from "./watcher.js";

function setup() {
	const files = new Map<string, string>();
	const sent: TrackedRequest[] = [];
	const errors: unknown[] = [];
	let idle = true;
	const close = vi.fn(async () => {});
	const fs = Object.assign(new EventEmitter(), { close });
	const dispatch = vi.fn((mark: TrackedRequest) => {
		sent.push(mark);
		idle = false;
	});
	const watch = vi.fn(() => fs);
	const read = vi.fn(async (file: string) => files.get(file));
	const watcher = new CommentWatcher({
		root: "/repo",
		watch,
		ignore: () => false,
		read,
		isIdle: () => idle,
		dispatch,
		onError: (error) => errors.push(error),
	});
	watcher.start();
	return {
		files,
		sent,
		errors,
		fs,
		close,
		watch,
		watcher,
		read,
		dispatch,
		busy: () => {
			idle = false;
		},
		settle: async () => {
			idle = true;
			await watcher.wake();
		},
		save: async (text: string, file = "/repo/x.lua") => {
			files.set(file, text);
			fs.emit("change", file);
			await watcher.wake();
		},
	};
}

describe("Proofmark watcher", () => {
	it("ignores initial files, dispatches one request, and does not replay on unrelated saves", async () => {
		const h = setup();
		const file = "/repo/x.lua";
		const source = "-- PMEDIT: first\n-- PMASK: second";
		h.files.set(file, source);
		h.fs.emit("ready");
		await h.watcher.wake();
		expect(h.watch).toHaveBeenCalledWith(
			"/repo",
			expect.objectContaining({ ignoreInitial: true, followSymlinks: false }),
		);
		expect(h.sent).toEqual([]);
		await h.save(source, file);
		expect(h.sent.map((m) => m.text)).toEqual(["first"]);
		expect(h.watcher.pendingCount).toBe(1);
		expect(h.watcher.getPendingRequests(8)).toMatchObject([
			{ text: "second", lineNumber: 2 },
		]);
		await h.settle();
		expect(h.sent.map((m) => m.text)).toEqual(["first", "second"]);
		await h.save("\n\n-- PMEDIT: first\n-- PMASK: second");
		await h.settle();
		expect(h.sent).toHaveLength(2);
	});

	it("accepts saves while busy, cancels demotions, and refreshes notes before dispatch", async () => {
		const h = setup();
		h.busy();
		await h.save("-- PMASK: one\n-- PMEDIT: draft");
		await h.save(
			"-- PMNOTE: fresh\n-- PMASK: one\n-- PMIGNORE:\n-- PMEDIT: draft",
		);
		await h.save("-- PMNOTE: other file\n-- PMASK: another", "/repo/y.lua");
		await h.settle();
		expect(h.sent).toMatchObject([{ text: "one", notes: ["fresh"] }]);
		await h.settle();
		expect(h.sent[1]).toMatchObject({ text: "another", notes: ["other file"] });
		await h.save(
			"-- PMNOTE: fresh\n-- PMASK: one\n-- PMEDIT: draft\n-- PMIGNORE:",
		);
		await h.settle();
		expect(h.sent.map((m) => m.text)).toEqual(["one", "another", "draft"]);
	});

	it("drops stale snapshots before dispatch, but queues replacements on stabilized saves", async () => {
		const h = setup();
		h.busy();
		await h.save("-- PMEDIT: old");
		h.files.set("/repo/x.lua", "-- PMEDIT: new"); // not yet stabilized
		await h.settle();
		expect(h.sent).toHaveLength(0);
		await h.save("-- PMEDIT: new");
		expect(h.sent.map((m) => m.text)).toEqual(["new"]);
	});

	it("previews recognition and queue state without observing a save", async () => {
		const h = setup();
		const path = "/repo/x.lua";
		const text =
			"-- PMASK: first\n-- PMEDIT: second\n-- PMIGNORE:\n-- PMEDIT: draft";
		const marks = await parseCommentsInFile(path, text);
		expect(h.watcher.preview(path, marks)).toEqual([
			"next save",
			"next save",
			"draft",
		]);
		expect(h.watcher.pendingCount).toBe(0);
		await h.save(text);
		expect(h.sent.map((mark) => mark.text)).toEqual(["first"]);
		expect(h.watcher.preview(path, marks)).toEqual([
			"already seen",
			"queued",
			"draft",
		]);
		const promoted = await parseCommentsInFile(
			path,
			text.replace("-- PMIGNORE:\n", ""),
		);
		expect(h.watcher.preview(path, promoted)).toEqual([
			"already seen",
			"queued",
			"next save",
		]);
	});

	it("clears queued requests even during revalidation without forgetting observed marks", async () => {
		const h = setup();
		const source = "-- PMEDIT: running\n-- PMEDIT: pending";
		await h.save(source);
		const started = Promise.withResolvers<void>();
		const unblocked = Promise.withResolvers<string>();
		h.read.mockImplementationOnce(() => {
			started.resolve();
			return unblocked.promise;
		});
		const revalidating = h.settle();
		await started.promise;
		expect(h.watcher.clearPending()).toBe(1);
		unblocked.resolve(source);
		await revalidating;
		await h.save(`\n${source}`);
		expect(h.sent.map((mark) => mark.text)).toEqual(["running"]);
		await h.save(source.replace("pending", "try again"));
		expect(h.sent.map((mark) => mark.text)).toEqual(["running", "try again"]);
	});

	it("drops deleted files and treats a renamed file as a new path", async () => {
		const h = setup();
		h.busy();
		await h.save("-- PMASK: move");
		h.files.delete("/repo/x.lua");
		h.fs.emit("unlink", "/repo/x.lua");
		await h.save("-- PMASK: move", "/repo/y.lua");
		await h.settle();
		expect(h.sent).toMatchObject([{ filePath: "/repo/y.lua", text: "move" }]);
	});

	it("reports a failed dispatch without replaying it and clears the queue on close", async () => {
		const h = setup();
		h.dispatch.mockImplementationOnce(() => {
			throw new Error("dispatch failed");
		});
		await h.save("-- PMEDIT: failed\n-- PMASK: next\n-- PMEDIT: pending");
		expect(h.errors).toHaveLength(1);
		expect(h.sent.map((m) => m.text)).toEqual(["next"]);
		expect(h.watcher.pendingCount).toBe(1);
		await h.watcher.close();
		expect(h.close).toHaveBeenCalledOnce();
		expect(h.watcher.pendingCount).toBe(0);
		await h.settle();
		expect(h.sent).toHaveLength(1);
	});
});
