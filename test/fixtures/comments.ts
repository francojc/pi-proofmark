export const nativeFixtures = [
	{
		file: "demo.md",
		source:
			"<!-- PMNOTE: yes -->\n\nText `<!-- PMEDIT: no -->` <!-- PMASK: yes -->\n\n```html\n<!-- PMEDIT: no -->\n```\n\n    <!-- PMEDIT: no -->\n",
		expected: ["PMNOTE: yes", "PMASK: yes"],
	},
	...["demo.qmd", "demo.Rmd"].map((file) => ({
		file,
		source:
			"---\ntitle: Demo\n---\n\n<!-- PMEDIT: revise prose -->\n\nSome prose.\n\n```{r}\n#| label: demo\n# PMEDIT: ignore code\n<!-- PMEDIT: ignore fenced example -->\n```\n\n<!-- PMASK: ask about prose -->\n",
		expected: ["PMEDIT: revise prose", "PMASK: ask about prose"],
	})),
	{
		file: "demo.html",
		source:
			'<p title="<!-- PMEDIT: no -->">text</p><!-- PMASK: yes -->\n<script>const s = "<!-- PMEDIT: no -->";</script>',
		expected: ["PMASK: yes"],
	},
	{
		file: "demo.lua",
		source: 'local x = "-- PMEDIT: no" -- PMASK: yes\n--[=[ PMNOTE: yes ]=]\n',
		expected: ["PMASK: yes", "PMNOTE: yes"],
	},
	{
		file: "demo.bash",
		source: 'echo "# PMEDIT: no" # PMASK: yes\ncat <<EOF\n# PMEDIT: no\nEOF\n',
		expected: ["PMASK: yes"],
	},
	{
		file: "script",
		source: "#!/usr/bin/env -S bash -eu\n# PMASK: yes\n",
		expected: ["!/usr/bin/env -S bash -eu", "PMASK: yes"],
	},
	{
		file: "demo.r",
		source: 'x <- "# PMEDIT: no" # PMASK: yes\n',
		expected: ["PMASK: yes"],
	},
	{
		file: "demo.py",
		source: 'x = "# PMEDIT: no" # PMASK: yes\n',
		expected: ["PMASK: yes"],
	},
	{
		file: "demo.typ",
		source: '#let x = "// PMEDIT: no" // PMASK: yes\n',
		expected: ["PMASK: yes"],
	},
	{
		file: "demo.ts",
		source: 'const x = "// PMEDIT: no"; // PMASK: yes\n/* PMNOTE: yes */\n',
		expected: ["PMASK: yes", "PMNOTE: yes"],
	},
	{
		file: "demo.tsx",
		source: "const x = <div>// PMEDIT: no</div>; // PMASK: yes\n",
		expected: ["PMASK: yes"],
	},
	{ file: "broken.py", source: 'x = """\n# PMEDIT: no\n', expected: [] },
	{ file: "unknown.txt", source: "# PMEDIT: no\n", expected: [] },
];
