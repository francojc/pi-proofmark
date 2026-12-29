import { createRequire } from "node:module";
import { extname } from "node:path";
import type { Node, Parser } from "web-tree-sitter";

export interface NativeComment {
	body: string;
	lineNumber: number;
	column: number;
	standalone: boolean;
}

const require = createRequire(import.meta.url);
const fileLanguages = new Map(
	Object.entries({
		".md": "markdown",
		".markdown": "markdown",
		".qmd": "markdown",
		".rmd": "markdown",
		".html": "html",
		".htm": "html",
		".lua": "lua",
		".bash": "bash",
		".sh": "bash",
		".bats": "bash",
		".r": "r",
		".py": "python",
		".pyw": "python",
		".typ": "typst",
		".ts": "typescript",
		".mts": "typescript",
		".cts": "typescript",
		".tsx": "tsx",
	}),
);
const parsers = new Map<string, Promise<Parser>>();
let runtime: Promise<typeof import("web-tree-sitter")> | undefined;

export function languageFor(
	filePath: string,
	source: string,
): string | undefined {
	const extension = extname(filePath).toLowerCase();
	return (
		fileLanguages.get(extension) ??
		(!extension &&
		/^#![^\r\n]*\/(?:bash\b|env[\t ]+(?:-S[\t ]+)?bash\b)/.test(source)
			? "bash"
			: undefined)
	);
}

function getParser(language: string): Promise<Parser> {
	if (!runtime)
		runtime = import("web-tree-sitter").then(async (api) => {
			await api.Parser.init({
				locateFile: () =>
					require.resolve("web-tree-sitter/web-tree-sitter.wasm"),
			});
			return api;
		});
	let parser = parsers.get(language);
	if (!parser) {
		parser = runtime.then(async ({ Parser, Language }) => {
			const grammar = await Language.load(
				require.resolve(
					`tree-sitter-wasm/${language}/tree-sitter-${language}.wasm`,
				),
			);
			const instance = new Parser();
			instance.setLanguage(grammar);
			return instance;
		});
		parsers.set(language, parser);
	}
	return parser;
}

const lineOpeners: Record<string, string> = {
	bash: "#",
	python: "#",
	r: "#",
	lua: "--",
	typescript: "//",
	tsx: "//",
	typst: "//",
};
const htmlComment = /^<!--((?:(?!-->)[^\r\n])*)-->$/;

function bodyFor(language: string, raw: string): string | undefined {
	if (/[\r\n]/.test(raw)) return;
	if (language === "html" || language === "markdown")
		return htmlComment.exec(raw)?.[1];
	if (language === "lua" && /^--\[=*\[/.test(raw)) {
		const block = /^--\[(=*)\[([\s\S]*?)\]\1\]$/.exec(raw);
		return block?.[2];
	}
	const opener = lineOpeners[language];
	if (opener && raw.startsWith(opener)) return raw.slice(opener.length);
	if (
		["typescript", "tsx", "typst"].includes(language) &&
		raw.startsWith("/*") &&
		raw.endsWith("*/")
	) {
		return raw.slice(2, -2);
	}
}

function hasAncestor(node: Node, types: ReadonlySet<string>): boolean {
	for (let parent = node.parent; parent; parent = parent.parent)
		if (types.has(parent.type)) return true;
	return false;
}

const htmlExcluded = new Set([
	"attribute",
	"quoted_attribute_value",
	"script_element",
	"style_element",
	"raw_text",
]);
const markdownExcluded = new Set([
	"code_span",
	"fenced_code_block",
	"indented_code_block",
	"link_destination",
]);

export async function extractNativeComments(
	filePath: string,
	source: string,
): Promise<NativeComment[]> {
	const language = languageFor(filePath, source);
	if (!language) return [];
	const parser = await getParser(language);
	const html = language === "markdown" ? await getParser("html") : undefined;
	const inline =
		language === "markdown" ? await getParser("markdown_inline") : undefined;
	const positions: { start: number; end: number; body: string }[] = [];
	const tree = parser.parse(source);
	if (!tree) return [];
	const add = (start: number, end: number) => {
		const body = bodyFor(language, source.slice(start, end));
		if (body !== undefined) positions.push({ start, end, body });
	};
	try {
		// Recovery can turn a string or example into a comment. Fail closed on parse errors.
		if (tree.rootNode.hasError) return [];
		if (html && inline) {
			for (const node of tree.rootNode.descendantsOfType([
				"html_block",
				"inline",
			])) {
				if (hasAncestor(node, markdownExcluded)) continue;
				const block = node.type === "html_block";
				const fragment = (block ? html : inline).parse(node.text);
				if (!fragment) continue;
				try {
					if (fragment.rootNode.hasError) continue;
					for (const token of fragment.rootNode.descendantsOfType(
						block ? "comment" : "html_tag",
					)) {
						if (!hasAncestor(token, block ? htmlExcluded : markdownExcluded)) {
							add(
								node.startIndex + token.startIndex,
								node.startIndex + token.endIndex,
							);
						}
					}
				} finally {
					fragment.delete();
				}
			}
		} else {
			for (const node of tree.rootNode.descendantsOfType("comment")) {
				if (language !== "html" || !hasAncestor(node, htmlExcluded))
					add(node.startIndex, node.endIndex);
			}
		}
	} finally {
		tree.delete();
	}
	// Convert offsets in one pass, in source order.
	let lineNumber = 1;
	let lineStart = 0;
	let nextLine = source.indexOf("\n");
	return positions
		.sort((a, b) => a.start - b.start)
		.map(({ start, end, body }) => {
			while (nextLine >= 0 && nextLine < start) {
				lineNumber++;
				lineStart = nextLine + 1;
				nextLine = source.indexOf("\n", lineStart);
			}
			return {
				body,
				lineNumber,
				column: start - lineStart + 1,
				standalone:
					!source.slice(lineStart, start).trim() &&
					!source.slice(end, nextLine < 0 ? source.length : nextLine).trim(),
			};
		});
}
