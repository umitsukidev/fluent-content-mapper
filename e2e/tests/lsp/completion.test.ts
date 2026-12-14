import { describe, expect, it } from "vitest";

import {
	expectJsdocBlocks,
	expectedJsdocBody,
	extractCompletionDocumentation,
	useLspFixture,
} from "./harness.ts";

describe("TypeScript LSP textDocument/completion", () => {
	const lsp = useLspFixture();

	it("completes message names, attribute names, and arguments across all usage patterns", async () => {
		const namespaceItems = await lsp.completionAfter("const namespaceWelcome = en.");
		expect(namespaceItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["appTitle", "loginInput", "searchBox", "welcome"]),
		);

		const singleItems = await lsp.completionAfter("const singleClose = single.");
		expect(singleItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["close", "welcome", "loginInput", "searchBox"]),
		);

		const multiItems = await lsp.completionAfter("const multiWelcome = t.");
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

		const directAttrItems = await lsp.completionAfter("const directInputAttr = loginInput.");
		expect(directAttrItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["placeholder", "ariaLabel"]),
		);

		const multiAttrItems = await lsp.completionAfter("const multiInput = t.loginInput.");
		expect(multiAttrItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["placeholder", "ariaLabel"]),
		);

		const boundItems = await lsp.completionAfter("const boundMultiWelcome = boundMulti.");
		expect(boundItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["welcome", "loginInput", "searchBox"]),
		);

		const asyncItems = await lsp.completionAfter("const asyncMultiWelcome = loaded.");
		expect(asyncItems.map((item) => item.label)).toEqual(
			expect.arrayContaining(["close", "welcome", "loginInput", "different"]),
		);

		const directArgItems = await lsp.completionAfter("const directWelcome = welcome({ ");
		expect(directArgItems.map((item) => item.label)).toContain("name");

		await lsp.withEditedEntry(
			(source) =>
				source
					.replace(
						'import { appTitle, itemCount, loginInput, searchBox, updatedAt, welcome } from "./en/messages.ftl";',
						'import {  } from "./en/messages.ftl";',
					)
					.replace(
						'const multiDiffShared = t.different.shared({ first: "one", second: "two" });',
						"const multiDiffShared = t.different.shared({  });",
					),
			async (edited) => {
				const namedImportItems = await lsp.completionAfter("import { ", {
					snippet: 'import {  } from "./en/messages.ftl";',
					source: edited,
				});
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

				const multiArgItems = await lsp.completionAfter(
					"const multiDiffShared = t.different.shared({ ",
					{ source: edited },
				);
				expect(multiArgItems.map((item) => item.label)).toEqual(
					expect.arrayContaining(["first", "second"]),
				);
			},
		);
	});

	it("resolves JSDoc documentation and detail for completion items", async () => {
		const directItems = await lsp.completionAfter("const namespaceWelcome = en.");
		const directWelcomeItem = directItems.find((item) => item.label === "welcome");
		expect(directWelcomeItem).toBeDefined();
		if (directWelcomeItem !== undefined) {
			const resolved = await lsp.client.resolveCompletionItem(directWelcomeItem);
			expect(resolved.detail).toContain("readonly name: string | number");
			expectJsdocBlocks(extractCompletionDocumentation(resolved), [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
			]);
		}

		const multiItems = await lsp.completionAfter("const multiWelcome = t.");
		const multiWelcomeItem = multiItems.find((item) => item.label === "welcome");
		expect(multiWelcomeItem).toBeDefined();
		if (multiWelcomeItem !== undefined) {
			const resolved = await lsp.client.resolveCompletionItem(multiWelcomeItem);
			expect(resolved.detail).toContain("readonly name: string | number");
			expectJsdocBlocks(extractCompletionDocumentation(resolved), [
				expectedJsdocBody("Welcome, { $name }!", "Greeting message"),
				expectedJsdocBody("ようこそ、{ $name } さん！", "挨拶メッセージ"),
			]);
		}

		const multiAttrItems = await lsp.completionAfter("const multiInput = t.loginInput.");
		const multiAttrItem = multiAttrItems.find((item) => item.label === "placeholder");
		expect(multiAttrItem).toBeDefined();
		if (multiAttrItem !== undefined) {
			const resolved = await lsp.client.resolveCompletionItem(multiAttrItem);
			expect(resolved.detail).toContain("=> string");
			expectJsdocBlocks(extractCompletionDocumentation(resolved), [
				expectedJsdocBody("Email"),
				expectedJsdocBody("メール"),
			]);
		}
	});
});
