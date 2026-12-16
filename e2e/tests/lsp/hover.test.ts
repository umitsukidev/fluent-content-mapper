import { describe, expect, it } from "vitest";

import { expectJsdocBlocks, expectedJsdocBody, useLspFixture } from "./harness.ts";

describe("TypeScript LSP textDocument/hover", () => {
	const lsp = useLspFixture();

	it("shows type info and formatted JSDoc for direct FTL imports and attributes", async () => {
		const title = await lsp.hoverAfter("const directTitle = ");
		expect(title.signature).toContain("=> string");
		expectJsdocBlocks(title.documentation, [
			expectedJsdocBody('{ -brand(variant: "Portal") }', "Application title"),
		]);

		const welcome = await lsp.hoverAfter("const directWelcome = ");
		expect(welcome.signature).toContain("readonly name: string | number");
		expect(welcome.signature).toContain("=> string");
		expectJsdocBlocks(welcome.documentation, [
			expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
		]);

		const count = await lsp.hoverAfter("const directCount = ");
		expect(count.signature).toContain("readonly count: number");
		expectJsdocBlocks(count.documentation, [expectedJsdocBody("{ NUMBER($count) } items")]);

		const updated = await lsp.hoverAfter("const directUpdated = ");
		expect(updated.signature).toContain("readonly date: Date | number");
		expectJsdocBlocks(updated.documentation, [
			expectedJsdocBody("Updated { DATETIME($date) }"),
		]);

		const input = await lsp.hoverAfter("const directInputAttr = ");
		expectJsdocBlocks(input.documentation, [expectedJsdocBody(undefined, "Login form fields")]);

		const placeholder = await lsp.hoverAfter("const directInputAttr = loginInput.");
		expect(placeholder.signature).toContain("=> string");
		expectJsdocBlocks(placeholder.documentation, [expectedJsdocBody("Email")]);

		const search = await lsp.hoverAfter("const directSearch = ");
		expectJsdocBlocks(search.documentation, [expectedJsdocBody("Search", "Search field")]);
	});

	it("shows type info and formatted JSDoc for single-locale createMessages", async () => {
		const close = await lsp.hoverAfter("const singleClose = single.");
		expectJsdocBlocks(close.documentation, [
			expectedJsdocBody("Close", "Close button label\n\\/help"),
		]);

		const welcome = await lsp.hoverAfter("const singleWelcome = single.");
		expect(welcome.signature).toContain("readonly name: string | number");
		expectJsdocBlocks(welcome.documentation, [
			expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
		]);

		const attr = await lsp.hoverAfter("const singleInputAttr = single.loginInput.");
		expectJsdocBlocks(attr.documentation, [expectedJsdocBody("Email")]);
	});

	it("shows type info and formatted JSDoc from all applicable locales for multi-locale createMessages", async () => {
		const welcome = await lsp.hoverAfter("const multiWelcome = t.");
		expect(welcome.signature).toContain("readonly name: string | number");
		expectJsdocBlocks(welcome.documentation, [
			expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
		]);

		const placeholder = await lsp.hoverAfter("const multiInput = t.loginInput.");
		expect(placeholder.signature).toContain("=> string");
		expectJsdocBlocks(placeholder.documentation, [
			expectedJsdocBody("Email"),
			expectedJsdocBody("メール"),
		]);

		const sharedArgs = await lsp.hoverAfter("const multiDiffShared = t.different.");
		expect(sharedArgs.signature).toContain("readonly first: string | number");
		expect(sharedArgs.signature).toContain("readonly second: string | number");
		expectJsdocBlocks(sharedArgs.documentation, [
			expectedJsdocBody("Shared { $first }"),
			expectedJsdocBody("共有 { $second }"),
		]);

		const enOnlyAttr = await lsp.hoverAfter("const multiDiffName = t.different.");
		expect(enOnlyAttr.signature).toContain("string | undefined");
		expectJsdocBlocks(enOnlyAttr.documentation, [expectedJsdocBody("Name")]);

		const jaOnlyAttr = await lsp.hoverAfter("const multiSparseExtra = t.sparse.");
		expect(jaOnlyAttr.signature).toContain("string | undefined");
		expectJsdocBlocks(jaOnlyAttr.documentation, [expectedJsdocBody("追加属性")]);
	});

	it("shows type info and formatted JSDoc for createAsyncMessages", async () => {
		const singleAttr = await lsp.hoverAfter("const asyncSingleAttr = loadedSingle.loginInput.");
		expectJsdocBlocks(singleAttr.documentation, [expectedJsdocBody("Email")]);

		const multiWelcome = await lsp.hoverAfter("const asyncMultiWelcome = loaded.");
		expect(multiWelcome.signature).toContain("readonly name: string | number");
		expectJsdocBlocks(multiWelcome.documentation, [
			expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
		]);

		const multiAttr = await lsp.hoverAfter("const asyncMultiAttr = loaded.loginInput.");
		expectJsdocBlocks(multiAttr.documentation, [expectedJsdocBody("メール")]);
	});

	it("shows both locales in dynamic async message and attribute hovers", async () => {
		const welcome = await lsp.hoverAfter("const dynamicWelcome = dynamic.");
		expectJsdocBlocks(welcome.documentation, [
			expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
		]);

		const shared = await lsp.hoverAfter("const dynamicShared = dynamic.different.");
		expect(shared.signature).toContain("readonly first: string | number");
		expect(shared.signature).toContain("readonly second: string | number");
		expectJsdocBlocks(shared.documentation, [
			expectedJsdocBody("Shared { $first }"),
			expectedJsdocBody("共有 { $second }"),
		]);
	});

	it("shows type info and formatted JSDoc for bindLocale", async () => {
		const boundSingleAttr = await lsp.hoverAfter(
			"const boundSingleAttr = boundSingle.loginInput.",
		);
		expectJsdocBlocks(boundSingleAttr.documentation, [expectedJsdocBody("Email")]);

		const boundMultiWelcome = await lsp.hoverAfter("const boundMultiWelcome = boundMulti.");
		expectJsdocBlocks(boundMultiWelcome.documentation, [
			expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
		]);

		const boundMultiAttr = await lsp.hoverAfter(
			"const boundMultiAttr = boundMulti.loginInput.",
		);
		expectJsdocBlocks(boundMultiAttr.documentation, [
			expectedJsdocBody("Email"),
			expectedJsdocBody("メール"),
		]);
	});
});
