import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} from "vscode-jsonrpc/node";

export interface LspPosition {
	line: number;
	character: number;
}

export interface LspRange {
	start: LspPosition;
	end: LspPosition;
}

export interface LspLocation {
	uri: string;
	range: LspRange;
}

interface LspMarkupContent {
	kind: string;
	value: string;
}

interface LspHover {
	contents: string | LspMarkupContent | Array<string | { language: string; value: string }>;
}

export interface LspCompletionItem {
	label: string;
	kind?: number;
	detail?: string;
	documentation?: string | LspMarkupContent;
	data?: unknown;
}

interface LspCompletionList {
	isIncomplete: boolean;
	items: LspCompletionItem[];
}

interface LspLocationLink {
	targetUri: string;
	targetSelectionRange: LspRange;
}

type DefinitionResponse = LspLocation | LspLocation[] | LspLocationLink | LspLocationLink[] | null;

type CompletionResponse = LspCompletionItem[] | LspCompletionList | null;

export interface TypeScriptLspClient extends AsyncDisposable {
	openDocument(filePath: string, text: string): Promise<void>;
	changeDocument(filePath: string, version: number, text: string): Promise<void>;
	definition(filePath: string, position: LspPosition): Promise<LspLocation[]>;
	hover(filePath: string, position: LspPosition): Promise<string | null>;
	completion(filePath: string, position: LspPosition): Promise<LspCompletionItem[]>;
	resolveCompletionItem(item: LspCompletionItem): Promise<LspCompletionItem>;
}

function normalizeLocations(result: DefinitionResponse): LspLocation[] {
	if (result === null) {
		return [];
	}
	const entries = Array.isArray(result) ? result : [result];
	return entries.map((entry) =>
		"targetUri" in entry ? { uri: entry.targetUri, range: entry.targetSelectionRange } : entry,
	);
}

function extractHoverText(hover: LspHover | null): string | null {
	if (hover === null) {
		return null;
	}
	const { contents } = hover;
	if (typeof contents === "string") {
		return contents;
	}
	if (Array.isArray(contents)) {
		return contents.map((part) => (typeof part === "string" ? part : part.value)).join("\n\n");
	}
	return contents.value;
}

function normalizeCompletionItems(result: CompletionResponse): LspCompletionItem[] {
	if (result === null) {
		return [];
	}
	return Array.isArray(result) ? result : result.items;
}

export async function startTypeScriptLsp(cwd: string): Promise<TypeScriptLspClient> {
	const tscBin = path.resolve(process.cwd(), "node_modules/typescript/bin/tsc");
	const child = spawn(process.execPath, [tscBin, "--lsp", "-stdio"], {
		cwd,
		stdio: ["pipe", "pipe", "pipe"],
	});

	let stderr = "";
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (chunk: string) => {
		stderr = (stderr + chunk).slice(-4000);
	});

	const connection = createMessageConnection(
		new StreamMessageReader(child.stdout),
		new StreamMessageWriter(child.stdin),
	);

	connection.onRequest("workspace/configuration", (params: { items: unknown[] }) =>
		params.items.map(() => ({})),
	);
	connection.onRequest("client/registerCapability", () => null);
	connection.listen();

	const rootUri = pathToFileURL(cwd).href;
	try {
		await connection.sendRequest("initialize", {
			processId: process.pid,
			rootUri,
			initializationOptions: { runExternalCode: true },
			capabilities: {
				textDocument: {
					definition: { linkSupport: false },
					hover: { contentFormat: ["markdown", "plaintext"] },
					completion: {
						completionItem: {
							documentationFormat: ["markdown", "plaintext"],
						},
					},
				},
				workspace: { configuration: true },
			},
			workspaceFolders: [{ uri: rootUri, name: "consumer" }],
		});
		await connection.sendNotification("initialized", {});
	} catch (error) {
		connection.dispose();
		child.kill();
		if (stderr) {
			throw new Error(`TypeScript LSP initialization failed: ${stderr}`, { cause: error });
		}
		throw error;
	}

	return {
		async openDocument(filePath: string, text: string) {
			await connection.sendNotification("textDocument/didOpen", {
				textDocument: {
					uri: pathToFileURL(filePath).href,
					languageId: "typescript",
					version: 1,
					text,
				},
			});
		},

		async changeDocument(filePath: string, version: number, text: string) {
			await connection.sendNotification("textDocument/didChange", {
				textDocument: {
					uri: pathToFileURL(filePath).href,
					version,
				},
				contentChanges: [{ text }],
			});
		},

		async definition(filePath: string, position: LspPosition) {
			const result = await connection.sendRequest<DefinitionResponse>(
				"textDocument/definition",
				{
					textDocument: { uri: pathToFileURL(filePath).href },
					position,
				},
			);
			return normalizeLocations(result);
		},

		async hover(filePath: string, position: LspPosition) {
			const result = await connection.sendRequest<LspHover | null>("textDocument/hover", {
				textDocument: { uri: pathToFileURL(filePath).href },
				position,
			});
			return extractHoverText(result);
		},

		async completion(filePath: string, position: LspPosition) {
			const result = await connection.sendRequest<CompletionResponse>(
				"textDocument/completion",
				{
					textDocument: { uri: pathToFileURL(filePath).href },
					position,
				},
			);
			return normalizeCompletionItems(result);
		},

		async resolveCompletionItem(item: LspCompletionItem) {
			return connection.sendRequest<LspCompletionItem>("completionItem/resolve", item);
		},

		async [Symbol.asyncDispose]() {
			const exited = once(child, "exit");
			try {
				await connection.sendRequest("shutdown");
				await connection.sendNotification("exit");
			} catch {
				// Ignore transport errors during teardown and terminate child directly below.
			} finally {
				connection.dispose();
				if (child.exitCode === null && child.signalCode === null) {
					child.kill();
				}
				await exited;
			}
		},
	};
}

export function utf16PositionAt(source: string, index: number): LspPosition {
	const prefix = source.slice(0, index);
	const lines = prefix.split("\n");
	const lastLine = lines.at(-1) ?? "";
	return {
		line: lines.length - 1,
		character: lastLine.replace(/\r$/, "").length,
	};
}

export function positionInSource(source: string, snippet: string, offset = 0): LspPosition {
	const index = source.indexOf(snippet);
	if (index < 0) {
		throw new Error(`Snippet not found in source: ${snippet}`);
	}
	if (source.indexOf(snippet, index + 1) >= 0) {
		throw new Error(`Snippet is not unique in source: ${snippet}`);
	}
	return utf16PositionAt(source, index + offset);
}

export function findFtlMessageRange(source: string, messageId: string): LspRange {
	const lines = source.split("\n");
	let match: LspRange | undefined;
	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex]?.replace(/\r$/, "") ?? "";
		const parsed = /^([A-Za-z][A-Za-z0-9_-]*)\s*=/.exec(line);
		if (parsed?.[1] === messageId) {
			if (match !== undefined) {
				throw new Error(`Duplicate FTL message "${messageId}" in source`);
			}
			match = {
				start: { line: lineIndex, character: 0 },
				end: { line: lineIndex, character: messageId.length },
			};
		}
	}
	if (match === undefined) {
		throw new Error(`FTL message "${messageId}" not found in source`);
	}
	return match;
}

export function findFtlAttributeRange(
	source: string,
	messageId: string,
	attributeName: string,
): LspRange {
	const lines = source.split("\n");
	let inTargetMessage = false;
	let match: LspRange | undefined;
	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex]?.replace(/\r$/, "") ?? "";
		const header = /^([A-Za-z-][A-Za-z0-9_-]*)\s*=/.exec(line);
		if (header !== null) {
			inTargetMessage = header[1] === messageId;
			continue;
		}
		if (!inTargetMessage) {
			continue;
		}
		const attr = /^(\s+\.)([A-Za-z][A-Za-z0-9_-]*)\s*=/.exec(line);
		const prefix = attr?.[1];
		if (prefix !== undefined && attr?.[2] === attributeName) {
			if (match !== undefined) {
				throw new Error(
					`Duplicate FTL attribute "${messageId}.${attributeName}" in source`,
				);
			}
			const startChar = prefix.length;
			match = {
				start: { line: lineIndex, character: startChar },
				end: { line: lineIndex, character: startChar + attributeName.length },
			};
		}
	}
	if (match === undefined) {
		throw new Error(`FTL attribute "${messageId}.${attributeName}" not found in source`);
	}
	return match;
}

function maxBacktickRun(text: string): number {
	let max = 0;
	for (const match of text.matchAll(/`+/g)) {
		if (match[0].length > max) {
			max = match[0].length;
		}
	}
	return max;
}

function formatPreview(preview: string): string {
	const run = maxBacktickRun(preview);
	if (preview.includes("\n")) {
		const fence = "`".repeat(Math.max(3, run + 1));
		return `${fence}\n${preview}\n${fence}`;
	}
	const ticks = "`".repeat(run + 1);
	const needsPadding = preview.startsWith("`") || preview.endsWith("`");
	return needsPadding ? `${ticks} ${preview} ${ticks}` : `${ticks}${preview}${ticks}`;
}

export function expectedJsdocBody(preview?: string, comment?: string): string {
	const sections: string[] = [];
	if (preview !== undefined && preview.length > 0) {
		sections.push(formatPreview(preview));
	}
	if (comment !== undefined && comment.length > 0) {
		sections.push(
			comment
				.split("\n")
				.map((line) => `*${line}*`)
				.join("\n"),
		);
	}
	return sections.join("\n\n");
}

export function extractHoverParts(hoverMarkdown: string): {
	signature: string;
	documentation: string;
} {
	const match = /^```typescript\n([\s\S]*?)\n```\n?([\s\S]*)$/.exec(hoverMarkdown);
	const signature = match?.[1];
	const documentation = match?.[2];
	if (signature === undefined || documentation === undefined) {
		throw new Error(`Unexpected hover markdown format:\n${hoverMarkdown}`);
	}
	return { signature, documentation };
}

export function extractCompletionDocumentation(item: LspCompletionItem): string {
	const { documentation } = item;
	if (documentation === undefined) {
		return "";
	}
	return typeof documentation === "string" ? documentation : documentation.value;
}
