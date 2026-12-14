import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, expect, inject } from "vitest";

import { fixture } from "../../consumer.ts";
import {
	expectedJsdocBody,
	extractCompletionDocumentation,
	extractHoverParts,
	findFtlAttributeRange,
	findFtlMessageRange,
	positionInSource,
	startTypeScriptLsp,
	type LspCompletionItem,
	type LspLocation,
	type TypeScriptLspClient,
} from "../../lsp.ts";

export interface FtlFile {
	path: string;
	source: string;
}

export interface LspHarness {
	readonly client: TypeScriptLspClient;
	readonly entryPath: string;
	readonly entrySource: string;
	readonly ftl: {
		enCommon: FtlFile;
		jaCommon: FtlFile;
		enMessages: FtlFile;
		jaMessages: FtlFile;
	};
	definitionAfter(prefix: string): Promise<LspLocation[]>;
	hoverAfter(prefix: string): Promise<{ signature: string; documentation: string }>;
	completionAfter(
		prefix: string,
		options?: { snippet?: string; source?: string },
	): Promise<LspCompletionItem[]>;
	withEditedEntry(
		transform: (source: string) => string,
		run: (editedSource: string) => Promise<void>,
	): Promise<void>;
}

export { expectedJsdocBody, extractCompletionDocumentation };

async function readFtl(root: string, relativePath: string): Promise<FtlFile> {
	const filePath = path.join(root, relativePath);
	return { path: filePath, source: await readFile(filePath, "utf8") };
}

export function useLspFixture(): LspHarness {
	let fixtureDir: AsyncDisposable | undefined;
	let client: TypeScriptLspClient | undefined;
	let entryPath = "";
	let entrySource = "";
	let docVersion = 1;
	let ftlFiles: LspHarness["ftl"] | undefined;

	beforeAll(async () => {
		const consumerRoot = inject("consumerRoot");
		const dir = await fixture(consumerRoot, "lsp");
		fixtureDir = dir;
		const root = dir.path;
		entryPath = path.join(root, "entry.ts");

		const [entry, enCommon, jaCommon, enMessages, jaMessages, lspClient] = await Promise.all([
			readFile(entryPath, "utf8"),
			readFtl(root, "en/common.ftl"),
			readFtl(root, "ja/common.ftl"),
			readFtl(root, "en/messages.ftl"),
			readFtl(root, "ja/messages.ftl"),
			startTypeScriptLsp(consumerRoot),
		]);

		entrySource = entry;
		ftlFiles = { enCommon, jaCommon, enMessages, jaMessages };
		client = lspClient;
		await client.openDocument(entryPath, entrySource);
	});

	afterAll(async () => {
		try {
			await client?.[Symbol.asyncDispose]();
		} finally {
			await fixtureDir?.[Symbol.asyncDispose]();
		}
	});

	function requireClient(): TypeScriptLspClient {
		if (client === undefined) {
			throw new Error("LSP client not initialized");
		}
		return client;
	}

	return {
		get client() {
			return requireClient();
		},
		get entryPath() {
			return entryPath;
		},
		get entrySource() {
			return entrySource;
		},
		get ftl() {
			if (ftlFiles === undefined) {
				throw new Error("LSP fixture files not loaded");
			}
			return ftlFiles;
		},
		definitionAfter(prefix: string) {
			return requireClient().definition(
				entryPath,
				positionInSource(entrySource, prefix, prefix.length),
			);
		},
		async hoverAfter(prefix: string) {
			const hoverText = await requireClient().hover(
				entryPath,
				positionInSource(entrySource, prefix, prefix.length),
			);
			expect(hoverText).not.toBeNull();
			return extractHoverParts(hoverText ?? "");
		},
		completionAfter(prefix: string, options?: { snippet?: string; source?: string }) {
			const source = options?.source ?? entrySource;
			const snippet = options?.snippet ?? prefix;
			return requireClient().completion(
				entryPath,
				positionInSource(source, snippet, prefix.length),
			);
		},
		async withEditedEntry(
			transform: (source: string) => string,
			run: (editedSource: string) => Promise<void>,
		) {
			const activeClient = requireClient();
			const editedSource = transform(entrySource);
			await activeClient.changeDocument(entryPath, ++docVersion, editedSource);
			try {
				await run(editedSource);
			} finally {
				await activeClient.changeDocument(entryPath, ++docVersion, entrySource);
			}
		},
	};
}

function locationKey(location: LspLocation): string {
	return `${location.uri}:${location.range.start.line}:${location.range.start.character}-${location.range.end.line}:${location.range.end.character}`;
}

export function expectLocations(actual: LspLocation[], expected: LspLocation[]): void {
	const sortByKey = (items: LspLocation[]) =>
		items.toSorted((left, right) => locationKey(left).localeCompare(locationKey(right)));
	expect(sortByKey(actual)).toEqual(sortByKey(expected));
}

export function expectJsdocBlocks(documentation: string, expectedBodies: string[]): void {
	const trimmed = documentation.replace(/\n$/, "");
	expect(trimmed.endsWith("\n\n---")).toBe(true);
	const bodyText = trimmed.slice(0, -"\n\n---".length);
	const blocks = bodyText.split("\n\n---\n\n");
	expect(blocks.toSorted()).toEqual(expectedBodies.toSorted());
}

export function ftlMessage(file: FtlFile, messageId: string): LspLocation {
	return {
		uri: pathToFileURL(file.path).href,
		range: findFtlMessageRange(file.source, messageId),
	};
}

export function ftlAttribute(file: FtlFile, messageId: string, attributeName: string): LspLocation {
	return {
		uri: pathToFileURL(file.path).href,
		range: findFtlAttributeRange(file.source, messageId, attributeName),
	};
}
