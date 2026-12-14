import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { fixture } from "../../consumer.ts";
import {
	expectedJsdocBody,
	extractCompletionDocumentation,
	extractHoverParts,
	findFtlAttributeRange,
	findFtlMessageRange,
	positionInSource,
	startTypeScriptLsp,
	type LspLocation,
	type TypeScriptLspClient,
} from "../../lsp.ts";

interface LspTestContext {
	entryPath: string;
	entrySource: string;
	enCommonPath: string;
	enCommonSource: string;
	jaCommonPath: string;
	jaCommonSource: string;
	enMessagesPath: string;
	enMessagesSource: string;
	jaMessagesPath: string;
	jaMessagesSource: string;
	client: TypeScriptLspClient;
}

function locationKey(location: LspLocation): string {
	return `${location.uri}:${location.range.start.line}:${location.range.start.character}-${location.range.end.line}:${location.range.end.character}`;
}

function expectLocations(actual: LspLocation[], expected: LspLocation[]): void {
	const sortByKey = (items: LspLocation[]) =>
		items.toSorted((left, right) => locationKey(left).localeCompare(locationKey(right)));
	expect(sortByKey(actual)).toEqual(sortByKey(expected));
}

function expectJsdocBlocks(documentation: string, expectedBodies: string[]): void {
	const trimmed = documentation.replace(/\n$/, "");
	expect(trimmed.endsWith("\n\n---")).toBe(true);
	const bodyText = trimmed.slice(0, -"\n\n---".length);
	const blocks = bodyText.split("\n\n---\n\n");
	expect(blocks.toSorted()).toEqual(expectedBodies.toSorted());
}

function ftlMessage(filePath: string, source: string, messageId: string): LspLocation {
	return {
		uri: pathToFileURL(filePath).href,
		range: findFtlMessageRange(source, messageId),
	};
}

function ftlAttribute(
	filePath: string,
	source: string,
	messageId: string,
	attributeName: string,
): LspLocation {
	return {
		uri: pathToFileURL(filePath).href,
		range: findFtlAttributeRange(source, messageId, attributeName),
	};
}

function requireHover(hoverText: string | null): { signature: string; documentation: string } {
	expect(hoverText).not.toBeNull();
	return extractHoverParts(hoverText ?? "");
}

describe("TypeScript LSP IDE features E2E", () => {
	let fixtureDir: AsyncDisposable | undefined;
	let ctx: LspTestContext;
	let docVersion = 1;

	beforeAll(async () => {
		const consumerRoot = inject("consumerRoot");
		const dir = await fixture(consumerRoot, "lsp");
		fixtureDir = dir;
		const root = dir.path;
		const entryPath = path.join(root, "entry.ts");
		const enCommonPath = path.join(root, "en/common.ftl");
		const jaCommonPath = path.join(root, "ja/common.ftl");
		const enMessagesPath = path.join(root, "en/messages.ftl");
		const jaMessagesPath = path.join(root, "ja/messages.ftl");

		const [
			entrySource,
			enCommonSource,
			jaCommonSource,
			enMessagesSource,
			jaMessagesSource,
			client,
		] = await Promise.all([
			readFile(entryPath, "utf8"),
			readFile(enCommonPath, "utf8"),
			readFile(jaCommonPath, "utf8"),
			readFile(enMessagesPath, "utf8"),
			readFile(jaMessagesPath, "utf8"),
			startTypeScriptLsp(consumerRoot),
		]);

		await client.openDocument(entryPath, entrySource);

		ctx = {
			entryPath,
			entrySource,
			enCommonPath,
			enCommonSource,
			jaCommonPath,
			jaCommonSource,
			enMessagesPath,
			enMessagesSource,
			jaMessagesPath,
			jaMessagesSource,
			client,
		};
	});

	afterAll(async () => {
		try {
			await ctx?.client[Symbol.asyncDispose]();
		} finally {
			await fixtureDir?.[Symbol.asyncDispose]();
		}
	});

	async function definitionAt(snippet: string, offset: number): Promise<LspLocation[]> {
		return ctx.client.definition(
			ctx.entryPath,
			positionInSource(ctx.entrySource, snippet, offset),
		);
	}

	async function hoverAt(
		snippet: string,
		offset: number,
	): Promise<{ signature: string; documentation: string }> {
		const text = await ctx.client.hover(
			ctx.entryPath,
			positionInSource(ctx.entrySource, snippet, offset),
		);
		return requireHover(text);
	}

	describe("textDocument/definition", () => {
		it("maps direct FTL imports and attributes to their FTL declarations", async () => {
			const { enMessagesPath, enMessagesSource } = ctx;

			expectLocations(
				await definitionAt("const directTitle = appTitle()", "const directTitle = ".length),
				[ftlMessage(enMessagesPath, enMessagesSource, "app-title")],
			);
			expectLocations(
				await definitionAt(
					"const directWelcome = welcome(",
					"const directWelcome = ".length,
				),
				[ftlMessage(enMessagesPath, enMessagesSource, "welcome")],
			);
			expectLocations(
				await definitionAt(
					"const directInputAttr = loginInput.",
					"const directInputAttr = ".length,
				),
				[ftlMessage(enMessagesPath, enMessagesSource, "login-input")],
			);
			expectLocations(
				await definitionAt(
					"const directInputAttr = loginInput.placeholder()",
					"const directInputAttr = loginInput.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder")],
			);
			expectLocations(
				await definitionAt(
					"const directInputAria = loginInput.ariaLabel()",
					"const directInputAria = loginInput.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "aria-label")],
			);
			expectLocations(
				await definitionAt(
					"const directSearch = searchBox()",
					"const directSearch = ".length,
				),
				[ftlMessage(enMessagesPath, enMessagesSource, "search-box")],
			);
			expectLocations(
				await definitionAt(
					"const directSearchAttr = searchBox.placeholder()",
					"const directSearchAttr = searchBox.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "search-box", "placeholder")],
			);
		});

		it("maps single-locale createMessages to their FTL declarations", async () => {
			const { enCommonPath, enCommonSource, enMessagesPath, enMessagesSource } = ctx;

			expectLocations(
				await definitionAt(
					"const singleClose = single.close()",
					"const singleClose = single.".length,
				),
				[ftlMessage(enCommonPath, enCommonSource, "close")],
			);
			expectLocations(
				await definitionAt(
					"const singleWelcome = single.welcome(",
					"const singleWelcome = single.".length,
				),
				[ftlMessage(enMessagesPath, enMessagesSource, "welcome")],
			);
			expectLocations(
				await definitionAt(
					"const singleInputAttr = single.loginInput.placeholder()",
					"const singleInputAttr = single.loginInput.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder")],
			);
			expectLocations(
				await definitionAt(
					"const singleSearchAttr = single.searchBox.placeholder()",
					"const singleSearchAttr = single.searchBox.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "search-box", "placeholder")],
			);
		});

		it("maps multi-locale createMessages top-level messages to all locale FTL declarations", async () => {
			const {
				enCommonPath,
				enCommonSource,
				jaCommonPath,
				jaCommonSource,
				enMessagesPath,
				enMessagesSource,
				jaMessagesPath,
				jaMessagesSource,
			} = ctx;

			expectLocations(
				await definitionAt("const multiClose = t.close()", "const multiClose = t.".length),
				[
					ftlMessage(enCommonPath, enCommonSource, "close"),
					ftlMessage(jaCommonPath, jaCommonSource, "close"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiTitle = t.appTitle()",
					"const multiTitle = t.".length,
				),
				[
					ftlMessage(enMessagesPath, enMessagesSource, "app-title"),
					ftlMessage(jaMessagesPath, jaMessagesSource, "app-title"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiWelcome = t.welcome(",
					"const multiWelcome = t.".length,
				),
				[
					ftlMessage(enMessagesPath, enMessagesSource, "welcome"),
					ftlMessage(jaMessagesPath, jaMessagesSource, "welcome"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiInput = t.loginInput.",
					"const multiInput = t.".length,
				),
				[
					ftlMessage(enMessagesPath, enMessagesSource, "login-input"),
					ftlMessage(jaMessagesPath, jaMessagesSource, "login-input"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiSearch = t.searchBox()",
					"const multiSearch = t.".length,
				),
				[
					ftlMessage(enMessagesPath, enMessagesSource, "search-box"),
					ftlMessage(jaMessagesPath, jaMessagesSource, "search-box"),
				],
			);
		});

		it("maps multi-locale createMessages attributes to all applicable locale FTL declarations", async () => {
			const { enMessagesPath, enMessagesSource, jaMessagesPath, jaMessagesSource } = ctx;

			expectLocations(
				await definitionAt(
					"const multiInput = t.loginInput.placeholder()",
					"const multiInput = t.loginInput.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "login-input", "placeholder"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiInputAria = t.loginInput.ariaLabel()",
					"const multiInputAria = t.loginInput.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "aria-label"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "login-input", "aria-label"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiSearchAttr = t.searchBox.placeholder()",
					"const multiSearchAttr = t.searchBox.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "search-box", "placeholder"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "search-box", "placeholder"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiDiffShared = t.different.shared(",
					"const multiDiffShared = t.different.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "different", "shared"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "different", "shared"),
				],
			);
			expectLocations(
				await definitionAt(
					"const multiDiffName = t.different.name()",
					"const multiDiffName = t.different.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "different", "name")],
			);
			expectLocations(
				await definitionAt(
					"const multiSparseExtra = t.sparse.extra()",
					"const multiSparseExtra = t.sparse.".length,
				),
				[ftlAttribute(jaMessagesPath, jaMessagesSource, "sparse", "extra")],
			);
		});

		it("maps createAsyncMessages (single and multi-locale) to their FTL declarations", async () => {
			const {
				enCommonPath,
				enCommonSource,
				jaCommonPath,
				jaCommonSource,
				enMessagesPath,
				enMessagesSource,
				jaMessagesPath,
				jaMessagesSource,
			} = ctx;

			expectLocations(
				await definitionAt(
					"const asyncSingleClose = loadedSingle.close()",
					"const asyncSingleClose = loadedSingle.".length,
				),
				[ftlMessage(enCommonPath, enCommonSource, "close")],
			);
			expectLocations(
				await definitionAt(
					"const asyncSingleAttr = loadedSingle.loginInput.placeholder()",
					"const asyncSingleAttr = loadedSingle.loginInput.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder")],
			);
			expectLocations(
				await definitionAt(
					"const asyncMultiClose = loaded.close()",
					"const asyncMultiClose = loaded.".length,
				),
				[ftlMessage(jaCommonPath, jaCommonSource, "close")],
			);
			expectLocations(
				await definitionAt(
					"const asyncMultiWelcome = loaded.welcome(",
					"const asyncMultiWelcome = loaded.".length,
				),
				[ftlMessage(jaMessagesPath, jaMessagesSource, "welcome")],
			);
			expectLocations(
				await definitionAt(
					"const asyncMultiAttr = loaded.loginInput.placeholder()",
					"const asyncMultiAttr = loaded.loginInput.".length,
				),
				[ftlAttribute(jaMessagesPath, jaMessagesSource, "login-input", "placeholder")],
			);
			expectLocations(
				await definitionAt(
					"const asyncMultiDiffLength = loaded.different.length()",
					"const asyncMultiDiffLength = loaded.different.".length,
				),
				[ftlAttribute(jaMessagesPath, jaMessagesSource, "different", "length")],
			);
		});

		it("maps bindLocale (single-locale and multi-locale top-level) to FTL declarations", async () => {
			const { enMessagesPath, enMessagesSource, jaMessagesPath, jaMessagesSource } = ctx;

			expectLocations(
				await definitionAt(
					"const boundSingleWelcome = boundSingle.welcome(",
					"const boundSingleWelcome = boundSingle.".length,
				),
				[ftlMessage(enMessagesPath, enMessagesSource, "welcome")],
			);
			expectLocations(
				await definitionAt(
					"const boundSingleAttr = boundSingle.loginInput.placeholder()",
					"const boundSingleAttr = boundSingle.loginInput.".length,
				),
				[ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder")],
			);
			expectLocations(
				await definitionAt(
					"const boundMultiWelcome = boundMulti.welcome(",
					"const boundMultiWelcome = boundMulti.".length,
				),
				[
					ftlMessage(enMessagesPath, enMessagesSource, "welcome"),
					ftlMessage(jaMessagesPath, jaMessagesSource, "welcome"),
				],
			);
		});

		it("maps bindLocale over multi-locale attributes to all locale FTL declarations", async () => {
			const { enMessagesPath, enMessagesSource, jaMessagesPath, jaMessagesSource } = ctx;

			expectLocations(
				await definitionAt(
					"const boundMultiAttr = boundMulti.loginInput.placeholder()",
					"const boundMultiAttr = boundMulti.loginInput.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "login-input", "placeholder"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "login-input", "placeholder"),
				],
			);
			expectLocations(
				await definitionAt(
					"const boundMultiSearchAttr = boundMulti.searchBox.placeholder()",
					"const boundMultiSearchAttr = boundMulti.searchBox.".length,
				),
				[
					ftlAttribute(enMessagesPath, enMessagesSource, "search-box", "placeholder"),
					ftlAttribute(jaMessagesPath, jaMessagesSource, "search-box", "placeholder"),
				],
			);
		});
	});

	describe("textDocument/hover", () => {
		it("shows type info and formatted JSDoc for direct FTL imports and attributes", async () => {
			const titleHover = await hoverAt(
				"const directTitle = appTitle()",
				"const directTitle = ".length,
			);
			expect(titleHover.signature).toContain("=> string");
			expectJsdocBlocks(titleHover.documentation, [
				expectedJsdocBody('{ -brand(variant: "Portal") }', "Application title"),
			]);

			const welcomeHover = await hoverAt(
				"const directWelcome = welcome(",
				"const directWelcome = ".length,
			);
			expect(welcomeHover.signature).toContain("readonly name: string | number");
			expect(welcomeHover.signature).toContain("=> string");
			expectJsdocBlocks(welcomeHover.documentation, [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			]);

			const countHover = await hoverAt(
				"const directCount = itemCount(",
				"const directCount = ".length,
			);
			expect(countHover.signature).toContain("readonly count: number");
			expectJsdocBlocks(countHover.documentation, [
				expectedJsdocBody("{ NUMBER($count) } items"),
			]);

			const updatedHover = await hoverAt(
				"const directUpdated = updatedAt(",
				"const directUpdated = ".length,
			);
			expect(updatedHover.signature).toContain("readonly date: Date | number");
			expectJsdocBlocks(updatedHover.documentation, [
				expectedJsdocBody("Updated { DATETIME($date) }"),
			]);

			const inputHover = await hoverAt(
				"const directInputAttr = loginInput.",
				"const directInputAttr = ".length,
			);
			expectJsdocBlocks(inputHover.documentation, [
				expectedJsdocBody(undefined, "Login form fields"),
			]);

			const placeholderHover = await hoverAt(
				"const directInputAttr = loginInput.placeholder()",
				"const directInputAttr = loginInput.".length,
			);
			expect(placeholderHover.signature).toContain("=> string");
			expectJsdocBlocks(placeholderHover.documentation, [expectedJsdocBody("Email")]);

			const searchHover = await hoverAt(
				"const directSearch = searchBox()",
				"const directSearch = ".length,
			);
			expectJsdocBlocks(searchHover.documentation, [
				expectedJsdocBody("Search", "Search field"),
			]);
		});

		it("shows type info and formatted JSDoc for single-locale createMessages", async () => {
			const closeHover = await hoverAt(
				"const singleClose = single.close()",
				"const singleClose = single.".length,
			);
			expectJsdocBlocks(closeHover.documentation, [
				expectedJsdocBody("Close", "Close button label"),
			]);

			const welcomeHover = await hoverAt(
				"const singleWelcome = single.welcome(",
				"const singleWelcome = single.".length,
			);
			expect(welcomeHover.signature).toContain("readonly name: string | number");
			expectJsdocBlocks(welcomeHover.documentation, [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			]);

			const attrHover = await hoverAt(
				"const singleInputAttr = single.loginInput.placeholder()",
				"const singleInputAttr = single.loginInput.".length,
			);
			expectJsdocBlocks(attrHover.documentation, [expectedJsdocBody("Email")]);
		});

		it("shows type info and formatted JSDoc from all applicable locales for multi-locale createMessages", async () => {
			const welcomeHover = await hoverAt(
				"const multiWelcome = t.welcome(",
				"const multiWelcome = t.".length,
			);
			expect(welcomeHover.signature).toContain("readonly name: string | number");
			expectJsdocBlocks(welcomeHover.documentation, [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
				expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
			]);

			const placeholderHover = await hoverAt(
				"const multiInput = t.loginInput.placeholder()",
				"const multiInput = t.loginInput.".length,
			);
			expect(placeholderHover.signature).toContain("=> string");
			expectJsdocBlocks(placeholderHover.documentation, [
				expectedJsdocBody("Email"),
				expectedJsdocBody("メール"),
			]);

			const sharedArgsHover = await hoverAt(
				"const multiDiffShared = t.different.shared(",
				"const multiDiffShared = t.different.".length,
			);
			expect(sharedArgsHover.signature).toContain("readonly first: string | number");
			expect(sharedArgsHover.signature).toContain("readonly second: string | number");
			expectJsdocBlocks(sharedArgsHover.documentation, [
				expectedJsdocBody("Shared { $first }"),
				expectedJsdocBody("共有 { $second }"),
			]);

			const enOnlyAttrHover = await hoverAt(
				"const multiDiffName = t.different.name()",
				"const multiDiffName = t.different.".length,
			);
			expect(enOnlyAttrHover.signature).toContain("string | undefined");
			expectJsdocBlocks(enOnlyAttrHover.documentation, [expectedJsdocBody("Name")]);

			const jaOnlyAttrHover = await hoverAt(
				"const multiSparseExtra = t.sparse.extra()",
				"const multiSparseExtra = t.sparse.".length,
			);
			expect(jaOnlyAttrHover.signature).toContain("string | undefined");
			expectJsdocBlocks(jaOnlyAttrHover.documentation, [expectedJsdocBody("追加属性")]);
		});

		it("shows type info and formatted JSDoc for createAsyncMessages", async () => {
			const singleAttrHover = await hoverAt(
				"const asyncSingleAttr = loadedSingle.loginInput.placeholder()",
				"const asyncSingleAttr = loadedSingle.loginInput.".length,
			);
			expectJsdocBlocks(singleAttrHover.documentation, [expectedJsdocBody("Email")]);

			const multiWelcomeHover = await hoverAt(
				"const asyncMultiWelcome = loaded.welcome(",
				"const asyncMultiWelcome = loaded.".length,
			);
			expect(multiWelcomeHover.signature).toContain("readonly name: string | number");
			expectJsdocBlocks(multiWelcomeHover.documentation, [
				expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
			]);

			const multiAttrHover = await hoverAt(
				"const asyncMultiAttr = loaded.loginInput.placeholder()",
				"const asyncMultiAttr = loaded.loginInput.".length,
			);
			expectJsdocBlocks(multiAttrHover.documentation, [expectedJsdocBody("メール")]);
		});

		it("shows type info and formatted JSDoc for bindLocale", async () => {
			const boundSingleAttrHover = await hoverAt(
				"const boundSingleAttr = boundSingle.loginInput.placeholder()",
				"const boundSingleAttr = boundSingle.loginInput.".length,
			);
			expectJsdocBlocks(boundSingleAttrHover.documentation, [expectedJsdocBody("Email")]);

			const boundMultiWelcomeHover = await hoverAt(
				"const boundMultiWelcome = boundMulti.welcome(",
				"const boundMultiWelcome = boundMulti.".length,
			);
			expectJsdocBlocks(boundMultiWelcomeHover.documentation, [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
				expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
			]);

			const boundMultiAttrHover = await hoverAt(
				"const boundMultiAttr = boundMulti.loginInput.placeholder()",
				"const boundMultiAttr = boundMulti.loginInput.".length,
			);
			expectJsdocBlocks(boundMultiAttrHover.documentation, [
				expectedJsdocBody("Email"),
				expectedJsdocBody("メール"),
			]);
		});
	});

	describe("textDocument/completion", () => {
		it("completes message names, attribute names, and arguments across all usage patterns", async () => {
			const { client, entryPath, entrySource } = ctx;

			const namespaceItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const namespaceWelcome = en.welcome",
					"const namespaceWelcome = en.".length,
				),
			);
			expect(namespaceItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["appTitle", "loginInput", "searchBox", "welcome"]),
			);

			const singleItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const singleClose = single.close()",
					"const singleClose = single.".length,
				),
			);
			expect(singleItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["close", "welcome", "loginInput", "searchBox"]),
			);

			const multiItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const multiWelcome = t.welcome(",
					"const multiWelcome = t.".length,
				),
			);
			expect(multiItems.map((item) => item.label)).toEqual(
				expect.arrayContaining([
					"close",
					"appTitle",
					"welcome",
					"loginInput",
					"searchBox",
					"different",
					"sparse",
				]),
			);

			const directAttrItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const directInputAttr = loginInput.placeholder()",
					"const directInputAttr = loginInput.".length,
				),
			);
			expect(directAttrItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["placeholder", "ariaLabel"]),
			);

			const multiAttrItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const multiInput = t.loginInput.placeholder()",
					"const multiInput = t.loginInput.".length,
				),
			);
			expect(multiAttrItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["placeholder", "ariaLabel"]),
			);

			const boundItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const boundMultiWelcome = boundMulti.welcome(",
					"const boundMultiWelcome = boundMulti.".length,
				),
			);
			expect(boundItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["welcome", "loginInput", "searchBox"]),
			);

			const asyncItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const asyncMultiWelcome = loaded.welcome(",
					"const asyncMultiWelcome = loaded.".length,
				),
			);
			expect(asyncItems.map((item) => item.label)).toEqual(
				expect.arrayContaining(["close", "welcome", "loginInput", "different"]),
			);

			const directArgItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const directWelcome = welcome({ ",
					"const directWelcome = welcome({ ".length,
				),
			);
			expect(directArgItems.map((item) => item.label)).toContain("name");

			const editedSource = entrySource
				.replace(
					'import { appTitle, itemCount, loginInput, searchBox, updatedAt, welcome } from "./en/messages.ftl";',
					'import {  } from "./en/messages.ftl";',
				)
				.replace(
					'const multiDiffShared = t.different.shared({ first: "one", second: "two" });',
					"const multiDiffShared = t.different.shared({  });",
				);
			await client.changeDocument(entryPath, ++docVersion, editedSource);
			try {
				const namedImportItems = await client.completion(
					entryPath,
					positionInSource(
						editedSource,
						'import {  } from "./en/messages.ftl";',
						"import { ".length,
					),
				);
				expect(namedImportItems.map((item) => item.label)).toEqual(
					expect.arrayContaining([
						"appTitle",
						"itemCount",
						"loginInput",
						"searchBox",
						"updatedAt",
						"welcome",
					]),
				);

				const multiArgItems = await client.completion(
					entryPath,
					positionInSource(
						editedSource,
						"const multiDiffShared = t.different.shared({  });",
						"const multiDiffShared = t.different.shared({ ".length,
					),
				);
				expect(multiArgItems.map((item) => item.label)).toEqual(
					expect.arrayContaining(["first", "second"]),
				);
			} finally {
				await client.changeDocument(entryPath, ++docVersion, entrySource);
			}
		});

		it("resolves JSDoc documentation and detail for completion items", async () => {
			const { client, entryPath, entrySource } = ctx;

			const directItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const namespaceWelcome = en.welcome",
					"const namespaceWelcome = en.".length,
				),
			);
			const directWelcomeItem = directItems.find((item) => item.label === "welcome");
			expect(directWelcomeItem).toBeDefined();
			if (directWelcomeItem !== undefined) {
				const resolved = await client.resolveCompletionItem(directWelcomeItem);
				expect(resolved.detail).toContain("readonly name: string | number");
				expectJsdocBlocks(extractCompletionDocumentation(resolved), [
					expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
				]);
			}

			const multiItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const multiWelcome = t.welcome(",
					"const multiWelcome = t.".length,
				),
			);
			const multiWelcomeItem = multiItems.find((item) => item.label === "welcome");
			expect(multiWelcomeItem).toBeDefined();
			if (multiWelcomeItem !== undefined) {
				const resolved = await client.resolveCompletionItem(multiWelcomeItem);
				expect(resolved.detail).toContain("readonly name: string | number");
				expectJsdocBlocks(extractCompletionDocumentation(resolved), [
					expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
					expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
				]);
			}

			const multiAttrItems = await client.completion(
				entryPath,
				positionInSource(
					entrySource,
					"const multiInput = t.loginInput.placeholder()",
					"const multiInput = t.loginInput.".length,
				),
			);
			const multiAttrItem = multiAttrItems.find((item) => item.label === "placeholder");
			expect(multiAttrItem).toBeDefined();
			if (multiAttrItem !== undefined) {
				const resolved = await client.resolveCompletionItem(multiAttrItem);
				expect(resolved.detail).toContain("=> string");
				expectJsdocBlocks(extractCompletionDocumentation(resolved), [
					expectedJsdocBody("Email"),
					expectedJsdocBody("メール"),
				]);
			}
		});
	});
});
