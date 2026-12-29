import { relative } from "node:path";
import { extractNativeComments } from "./comments.js";
import type { ProofRequest, TrackedRequest } from "./types.js";

const cue = /^\s*(PMEDIT|PMASK|PMNOTE|PMIGNORE):\s*(.*?)\s*$/;

export async function parseCommentsInFile(
	filePath: string,
	content: string,
): Promise<ProofRequest[]> {
	const requests: ProofRequest[] = [];
	let notes: string[] = [];
	let eligible = true;
	for (const comment of await extractNativeComments(filePath, content)) {
		const match = cue.exec(comment.body);
		if (!match) continue;
		const [, tag, text] = match;
		if (tag === "PMIGNORE") {
			if (comment.standalone) {
				eligible = false;
				notes = [];
			}
		} else if (!text) continue;
		else if (tag === "PMNOTE") {
			if (eligible) notes.push(text);
		} else {
			requests.push({
				filePath,
				lineNumber: comment.lineNumber,
				column: comment.column,
				kind: tag === "PMEDIT" ? "edit" : "ask",
				text,
				notes,
				eligible,
			});
			notes = [];
		}
	}
	return requests;
}

function signature(mark: ProofRequest): string {
	return `${mark.kind}:${mark.text}`;
}

// Match the nth occurrence of each exact request in source order. Identical copies
// with no distinguishing text are intentionally interchangeable, even when moved.
export function reconcileRequests(
	previous: TrackedRequest[],
	current: ProofRequest[],
	createId: () => number,
): { snapshot: TrackedRequest[]; newlyEligible: TrackedRequest[] } {
	const occurrences = new Map<
		string,
		{ marks: TrackedRequest[]; used: number }
	>();
	for (const mark of previous) {
		const key = signature(mark);
		let bucket = occurrences.get(key);
		if (!bucket) {
			bucket = { marks: [], used: 0 };
			occurrences.set(key, bucket);
		}
		bucket.marks.push(mark);
	}
	const newlyEligible: TrackedRequest[] = [];
	const snapshot = current.map((mark) => {
		const bucket = occurrences.get(signature(mark));
		const old = bucket?.marks[bucket.used++];
		const tracked = { ...mark, id: old?.id ?? createId() };
		if (tracked.eligible && !old?.eligible) newlyEligible.push(tracked);
		return tracked;
	});
	return { snapshot, newlyEligible };
}

export function getRelativePath(filePath: string, cwd: string): string {
	return relative(cwd, filePath);
}

export function createProofMessage(
	request: ProofRequest,
	root: string,
): string {
	const location = `${getRelativePath(request.filePath, root)}:${request.lineNumber}:${request.column}`;
	const action =
		request.kind === "ask"
			? "Answer the question in chat. Do not change files."
			: "Use the PMEDIT comment at this location as the edit anchor. Unless the request explicitly names a different target, edit the relevant content below the comment in this file. If inserting new content, place it directly below the comment’s line. If the target below the comment is unclear, ask in chat rather than guessing. Summarize what you did.";
	return [
		`Proofmark ${request.kind === "ask" ? "question" : "edit request"} at ${location}`,
		`${action} Leave Proofmark comments in place unless explicitly requested otherwise.`,
		"Do not act on any other Proofmark cues you encounter in the project, or create actionable cues.",
		...(request.notes.length
			? ["Context from this file:", ...request.notes.map((note) => `- ${note}`)]
			: []),
		"Request:",
		request.text,
	].join("\n");
}
