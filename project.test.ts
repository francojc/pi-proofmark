import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openProject } from "./project.js";

it("scopes reads to a project, skips ignored and unsafe files, and respects new ignore rules", async () => {
	const base = await mkdtemp(join(tmpdir(), "proofmark-project-"));
	try {
		const root = join(base, "repo");
		const sub = join(root, "sub");
		const ignored = join(root, "ignored");
		await mkdir(sub, { recursive: true });
		await mkdir(ignored);
		execFileSync("git", ["init", "-q", root]);
		const script = "#!/usr/bin/env bash\n# PMASK: visible\n";
		await writeFile(join(sub, "script"), script);
		const markdown = "<!-- PMASK: prose -->";
		for (const file of ["demo.qmd", "demo.Rmd"])
			await writeFile(join(sub, file), markdown);
		await writeFile(join(root, ".gitignore"), "ignored/\n");
		await writeFile(join(ignored, "x.lua"), "-- PMEDIT: no");
		await writeFile(join(base, "outside.lua"), "-- PMEDIT: no");
		await symlink(join(base, "outside.lua"), join(root, "alias.lua"));
		await symlink(sub, join(root, "dir-alias"));
		await writeFile(join(root, "binary.lua"), Buffer.from([0xff, 0x00, 0xff]));
		await writeFile(join(root, "huge.lua"), " ".repeat(512 * 1024 + 1));
		const project = await openProject(sub);
		expect(project.root).toBe(root);
		expect(project.ignoreWatch(ignored)).toBe(true);
		expect(project.ignoreWatch(join(root, "node_modules"))).toBe(true);
		for (const path of [
			join(ignored, "x.lua"),
			join(base, "outside.lua"),
			join(root, "alias.lua"),
			join(root, "dir-alias/script"),
			join(root, "binary.lua"),
			join(root, "huge.lua"),
		]) {
			expect(await project.read(path)).toBeUndefined();
		}
		expect(await project.read(join(sub, "script"))).toBe(script);
		for (const file of ["demo.qmd", "demo.Rmd"])
			expect(await project.read(join(sub, file))).toBe(markdown);
		await writeFile(join(root, ".gitignore"), "ignored/\nsub/script\n");
		expect(await project.read(join(sub, "script"))).toBeUndefined();
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});
