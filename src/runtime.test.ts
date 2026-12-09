import { beforeEach, describe, expect, expectTypeOf, it } from "vitest";

import { createAsyncMessages, createMessages, getLocale, setLocale } from "./index.js";
import {
	createFluentScope,
	defineAttributeGroup,
	defineLocaleTerm,
	defineMessageWithAttributes,
	defineResource,
	defineTerm,
	type FormatOptions,
} from "./runtime.js";

function createTestEnModule() {
	const scope = createFluentScope();
	const brand = defineTerm("-brand = Fluent Mapper");
	const sharedBrand = defineLocaleTerm({
		en: defineTerm("-shared-brand = Acme EN"),
		ja: defineTerm("-shared-brand = アクメ JA"),
	});
	const titleRes = defineResource("app-title = { -brand } Portal", [brand]);

	return {
		appTitle: scope.defineMessageFromResource("app-title", titleRes),
		welcome: scope.defineMessage<{ readonly name: string | number }>(
			"welcome",
			"welcome = Welcome, { $name }!",
		),
		saveButton: scope.defineMessage("save-button", "save-button = Save"),
		itemCount: scope.defineMessage<{ readonly count: number }>(
			"item-count",
			"item-count = { NUMBER($count) } items",
		),
		updatedAt: scope.defineMessage<{ readonly date: Date | number }>(
			"updated-at",
			'updated-at = Updated { DATETIME($date, year: "numeric") }',
		),
		brandGreeting: scope.defineMessage(
			"brand-greeting",
			"brand-greeting = { -shared-brand }!",
			[sharedBrand],
		),
		loginInput: defineAttributeGroup({
			placeholder: scope.defineMessage(
				"f-attr--login-input--placeholder",
				"f-attr--login-input--placeholder = Enter email",
			),
			ariaLabel: scope.defineMessage(
				"f-attr--login-input--aria-label",
				"f-attr--login-input--aria-label = Email address",
			),
		}),
		searchBox: defineMessageWithAttributes(
			scope.defineMessage("search-box", "search-box = Search"),
			{
				placeholder: scope.defineMessage(
					"f-attr--search-box--placeholder",
					"f-attr--search-box--placeholder = Type a keyword...",
				),
			},
		),
	};
}

function createTestJaModule() {
	const scope = createFluentScope();
	const brand = defineTerm("-brand = Fluent Mapper");
	const sharedBrand = defineLocaleTerm({
		en: defineTerm("-shared-brand = Acme EN"),
		ja: defineTerm("-shared-brand = アクメ JA"),
	});
	const titleRes = defineResource("app-title = { -brand } ポータル", [brand]);

	return {
		appTitle: scope.defineMessageFromResource("app-title", titleRes),
		welcome: scope.defineMessage<{ readonly name: string | number }>(
			"welcome",
			"welcome = ようこそ、{ $name } さん！",
		),
		saveButton: scope.defineMessage("save-button", "save-button = 保存"),
		itemCount: scope.defineMessage<{ readonly count: number }>(
			"item-count",
			"item-count = { NUMBER($count) } 件",
		),
		updatedAt: scope.defineMessage<{ readonly date: Date | number }>(
			"updated-at",
			'updated-at = 更新 { DATETIME($date, year: "numeric") }',
		),
		brandGreeting: scope.defineMessage(
			"brand-greeting",
			"brand-greeting = { -shared-brand }！",
			[sharedBrand],
		),
		loginInput: defineAttributeGroup({
			placeholder: scope.defineMessage(
				"f-attr--login-input--placeholder",
				"f-attr--login-input--placeholder = メールを入力",
			),
			ariaLabel: scope.defineMessage(
				"f-attr--login-input--aria-label",
				"f-attr--login-input--aria-label = メールアドレス",
			),
		}),
		searchBox: defineMessageWithAttributes(
			scope.defineMessage("search-box", "search-box = 検索"),
			{
				placeholder: scope.defineMessage(
					"f-attr--search-box--placeholder",
					"f-attr--search-box--placeholder = キーワード...",
				),
			},
		),
	};
}

describe("Fluent runtime and multi-locale helpers", () => {
	beforeEach(() => {
		setLocale("en");
	});

	it("formats standalone messages, attributes, value+attributes, NUMBER, and DATETIME", () => {
		const mod = createTestEnModule();
		expect(getLocale()).toBe("en");
		expect(mod.appTitle()).toBe("Fluent Mapper Portal");
		expect(mod.saveButton()).toBe("Save");
		expect(mod.welcome({ name: "Alice" })).toBe("Welcome, Alice!");
		expect(mod.itemCount({ count: 1200 })).toBe("1,200 items");
		expect(mod.updatedAt({ date: new Date(Date.UTC(2026, 0, 1)) })).toContain("2026");
		expect(mod.loginInput.placeholder()).toBe("Enter email");
		expect(mod.loginInput.ariaLabel()).toBe("Email address");
		expect(mod.searchBox()).toBe("Search");
		expect(mod.searchBox.placeholder()).toBe("Type a keyword...");
		expect(mod.brandGreeting()).toBe("Acme EN!");
		expect(mod.brandGreeting({ locale: "ja" })).toBe("アクメ JA!");
	});

	it("avoids message ID collisions across independent Fluent scopes", () => {
		const scopeA = createFluentScope();
		const scopeB = createFluentScope();
		const titleA = scopeA.defineMessage("title", "title = Auth");
		const titleB = scopeB.defineMessage("title", "title = Settings");

		expect(titleA()).toBe("Auth");
		expect(titleB()).toBe("Settings");
	});

	it("combines static locale modules with createMessages and respects setLocale / override", () => {
		const en = createTestEnModule();
		const ja = createTestJaModule();
		const t = createMessages({ en, ja });

		expectTypeOf(t.welcome).toEqualTypeOf<
			(args: { readonly name: string | number }, options?: FormatOptions) => string
		>();

		expect(t.welcome({ name: "Alice" })).toBe("Welcome, Alice!");
		expect(t.saveButton()).toBe("Save");
		expect(t.searchBox()).toBe("Search");
		expect(t.searchBox.placeholder()).toBe("Type a keyword...");
		expect(t.loginInput.ariaLabel()).toBe("Email address");

		setLocale("ja");
		expect(t.welcome({ name: "太郎" })).toBe("ようこそ、太郎 さん！");
		expect(t.saveButton()).toBe("保存");
		expect(t.searchBox()).toBe("検索");
		expect(t.searchBox.placeholder()).toBe("キーワード...");
		expect(t.loginInput.ariaLabel()).toBe("メールアドレス");
		expect(t.brandGreeting()).toBe("アクメ JA！");

		// Per-call override
		expect(t.welcome({ name: "Alice" }, { locale: "en" })).toBe("Welcome, Alice!");
		expect(t.saveButton({ locale: "en" })).toBe("Save");
	});

	it("loads and caches code-split locales with createAsyncMessages", async () => {
		let enLoads = 0;
		let jaLoads = 0;
		const loader = createAsyncMessages({
			en: async () => {
				enLoads += 1;
				return createTestEnModule();
			},
			ja: async () => {
				jaLoads += 1;
				return createTestJaModule();
			},
		});

		await loader.preload("ja");
		const tJa = await loader.load("ja");
		const tJaAgain = await loader.load("ja");

		expect(jaLoads).toBe(1);
		expect(enLoads).toBe(0);
		expect(tJa).toBe(tJaAgain);
		// Bound to "ja" even though global locale is still "en"
		expect(getLocale()).toBe("en");
		expect(tJa.welcome({ name: "太郎" })).toBe("ようこそ、太郎 さん！");
		expect(tJa.loginInput.placeholder()).toBe("メールを入力");
		expect(tJa.searchBox()).toBe("検索");
		expect(tJa.searchBox.placeholder()).toBe("キーワード...");
		expect(tJa.brandGreeting()).toBe("アクメ JA！");
	});
});
