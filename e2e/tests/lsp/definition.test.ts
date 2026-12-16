import { describe, it } from "vitest";

import { expectLocations, ftlAttribute, ftlMessage, useLspFixture } from "./harness.ts";

describe("TypeScript LSP textDocument/definition", () => {
	const lsp = useLspFixture();

	it("maps direct FTL imports and attributes to their FTL declarations", async () => {
		const { enMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const directTitle = "), [
			ftlMessage(enMessages, "app-title"),
		]);
		expectLocations(await lsp.definitionAfter("const directWelcome = "), [
			ftlMessage(enMessages, "welcome"),
		]);
		expectLocations(await lsp.definitionAfter("const directInputAttr = "), [
			ftlMessage(enMessages, "login-input"),
		]);
		expectLocations(await lsp.definitionAfter("const directInputAttr = loginInput."), [
			ftlAttribute(enMessages, "login-input", "placeholder"),
		]);
		expectLocations(await lsp.definitionAfter("const directInputAria = loginInput."), [
			ftlAttribute(enMessages, "login-input", "aria-label"),
		]);
		expectLocations(await lsp.definitionAfter("const directSearch = "), [
			ftlMessage(enMessages, "search-box"),
		]);
		expectLocations(await lsp.definitionAfter("const directSearchAttr = searchBox."), [
			ftlAttribute(enMessages, "search-box", "placeholder"),
		]);
	});

	it("maps single-locale createMessages to their FTL declarations", async () => {
		const { enCommon, enMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const singleClose = single."), [
			ftlMessage(enCommon, "close"),
		]);
		expectLocations(await lsp.definitionAfter("const singleWelcome = single."), [
			ftlMessage(enMessages, "welcome"),
		]);
		expectLocations(await lsp.definitionAfter("const singleInputAttr = single.loginInput."), [
			ftlAttribute(enMessages, "login-input", "placeholder"),
		]);
		expectLocations(await lsp.definitionAfter("const singleSearchAttr = single.searchBox."), [
			ftlAttribute(enMessages, "search-box", "placeholder"),
		]);
	});

	it("maps multi-locale createMessages top-level messages to all locale FTL declarations", async () => {
		const { enCommon, jaCommon, enMessages, jaMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const multiClose = t."), [
			ftlMessage(enCommon, "close"),
			ftlMessage(jaCommon, "close"),
		]);
		expectLocations(await lsp.definitionAfter("const multiTitle = t."), [
			ftlMessage(enMessages, "app-title"),
			ftlMessage(jaMessages, "app-title"),
		]);
		expectLocations(await lsp.definitionAfter("const multiWelcome = t."), [
			ftlMessage(enMessages, "welcome"),
			ftlMessage(jaMessages, "welcome"),
		]);
		expectLocations(await lsp.definitionAfter("const multiInput = t."), [
			ftlMessage(enMessages, "login-input"),
			ftlMessage(jaMessages, "login-input"),
		]);
		expectLocations(await lsp.definitionAfter("const multiSearch = t."), [
			ftlMessage(enMessages, "search-box"),
			ftlMessage(jaMessages, "search-box"),
		]);
	});

	it("maps multi-locale createMessages attributes to all applicable locale FTL declarations", async () => {
		const { enMessages, jaMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const multiInput = t.loginInput."), [
			ftlAttribute(enMessages, "login-input", "placeholder"),
			ftlAttribute(jaMessages, "login-input", "placeholder"),
		]);
		expectLocations(await lsp.definitionAfter("const multiInputAria = t.loginInput."), [
			ftlAttribute(enMessages, "login-input", "aria-label"),
			ftlAttribute(jaMessages, "login-input", "aria-label"),
		]);
		expectLocations(await lsp.definitionAfter("const multiSearchAttr = t.searchBox."), [
			ftlAttribute(enMessages, "search-box", "placeholder"),
			ftlAttribute(jaMessages, "search-box", "placeholder"),
		]);
		expectLocations(await lsp.definitionAfter("const multiDiffShared = t.different."), [
			ftlAttribute(enMessages, "different", "shared"),
			ftlAttribute(jaMessages, "different", "shared"),
		]);
		expectLocations(await lsp.definitionAfter("const multiDiffName = t.different."), [
			ftlAttribute(enMessages, "different", "name"),
		]);
		expectLocations(await lsp.definitionAfter("const multiSparseExtra = t.sparse."), [
			ftlAttribute(jaMessages, "sparse", "extra"),
		]);
	});

	it("maps createAsyncMessages (single and multi-locale) to their FTL declarations", async () => {
		const { enCommon, jaCommon, enMessages, jaMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const asyncSingleClose = loadedSingle."), [
			ftlMessage(enCommon, "close"),
		]);
		expectLocations(
			await lsp.definitionAfter("const asyncSingleAttr = loadedSingle.loginInput."),
			[ftlAttribute(enMessages, "login-input", "placeholder")],
		);
		expectLocations(await lsp.definitionAfter("const asyncMultiClose = loaded."), [
			ftlMessage(jaCommon, "close"),
		]);
		expectLocations(await lsp.definitionAfter("const asyncMultiWelcome = loaded."), [
			ftlMessage(jaMessages, "welcome"),
		]);
		expectLocations(await lsp.definitionAfter("const asyncMultiAttr = loaded.loginInput."), [
			ftlAttribute(jaMessages, "login-input", "placeholder"),
		]);
		expectLocations(
			await lsp.definitionAfter("const asyncMultiDiffLength = loaded.different."),
			[ftlAttribute(jaMessages, "different", "length")],
		);
	});

	it("maps dynamic async messages and attributes to both locales", async () => {
		const { enMessages, jaMessages } = lsp.ftl;
		expectLocations(await lsp.definitionAfter("const dynamicWelcome = dynamic."), [
			ftlMessage(enMessages, "welcome"),
			ftlMessage(jaMessages, "welcome"),
		]);
		expectLocations(await lsp.definitionAfter("const dynamicShared = dynamic.different."), [
			ftlAttribute(enMessages, "different", "shared"),
			ftlAttribute(jaMessages, "different", "shared"),
		]);
	});

	it("maps bindLocale (single-locale and multi-locale top-level) to FTL declarations", async () => {
		const { enMessages, jaMessages } = lsp.ftl;

		expectLocations(await lsp.definitionAfter("const boundSingleWelcome = boundSingle."), [
			ftlMessage(enMessages, "welcome"),
		]);
		expectLocations(
			await lsp.definitionAfter("const boundSingleAttr = boundSingle.loginInput."),
			[ftlAttribute(enMessages, "login-input", "placeholder")],
		);
		expectLocations(await lsp.definitionAfter("const boundMultiWelcome = boundMulti."), [
			ftlMessage(enMessages, "welcome"),
			ftlMessage(jaMessages, "welcome"),
		]);
	});

	it("maps bindLocale over multi-locale attributes to all locale FTL declarations", async () => {
		const { enMessages, jaMessages } = lsp.ftl;

		expectLocations(
			await lsp.definitionAfter("const boundMultiAttr = boundMulti.loginInput."),
			[
				ftlAttribute(enMessages, "login-input", "placeholder"),
				ftlAttribute(jaMessages, "login-input", "placeholder"),
			],
		);
		expectLocations(
			await lsp.definitionAfter("const boundMultiSearchAttr = boundMulti.searchBox."),
			[
				ftlAttribute(enMessages, "search-box", "placeholder"),
				ftlAttribute(jaMessages, "search-box", "placeholder"),
			],
		);
	});
});
