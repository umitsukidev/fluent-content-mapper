import { AsyncLocalStorage } from "node:async_hooks";

import { beforeEach, describe, expect, expectTypeOf, it } from "vitest";

import {
	bindLocale,
	createAsyncMessages,
	createMessages,
	getLocale,
	setLocale,
	setLocaleResolver,
} from "./index.js";
import {
	createFluentScope,
	defineAttributeGroup,
	defineLocaleTerm,
	defineMessageWithAttributes,
	defineResource,
	defineResourceGroup,
	defineTerm,
	type FormatOptions,
} from "./runtime.js";

function createTestEnModule() {
	const scope = createFluentScope();
	const brand = defineTerm("-brand = Fluent Mapper");
	const sharedBrand = defineLocaleTerm({
		fr: defineTerm("-shared-brand = Example FR"),
		ja: defineTerm("-shared-brand = サンプル JA"),
	});
	const titleRes = defineResource("app-title = { -brand } Portal", [brand]);

	return {
		appTitle: scope.defineMessageFromResource("app-title", titleRes),
		welcome: scope.defineMessageWithArgs<{ readonly name: string | number }>(
			"welcome",
			"welcome = Welcome, { $name }!",
		),
		language: scope.defineMessageWithArgs<{ readonly locale: string | number }>(
			"language",
			"language = Lang: { $locale }",
		),
		saveButton: scope.defineMessage("save-button", "save-button = Save"),
		itemCount: scope.defineMessageWithArgs<{ readonly count: number }>(
			"item-count",
			"item-count = { NUMBER($count) } items",
		),
		updatedAt: scope.defineMessageWithArgs<{ readonly date: Date | number }>(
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
		fr: defineTerm("-shared-brand = Example FR"),
		ja: defineTerm("-shared-brand = サンプル JA"),
	});
	const titleRes = defineResource("app-title = { -brand } ポータル", [brand]);

	return {
		appTitle: scope.defineMessageFromResource("app-title", titleRes),
		welcome: scope.defineMessageWithArgs<{ readonly name: string | number }>(
			"welcome",
			"welcome = ようこそ、{ $name } さん！",
		),
		language: scope.defineMessageWithArgs<{ readonly locale: string | number }>(
			"language",
			"language = 言語：{ $locale }",
		),
		saveButton: scope.defineMessage("save-button", "save-button = 保存"),
		itemCount: scope.defineMessageWithArgs<{ readonly count: number }>(
			"item-count",
			"item-count = { NUMBER($count) } 件",
		),
		updatedAt: scope.defineMessageWithArgs<{ readonly date: Date | number }>(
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
	it("copies enumerable symbol attributes and gives collisions writable configurable descriptors", () => {
		const symbol = Symbol("attribute");
		const hidden = Symbol("hidden");
		const scope = createFluentScope("en");
		const attrs = { name: scope.defineMessage("name", "name = Name"), [symbol]: "symbol" };
		Object.defineProperty(attrs, hidden, { value: "hidden" });
		const message = defineMessageWithAttributes(
			scope.defineMessage("body", "body = Body"),
			attrs,
		);
		expect(message()).toBe("Body");
		expect(message.name()).toBe("Name");
		expect(message[symbol]).toBe("symbol");
		expect(Reflect.has(message, hidden)).toBe(false);
		expect(Object.getOwnPropertyDescriptor(message, "name")).toEqual({
			value: attrs.name,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	});

	beforeEach(() => {
		setLocaleResolver(null);
		setLocale(undefined);
	});

	it("throws when no locale is configured", () => {
		const mod = createTestEnModule();
		const multi = createMessages({ ja: [createTestJaModule()], en: [createTestEnModule()] });

		expect(() => getLocale()).toThrow("Fluent locale is not configured");
		expect(() => mod.saveButton()).toThrow("Fluent locale is not configured");
		expect(() => multi.saveButton()).toThrow("Fluent locale is not configured");
		expect(mod.saveButton({}, { locale: "en" })).toBe("Save");
	});

	it("supports scope defaultLocale and rejects missing locale terms", () => {
		const scope = createFluentScope("ja");
		const greet = scope.defineMessage("greet", "greet = こんにちは");
		expect(greet()).toBe("こんにちは");
		expect(greet({}, { locale: "fr" })).toBe("こんにちは");

		const mod = createTestEnModule();
		expect(mod.brandGreeting({}, { locale: "fr" })).toBe("\u2068Example FR\u2069!");
		expect(() => mod.brandGreeting({}, { locale: "de" })).toThrow("not registered");
	});

	it("disambiguates $locale variable args from FormatOptions", () => {
		const en = createTestEnModule();
		const ja = createTestJaModule();
		const t = createMessages({ ja: [ja], en: [en] });

		setLocale("ja");
		expect(ja.language({ locale: "en" })).toBe("言語：\u2068en\u2069");
		expect(ja.language({ locale: "ja" }, { locale: "en" })).toBe("言語：\u2068ja\u2069");
		expect(t.language({ locale: "en" })).toBe("言語：\u2068en\u2069");
		expect(t.language({ locale: "ja" }, { locale: "en" })).toBe("Lang: \u2068ja\u2069");
	});

	it("formats standalone messages, attributes, value+attributes, NUMBER, and DATETIME", () => {
		setLocale("en");
		const mod = createTestEnModule();
		expect(getLocale()).toBe("en");
		expect(mod.appTitle()).toBe("\u2068Fluent Mapper\u2069 Portal");
		expect(mod.saveButton()).toBe("Save");
		expect(mod.welcome({ name: "Alice" })).toBe("Welcome, \u2068Alice\u2069!");
		expect(mod.itemCount({ count: 1200 })).toBe("\u20681,200\u2069 items");
		expect(mod.updatedAt({ date: new Date(Date.UTC(2026, 0, 1)) })).toContain("2026");
		expect(mod.loginInput.placeholder()).toBe("Enter email");
		expect(mod.loginInput.ariaLabel()).toBe("Email address");
		expect(mod.searchBox()).toBe("Search");
		expect(mod.searchBox.placeholder()).toBe("Type a keyword...");
		expect(() => mod.brandGreeting()).toThrow("not registered");
		expect(mod.brandGreeting({}, { locale: "ja" })).toBe("\u2068サンプル JA\u2069!");
	});

	it("correctly formats direct messages, attributes, and terms across evicted locales", () => {
		const scope = createFluentScope();
		const brand = defineTerm("-brand = Fluent");
		const titleRes = defineResource("app-title = { -brand } App", [brand]);
		const appTitle = scope.defineMessageFromResource("app-title", titleRes);
		const placeholder = scope.defineMessage(
			"f-attr--input--placeholder",
			"f-attr--input--placeholder = Enter value",
		);
		const greet = scope.defineMessageWithArgs<{ readonly name: string }>(
			"greet",
			"greet = Hello, { $name }!",
		);

		const localeTerms = Object.fromEntries(
			Array.from({ length: 100 }, (_, i) => [
				`en-x-t${i}`,
				defineTerm(`-shared-brand = Shared ${i}`),
			]),
		);
		const sharedBrand = defineLocaleTerm(localeTerms);
		const sharedMessage = scope.defineMessage("shared", "shared = { -shared-brand }", [
			sharedBrand,
		]);

		const locales = Array.from({ length: 200 }, (_, i) => `en-x-l${i}`);
		for (const locale of locales) {
			expect(appTitle({}, { locale })).toBe("\u2068Fluent\u2069 App");
			expect(placeholder({}, { locale })).toBe("Enter value");
			expect(greet({ name: locale }, { locale })).toBe(`Hello, \u2068${locale}\u2069!`);
		}

		// Re-format locales that were evicted from the bounded cache.
		for (const locale of locales.slice(0, 10)) {
			expect(appTitle({}, { locale })).toBe("\u2068Fluent\u2069 App");
			expect(placeholder({}, { locale })).toBe("Enter value");
			expect(greet({ name: "Again" }, { locale })).toBe("Hello, \u2068Again\u2069!");
		}

		for (let i = 0; i < 100; i += 1) {
			expect(sharedMessage({}, { locale: `en-x-t${i}` })).toBe(`Shared ${i}`);
		}
		for (let i = 0; i < 10; i += 1) {
			expect(sharedMessage({}, { locale: `en-x-t${i}` })).toBe(`Shared ${i}`);
		}
	});

	it("evicts the least-recently-used FluentBundle when cache capacity is exceeded", () => {
		const scope = createFluentScope();
		const inner = defineResource("hello = Hello");
		const seenBundles = new WeakSet<object>();
		const registrations = new Map<string, number>();
		const tracked = {
			register(bundle: Parameters<typeof inner.register>[0]) {
				inner.register(bundle);
				if (!seenBundles.has(bundle)) {
					seenBundles.add(bundle);
					const locale = bundle.locales[0]!;
					registrations.set(locale, (registrations.get(locale) ?? 0) + 1);
				}
			},
		};
		const hello = scope.defineMessageFromResource("hello", tracked);

		expect(hello({}, { locale: "en" })).toBe("Hello");
		for (let i = 0; i < 63; i += 1) {
			expect(hello({}, { locale: `en-x-l${i}` })).toBe("Hello");
		}
		// Refresh "en" so "en-x-l0" becomes the least-recently-used entry.
		expect(hello({}, { locale: "en" })).toBe("Hello");
		expect(registrations.get("en")).toBe(1);

		// Inserting a 65th locale evicts "en-x-l0", keeping "en" cached.
		expect(hello({}, { locale: "en-x-l63" })).toBe("Hello");

		expect(hello({}, { locale: "en" })).toBe("Hello");
		expect(registrations.get("en")).toBe(1);

		expect(hello({}, { locale: "en-x-l0" })).toBe("Hello");
		expect(registrations.get("en-x-l0")).toBe(2);
	});

	it("preserves SSR request isolation under FluentBundle cache eviction", async () => {
		const storage = new AsyncLocalStorage<string>();
		setLocaleResolver(() => storage.getStore());
		const scope = createFluentScope();
		const label = scope.defineMessageWithArgs<{ readonly value: number }>(
			"label",
			"label = Value: { NUMBER($value) }",
		);

		const results = await Promise.all(
			Array.from({ length: 120 }, (_, i) => {
				const locale = i % 2 === 0 ? `en-x-r${i}` : `fr-x-r${i}`;
				return storage.run(locale, async () => {
					await new Promise((resolve) => setTimeout(resolve, i % 5));
					return { locale: getLocale(), text: label({ value: 1234.5 }) };
				});
			}),
		);

		for (const [i, result] of results.entries()) {
			const expectedLocale = i % 2 === 0 ? `en-x-r${i}` : `fr-x-r${i}`;
			const expected = new Intl.NumberFormat(expectedLocale).format(1234.5);
			expect(result.locale).toBe(expectedLocale);
			expect(result.text).toBe(`Value: \u2068${expected}\u2069`);
		}
	});

	it("avoids message ID collisions across independent Fluent scopes", () => {
		setLocale("en");
		const scopeA = createFluentScope();
		const scopeB = createFluentScope();
		const titleA = scopeA.defineMessage("title", "title = Auth");
		const titleB = scopeB.defineMessage("title", "title = Settings");

		expect(titleA()).toBe("Auth");
		expect(titleB()).toBe("Settings");
	});

	it("combines static locale modules with createMessages and respects setLocale / override", () => {
		setLocale("en");
		const en = createTestEnModule();
		const ja = createTestJaModule();
		const t = createMessages({ en: [en], ja: [ja] });

		expectTypeOf(t.welcome).toEqualTypeOf<
			(args: { readonly name: string | number }, options?: FormatOptions) => string
		>();

		expect(t.welcome({ name: "Alice" })).toBe("Welcome, \u2068Alice\u2069!");
		expect(t.saveButton()).toBe("Save");
		expect(t.searchBox()).toBe("Search");
		expect(t.searchBox.placeholder()).toBe("Type a keyword...");
		expect(t.loginInput.ariaLabel()).toBe("Email address");

		setLocale("ja");
		expect(t.welcome({ name: "太郎" })).toBe("ようこそ、\u2068太郎\u2069 さん！");
		expect(t.saveButton()).toBe("保存");
		expect(t.searchBox()).toBe("検索");
		expect(t.searchBox.placeholder()).toBe("キーワード...");
		expect(t.loginInput.ariaLabel()).toBe("メールアドレス");
		expect(t.brandGreeting()).toBe("\u2068サンプル JA\u2069！");

		// Per-call override
		expect(t.welcome({ name: "Alice" }, { locale: "en" })).toBe("Welcome, \u2068Alice\u2069!");
		expect(t.saveButton({}, { locale: "en" })).toBe("Save");
	});

	it("combines differing attributes and argument requirements in either locale order", () => {
		const enScope = createFluentScope();
		const jaScope = createFluentScope();
		const en = {
			message: defineMessageWithAttributes(
				enScope.defineMessage("value", "value = English"),
				{
					name: enScope.defineMessage("name", "name = Name"),
					shared: enScope.defineMessage("shared", "shared = Shared"),
				},
			),
			group: defineAttributeGroup({ onlyEn: enScope.defineMessage("only", "only = Only") }),
		};
		const ja = {
			message: defineMessageWithAttributes(
				jaScope.defineMessageWithArgs<{ locale: string }>("value", "value = { $locale }"),
				{
					shared: jaScope.defineMessageWithArgs<{ name: string }>(
						"shared",
						"shared = { $name }",
					),
					length: jaScope.defineMessage("length", "length = Length"),
				},
			),
			group: defineAttributeGroup({ onlyJa: jaScope.defineMessage("only", "only = 日本") }),
		};
		const first = createMessages({ en: [en], ja: [ja] });
		const second = createMessages({ ja: [ja], en: [en] });
		for (const t of [first, second]) {
			setLocale("ja");
			expectTypeOf(t.message.name()).toEqualTypeOf<string | undefined>();
			expectTypeOf(t.message.shared({ name: "A" })).toEqualTypeOf<string>();
			expect(t.message({ locale: "variable" })).toBe("variable");
			expect(t.message({ locale: "variable" }, { locale: "en" })).toBe("English");
			expect(t.message.shared({ name: "A" })).toBe("A");
			expect(t.message.name()).toBeUndefined();
			expect(t.group.onlyEn()).toBeUndefined();
			expect(t.group.onlyJa()).toBe("日本");
			setLocaleResolver(() => "en");
			expect(t.message.length()).toBeUndefined();
			expect(t.message.name()).toBe("Name");
			expect(t.group.onlyJa({}, { locale: "ja" })).toBe("日本");
			const bound = bindLocale(t, "ja");
			expect(bound.message({ locale: "bound" })).toBe("bound");
			expect(bound.message.name()).toBeUndefined();
			setLocaleResolver(null);
		}
	});

	it("simplifies combined argument types across locales without losing type semantics", () => {
		const enScope = createFluentScope();
		const jaScope = createFluentScope();
		const en = {
			distinct: enScope.defineMessageWithArgs<{ readonly first: string | number }>(
				"distinct",
				"distinct = { $first }",
			),
			narrowed: enScope.defineMessageWithArgs<{ readonly count: string | number }>(
				"narrowed",
				"narrowed = { $count }",
			),
		};
		const ja = {
			distinct: jaScope.defineMessageWithArgs<{ readonly second: string | number }>(
				"distinct",
				"distinct = { $second }",
			),
			narrowed: jaScope.defineMessageWithArgs<{ readonly count: number }>(
				"narrowed",
				"narrowed = { NUMBER($count) }",
			),
		};
		const t = createMessages({ en: [en], ja: [ja] });

		expectTypeOf(t.distinct).toEqualTypeOf<
			(
				args: { readonly first: string | number; readonly second: string | number },
				options?: FormatOptions,
			) => string
		>();
		expectTypeOf(t.narrowed).toEqualTypeOf<
			(args: { readonly count: number }, options?: FormatOptions) => string
		>();
	});

	it("isolates concurrent SSR requests via setLocaleResolver and bindLocale", async () => {
		const storage = new AsyncLocalStorage<string>();
		setLocaleResolver(() => storage.getStore());

		const t = createMessages({
			ja: [createTestJaModule()],
			en: [createTestEnModule()],
		});

		const [resJa, resEn] = await Promise.all([
			storage.run("ja", async () => {
				await new Promise((resolve) => setTimeout(resolve, 10));
				return `${getLocale()}:${t.welcome({ name: "太郎" })}`;
			}),
			storage.run("en", async () => {
				await new Promise((resolve) => setTimeout(resolve, 5));
				return `${getLocale()}:${t.welcome({ name: "Alice" })}`;
			}),
		]);

		expect(resJa).toBe("ja:ようこそ、\u2068太郎\u2069 さん！");
		expect(resEn).toBe("en:Welcome, \u2068Alice\u2069!");

		setLocaleResolver(null);
		const boundJa = bindLocale(t, "ja");
		expect(boundJa.welcome({ name: "花子" })).toBe("ようこそ、\u2068花子\u2069 さん！");
		expect(boundJa.language({ locale: "en" })).toBe("言語：\u2068en\u2069");
		expect(boundJa.saveButton()).toBe("保存");
	});

	it("keeps dynamic async variables separate from locale overrides", async () => {
		const scope = createFluentScope();
		const term = defineLocaleTerm({
			en: defineTerm("-brand = English"),
			ja: defineTerm("-brand = Japanese"),
		});
		const en = scope.defineMessageWithArgs<{ locale: string }>(
			"english",
			"english = { $locale }",
		);
		const ja = scope.defineMessage("japanese", "japanese = { -brand }", [term]);
		let calls = 0;
		const loader = createAsyncMessages({
			en: () => {
				calls++;
				return [
					Promise.resolve({
						greeting: defineMessageWithAttributes(en, { label: en.bind(undefined) }),
					}),
				];
			},
			ja: () => [
				Promise.resolve({
					greeting: defineMessageWithAttributes(ja, { label: ja.bind(undefined) }),
				}),
			],
		});
		async function read(locale: "en" | "ja") {
			const loaded = await loader.load(locale);
			expect(loaded.greeting({ locale: "en" }, { locale: "ja" })).toBe("Japanese");
			expect(loaded.greeting.label({ locale: "en" }, { locale: "ja" })).toBe("Japanese");
		}
		await read("ja");
		const loaded = await loader.load("ja");
		expect(loaded.greeting(undefined, { locale: "en" })).toBe("English");
		expect(calls).toBe(0);
	});

	it("loads and caches code-split locales with createAsyncMessages", async () => {
		let enLoads = 0;
		let jaLoads = 0;
		async function loadEn() {
			enLoads += 1;
			return createTestEnModule();
		}
		async function loadJa() {
			jaLoads += 1;
			return createTestJaModule();
		}
		const loader = createAsyncMessages({
			en: () => [loadEn()],
			ja: () => [loadJa()],
		});

		await loader.preload("ja");
		const tJa = await loader.load("ja");
		const tJaAgain = await loader.load("ja");

		expect(jaLoads).toBe(1);
		expect(enLoads).toBe(0);
		expect(tJa).toBe(tJaAgain);
		expect(tJa.welcome({ name: "太郎" })).toBe("ようこそ、\u2068太郎\u2069 さん！");
		expect(tJa.loginInput.placeholder()).toBe("メールを入力");
		expect(tJa.searchBox()).toBe("検索");
		expect(tJa.searchBox.placeholder()).toBe("キーワード...");
		expect(tJa.brandGreeting()).toBe("\u2068サンプル JA\u2069！");
	});

	it("retries failed concurrent loads and keeps successful locales cached", async () => {
		let attempts = 0;
		const failure = new Error("load failed");
		const loader = createAsyncMessages({
			en: () => {
				attempts += 1;
				if (attempts === 1) throw failure;
				return [Promise.resolve(createTestEnModule())];
			},
		});
		const first = loader.load("en");
		expect(loader.load("en")).toBe(first);
		const results = await Promise.allSettled([first, loader.load("en")]);
		expect(results).toEqual([
			{ status: "rejected", reason: failure },
			{ status: "rejected", reason: failure },
		]);
		await loader.preload("en");
		const loaded = await loader.load("en");
		expect(await loader.load("en")).toBe(loaded);
		expect(loaded.saveButton()).toBe("Save");
		expect(attempts).toBe(2);
	});

	it("aggregates multiple single-locale modules with createMessages and preserves locale options", () => {
		const defaultScope = createFluentScope("en");
		const commonScope = createFluentScope();
		const common = {
			close: commonScope.defineMessage("close", "close = Close"),
			searchBox: defineMessageWithAttributes(
				commonScope.defineMessage("search-box", "search-box = Search"),
				{
					placeholder: commonScope.defineMessage(
						"f-attr--search-box--placeholder",
						"f-attr--search-box--placeholder = Type a keyword...",
					),
				},
			),
		};
		const home = {
			welcome: defaultScope.defineMessageWithArgs<{ readonly name: string | number }>(
				"welcome",
				"welcome = Welcome, { $name }!",
			),
			loginInput: defineAttributeGroup({
				placeholder: commonScope.defineMessage(
					"f-attr--login-input--placeholder",
					"f-attr--login-input--placeholder = Enter email",
				),
			}),
		};

		const m = createMessages([common, home]);
		expectTypeOf(m.close).toEqualTypeOf<
			(args?: Record<string, never>, options?: FormatOptions) => string
		>();
		expectTypeOf(m.welcome).toEqualTypeOf<
			(args: { readonly name: string | number }, options?: FormatOptions) => string
		>();

		const tuple = [common, home] as const;
		const fromTuple = createMessages(tuple);
		expectTypeOf(fromTuple.close).toEqualTypeOf<
			(args?: Record<string, never>, options?: FormatOptions) => string
		>();
		expect(fromTuple.close({}, { locale: "en" })).toBe("Close");

		// defaultLocale on home.welcome works without setLocale; common.close requires locale
		expect(m.welcome({ name: "Alice" })).toBe("Welcome, \u2068Alice\u2069!");
		expect(() => m.close()).toThrow("Fluent locale is not configured");
		expect(m.close({}, { locale: "en" })).toBe("Close");

		setLocale("en");
		expect(m.close()).toBe("Close");
		expect(m.searchBox()).toBe("Search");
		expect(m.searchBox.placeholder()).toBe("Type a keyword...");
		expect(m.loginInput.placeholder()).toBe("Enter email");

		setLocaleResolver(() => "ja");
		expect(m.close()).toBe("Close");
		const bound = bindLocale(m, "en");
		expect(bound.close()).toBe("Close");
		setLocaleResolver(null);
	});

	it("aggregates multiple modules per locale with differing file splits in createMessages", () => {
		const enCommonScope = createFluentScope();
		const enHomeScope = createFluentScope();
		const jaScope = createFluentScope();

		const enCommon = {
			close: enCommonScope.defineMessage("close", "close = Close"),
		};
		const enHome = {
			welcome: enHomeScope.defineMessageWithArgs<{ readonly name: string | number }>(
				"welcome",
				"welcome = Welcome, { $name }!",
			),
		};
		const jaAll = {
			close: jaScope.defineMessage("close", "close = 閉じる"),
			welcome: jaScope.defineMessageWithArgs<{ readonly name: string | number }>(
				"welcome",
				"welcome = ようこそ、{ $name }さん！",
			),
		};

		const t = createMessages({
			en: [enCommon, enHome],
			ja: [jaAll],
		});

		setLocale("en");
		expect(t.close()).toBe("Close");
		expect(t.welcome({ name: "Alice" })).toBe("Welcome, \u2068Alice\u2069!");
		expect(t.close({}, { locale: "ja" })).toBe("閉じる");
		expect(t.welcome({ name: "太郎" }, { locale: "ja" })).toBe(
			"ようこそ、\u2068太郎\u2069さん！",
		);
	});

	it("throws on duplicate message keys at runtime in single-locale and multi-locale createMessages", () => {
		const scopeA = createFluentScope("en");
		const scopeB = createFluentScope("en");
		const a = { close: scopeA.defineMessage("close", "close = Close") };
		const b = { close: scopeB.defineMessage("close", "close = Exit") };

		const singleModules: readonly [object, object] = [a, b];
		expect(() => createMessages(singleModules)).toThrow(
			'Duplicate Fluent message key "close" across merged modules.',
		);

		const multiLocales: { en: readonly [object, object] } = { en: [a, b] };
		expect(() => createMessages(multiLocales)).toThrow(
			'Duplicate Fluent message key "close" across merged modules.',
		);
	});

	it("loads, caches, retries, and rejects duplicate keys in single-locale and multi-locale createAsyncMessages", async () => {
		const scope = createFluentScope("en");
		let attempts = 0;
		const failure = new Error("async single failed");
		const loader = createAsyncMessages(() => {
			attempts += 1;
			if (attempts === 1) {
				throw failure;
			}
			return [
				Promise.resolve({ close: scope.defineMessage("close", "close = Close") }),
				Promise.resolve({
					welcome: scope.defineMessageWithArgs<{ readonly name: string | number }>(
						"welcome",
						"welcome = Welcome, { $name }!",
					),
				}),
			];
		});

		await expect(loader.load()).rejects.toThrow(failure);
		await loader.preload();
		const m = await loader.load();
		expect(await loader.load()).toBe(m);
		expect(attempts).toBe(2);
		expect(m.close()).toBe("Close");
		expect(m.welcome({ name: "Alice" })).toBe("Welcome, \u2068Alice\u2069!");

		let dupAttempts = 0;
		const dupLoader = createAsyncMessages(() => {
			dupAttempts += 1;
			const mods: readonly [Promise<object>, Promise<object>] = [
				Promise.resolve({ close: scope.defineMessage("close", "close = Close") }),
				Promise.resolve({ close: scope.defineMessage("close", "close = Exit") }),
			];
			return mods;
		});
		await expect(dupLoader.load()).rejects.toThrow(
			'Duplicate Fluent message key "close" across merged modules.',
		);
		// Rejected load is not cached
		await expect(dupLoader.load()).rejects.toThrow(
			'Duplicate Fluent message key "close" across merged modules.',
		);
		expect(dupAttempts).toBe(2);

		const multiLoader = createAsyncMessages({
			en: () => [
				Promise.resolve({ close: scope.defineMessage("close", "close = Close") }),
				Promise.resolve({
					welcome: scope.defineMessageWithArgs<{ readonly name: string }>(
						"welcome",
						"welcome = Hi, { $name }!",
					),
				}),
			],
			ja: () => [
				Promise.resolve({
					close: scope.defineMessage("close", "close = 閉じる"),
					welcome: scope.defineMessageWithArgs<{ readonly name: string }>(
						"welcome",
						"welcome = こんにちは、{ $name }さん！",
					),
				}),
			],
		});
		const jaLoaded = await multiLoader.load("ja");
		expect(jaLoaded.close()).toBe("閉じる");
		expect(jaLoaded.welcome({ name: "太郎" })).toBe("こんにちは、\u2068太郎\u2069さん！");
	});
});

it("registers only the selected locale's resources once per consuming bundle on first use", () => {
	const calls: string[] = [];
	function resource(name: string) {
		return {
			register() {
				calls.push(name);
			},
		};
	}
	const group = defineResourceGroup([resource("common")], {
		"en-US": [resource("en")],
		ja: [resource("ja")],
	});
	const first = createFluentScope("en");
	const second = createFluentScope("en");
	const one = first.defineMessage("one", "one = One", [group]);
	const two = first.defineMessage("two", "two = Two", [group]);
	const other = second.defineMessage("one", "one = Other", [group]);
	expect(calls).toEqual([]);
	expect(one()).toBe("One");
	expect(two()).toBe("Two");
	expect(calls).toEqual(["en", "common"]);
	expect(one({}, { locale: "ja" })).toBe("One");
	expect(other()).toBe("Other");
	expect(calls).toEqual(["en", "common", "ja", "common", "en", "common"]);
});
