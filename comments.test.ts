import { describe, expect, it } from "vitest";
import { extractNativeComments } from "./comments.js";
import { nativeFixtures } from "./test/fixtures/comments.js";

describe("native comment extraction", () => {
	it.each(nativeFixtures)(
		"parses only real comments in $file",
		async ({ file, source, expected }) => {
			expect(
				(await extractNativeComments(file, source)).map((mark) =>
					mark.body.trim(),
				),
			).toEqual(expected);
		},
	);

	it("tracks UTF-16 positions and distinguishes standalone comments", async () => {
		const source =
			'const x = "🐈"; // PMASK: first\r\n  // PMIGNORE: drafts\r\n';
		expect(await extractNativeComments("demo.ts", source)).toMatchObject([
			{ lineNumber: 1, column: source.indexOf("//") + 1, standalone: false },
			{ lineNumber: 2, column: 3, standalone: true },
		]);
	});
});
