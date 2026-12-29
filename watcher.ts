import { parseCommentsInFile, reconcileRequests } from "./core.js";
import type { FSWatcherLike, ProofRequest, TrackedRequest } from "./types.js";

export interface WatcherOptions {
	root: string;
	watch: (
		root: string,
		options: {
			ignoreInitial: true;
			followSymlinks: false;
			awaitWriteFinish: { stabilityThreshold: number; pollInterval: number };
			ignored: (path: string) => boolean;
		},
	) => FSWatcherLike;
	ignore: (path: string) => boolean;
	ignoreWatch?: (path: string) => boolean;
	read: (path: string) => Promise<string | undefined>;
	isIdle: () => boolean;
	dispatch: (request: TrackedRequest) => void | Promise<void>;
	onError: (error: unknown) => void;
	onReady?: () => void;
}

export class CommentWatcher {
	private fsWatcher?: FSWatcherLike;
	private snapshots = new Map<string, TrackedRequest[]>();
	private queue = new Map<number, string>();
	private serial = Promise.resolve();
	private nextId = 0;
	private closed = false;

	constructor(private options: WatcherOptions) {}

	start(): void {
		if (this.closed || this.fsWatcher) return;
		this.fsWatcher = this.options.watch(this.options.root, {
			ignoreInitial: true,
			followSymlinks: false,
			awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 50 },
			ignored: this.options.ignoreWatch ?? this.options.ignore,
		});
		this.fsWatcher
			.on("add", (path) => {
				void this.enqueue(() => this.observe(path));
			})
			.on("change", (path) => {
				void this.enqueue(() => this.observe(path));
			})
			.on("unlink", (path) => {
				void this.enqueue(async () => {
					this.snapshots.delete(path);
					this.prune(path, []);
					await this.drain();
				});
			})
			.on("ready", () => {
				if (!this.closed) this.options.onReady?.();
			})
			.on("error", (error) => {
				if (!this.closed) this.options.onError(error);
			});
	}

	get pendingCount(): number {
		return this.queue.size;
	}

	clearPending(): number {
		const count = this.queue.size;
		this.queue.clear();
		return count;
	}

	getPendingRequests(limit: number): TrackedRequest[] {
		const pending: TrackedRequest[] = [];
		for (const [id, path] of this.queue) {
			if (pending.length >= limit) break;
			const request = this.snapshots.get(path)?.find((mark) => mark.id === id);
			if (request) pending.push(request);
		}
		return pending;
	}

	preview(path: string, marks: ProofRequest[]) {
		const { snapshot, newlyEligible } = reconcileRequests(
			this.snapshots.get(path) ?? [],
			marks,
			() => -1,
		);
		const newMarks = new Set(newlyEligible);
		return snapshot.map((mark) => {
			if (!mark.eligible) return "draft";
			if (newMarks.has(mark)) return "next save";
			return this.queue.has(mark.id) ? "queued" : "already seen";
		});
	}

	wake(): Promise<void> {
		return this.enqueue(() => this.drain());
	}

	async close(): Promise<void> {
		this.closed = true;
		this.queue.clear();
		this.snapshots.clear();
		await this.fsWatcher?.close();
	}

	private enqueue(work: () => Promise<void>): Promise<void> {
		this.serial = this.serial
			.then(async () => {
				if (!this.closed) await work();
			})
			.catch((error) => {
				if (!this.closed) this.options.onError(error);
			});
		return this.serial;
	}

	private prune(path: string, snapshot: TrackedRequest[]): void {
		const eligible = new Set(
			snapshot.filter((mark) => mark.eligible).map((mark) => mark.id),
		);
		for (const [id, file] of this.queue)
			if (file === path && !eligible.has(id)) this.queue.delete(id);
	}

	private async readMarks(path: string) {
		if (this.options.ignore(path)) return undefined;
		const source = await this.options.read(path);
		if (source === undefined) return undefined;
		return parseCommentsInFile(path, source);
	}

	private async observe(path: string): Promise<void> {
		const marks = await this.readMarks(path);
		if (this.closed) return;
		if (marks === undefined) {
			this.snapshots.delete(path);
			this.prune(path, []);
		} else {
			const { snapshot, newlyEligible } = reconcileRequests(
				this.snapshots.get(path) ?? [],
				marks,
				() => ++this.nextId,
			);
			if (snapshot.length) this.snapshots.set(path, snapshot);
			else this.snapshots.delete(path);
			this.prune(path, snapshot);
			for (const mark of newlyEligible) this.queue.set(mark.id, path);
		}
		await this.drain();
	}

	private async drain(): Promise<void> {
		for (const [id, path] of this.queue) {
			if (this.closed || !this.options.isIdle()) return;
			let current: TrackedRequest | undefined;
			try {
				const marks = await this.readMarks(path);
				// Do not record unseen marks from a revalidation read. The stabilized save event owns additions.
				if (marks)
					current = reconcileRequests(
						this.snapshots.get(path) ?? [],
						marks,
						() => -1,
					).snapshot.find((mark) => mark.id === id && mark.eligible);
			} catch (error) {
				if (!this.closed) this.options.onError(error);
			}
			if (this.closed || !this.options.isIdle()) return;
			// A command can clear the queue while this request is being revalidated.
			if (!this.queue.delete(id) || !current) continue;
			try {
				await this.options.dispatch(current);
				return;
			} catch (error) {
				if (!this.closed) this.options.onError(error);
			}
		}
	}
}
