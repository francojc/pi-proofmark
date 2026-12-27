import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify, TextDecoder } from "node:util";
import { languageFor } from "./comments.js";

const exec = promisify(execFile);
const maxBytes = 512 * 1024;
const ignoredComponents = new Set([
	".git",
	".jj",
	".pi",
	".agents",
	"node_modules",
	"vendor",
	".venv",
	"venv",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".cache",
	".next",
	"__pycache__",
]);
const decoder = new TextDecoder("utf-8", { fatal: true });

function localPath(root: string, file: string): string | undefined {
	const path = relative(root, resolve(root, file));
	if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) return;
	return path;
}

export async function openProject(cwd: string) {
	const directory = await realpath(cwd);
	let root = directory;
	let isGit = false;
	try {
		const { stdout } = await exec("git", ["rev-parse", "--show-toplevel"], {
			cwd: directory,
		});
		root = await realpath(stdout.trimEnd());
		isGit = true;
	} catch (error) {
		const failure = error as { code?: string | number; stderr?: string };
		if (
			failure.code !== "ENOENT" &&
			!/not a git repository/i.test(failure.stderr ?? "")
		)
			throw error;
	}

	// Prune known ignored files and directories during the initial crawl. check-ignore
	// below also checks current Git rules, including rules added after activation.
	const initialIgnored = new Set<string>();
	if (isGit) {
		const { stdout } = await exec(
			"git",
			[
				"ls-files",
				"--others",
				"--ignored",
				"--exclude-standard",
				"--directory",
				"-z",
			],
			{
				cwd: root,
				maxBuffer: 8 * 1024 * 1024,
			},
		);
		for (const path of stdout.split("\0"))
			if (path) initialIgnored.add(path.replace(/\/$/, ""));
	}

	const hasIgnoredComponent = (path: string) =>
		path.split(sep).some((part) => ignoredComponents.has(part));

	const ignorePath = (file: string): boolean => {
		const path = localPath(root, file);
		return path === undefined || hasIgnoredComponent(path);
	};

	const ignoreWatch = (file: string): boolean => {
		const path = localPath(root, file);
		return (
			path === undefined ||
			hasIgnoredComponent(path) ||
			initialIgnored.has(path.split(sep).join("/"))
		);
	};

	async function read(file: string): Promise<string | undefined> {
		const path = localPath(root, file);
		if (!path || ignorePath(file)) return;
		const absolutePath = resolve(root, path);
		if (!languageFor(absolutePath, "") && extname(absolutePath)) return;
		try {
			if ((await realpath(absolutePath)) !== absolutePath) return; // no symlink components
			if (isGit) {
				try {
					await exec("git", ["check-ignore", "-q", "--", path], { cwd: root });
					return;
				} catch (error) {
					if ((error as { code?: number }).code !== 1) throw error;
				}
			}
			const handle = await open(
				absolutePath,
				constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
			);
			try {
				const stat = await handle.stat();
				if (
					!stat.isFile() ||
					stat.size > maxBytes ||
					(await realpath(absolutePath)) !== absolutePath
				)
					return;
				const current = await lstat(absolutePath);
				if (
					current.dev !== stat.dev ||
					current.ino !== stat.ino ||
					!current.isFile()
				)
					return;
				const buffer = Buffer.allocUnsafe(maxBytes + 1);
				let size = 0;
				while (size < buffer.length) {
					const { bytesRead } = await handle.read(
						buffer,
						size,
						buffer.length - size,
						size,
					);
					if (!bytesRead) break;
					size += bytesRead;
				}
				if (size > maxBytes || buffer.subarray(0, size).includes(0)) return;
				try {
					return decoder.decode(buffer.subarray(0, size));
				} catch {
					return undefined;
				}
			} finally {
				await handle.close();
			}
		} catch (error) {
			if (
				["ENOENT", "ENOTDIR", "ELOOP", "EACCES", "EPERM"].includes(
					(error as { code?: string }).code ?? "",
				)
			)
				return;
			throw error;
		}
	}

	return { root, ignorePath, ignoreWatch, read };
}
