import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
	createMessages,
	createAsyncMessages,
	type AsyncLocaleModules,
	type AsyncMessagesLoader,
	type FormatOptions,
} from "./index.js";
import { canonicalLocale } from "./locale-lookup.js";
import { createFluentScope, defineLocaleTerm, defineTerm } from "./runtime.js";

function localized(value: string) {
	return {
		title: (_args?: Record<string, never>, options?: FormatOptions) =>
			`${value}/${options?.locale}`,
	};
}

describe("canonical locale cache", () => {
	it("reuses raw and canonical tags across alternating requests", () => {
		using canonicalize = vi.spyOn(Intl, "getCanonicalLocales");
		for (const locale of ["DE-at", "fr-CA", "de-AT", "fr-CA", "DE-at"]) {
			expect(canonicalLocale(locale)).toBe(locale === "fr-CA" ? "fr-CA" : "de-AT");
		}
		expect(canonicalize).toHaveBeenCalledTimes(2);
	});

	it("does not cache invalid tags", () => {
		using canonicalize = vi.spyOn(Intl, "getCanonicalLocales");
		expect(() => canonicalLocale("en_US")).toThrow(RangeError);
		expect(() => canonicalLocale("en_US")).toThrow(RangeError);
		expect(canonicalize).toHaveBeenCalledTimes(2);
	});

	it("evicts the oldest key after sixteen distinct entries", () => {
		for (let i = 0; i < 16; i++) canonicalLocale(`en-x-${i}`);
		using canonicalize = vi.spyOn(Intl, "getCanonicalLocales");
		canonicalLocale("en-x-0");
		expect(canonicalize).not.toHaveBeenCalled();
		canonicalLocale("en-x-16");
		canonicalLocale("en-x-0");
		expect(canonicalize).toHaveBeenCalledTimes(2);
	});
});

describe("registered locale lookup", () => {
	it("prefers exact matches and accepts only unique subtag extensions", () => {
		const messages = createMessages({
			"en-US": [localized("US")],
			"en-GB": [localized("GB")],
			en: [localized("English")],
			"ZH-hant-tw": [localized("Taiwan")],
			"ja-JP": [localized("Japan")],
			he: [localized("Hebrew")],
		});
		function title(locale: string) {
			return messages.title({}, { locale });
		}
		expect(title("EN")).toBe("English/en");
		expect(title("zh-HANT")).toBe("Taiwan/zh-Hant");
		expect(title("ja")).toBe("Japan/ja");
		expect(title("iw")).toBe("Hebrew/he");
		expect(() => title("en-CA")).toThrow("not registered");
		expect(() => title("fr")).toThrow("not registered");
	});

	it("ignores inherited locales and reports ambiguous, invalid and duplicate registrations", () => {
		const en = localized("English");
		const locales = { "en-GB": [en], "en-US": [en] } as const;
		Object.setPrototypeOf(locales, { fr: [en] });
		const messages = createMessages(locales);
		expect(() => messages.title({}, { locale: "en" })).toThrow("Ambiguous");
		expect(() => messages.title({}, { locale: "fr" })).toThrow("not registered");
		expect(() => createMessages({ en: [en], EN: [en] })).toThrow("Duplicate locale");
		expect(() => createMessages({ en_US: [en] })).toThrow(RangeError);
		expect(() =>
			createAsyncMessages({
				he: () => [Promise.resolve(en)],
				iw: () => [Promise.resolve(en)],
			}),
		).toThrow("Duplicate locale");
		const term = defineTerm("-brand = Brand");
		expect(() => defineLocaleTerm({ ja: term, JA: term })).toThrow("Duplicate locale");
	});

	it("resolves terms independently using the requested formatting locale", () => {
		const scope = createFluentScope();
		const term = defineLocaleTerm({ "en-GB": defineTerm("-brand = Brand") });
		const title = scope.defineMessage("title", "title = { -brand }", [term]);
		const messages = createMessages({ "en-US": [{ title }] });
		expect(messages.title({}, { locale: "en" })).toBe("Brand");
		expect(() => messages.title({}, { locale: "en-US" })).toThrow("not registered");
		const ambiguous = defineLocaleTerm({ "en-US": term, "en-GB": term });
		expect(() =>
			scope.defineMessage("other", "other = { -brand }", [ambiguous])({}, { locale: "en" }),
		).toThrow("Ambiguous");
	});

	it("shares module loads across requests while binding each canonical locale", async () => {
		let loads = 0;
		const ja = localized("Japanese");
		const loader = createAsyncMessages({
			"ja-JP": () => {
				loads++;
				return [Promise.resolve(ja)];
			},
			"zh-Hant-TW": () => [Promise.resolve(localized("Chinese"))],
		});
		await Promise.all([loader.preload("JA"), loader.preload("ja-jp")]);
		const view = await loader.load("ja");
		expectTypeOf(view).toEqualTypeOf<typeof ja>();
		expect(view.title()).toBe("Japanese/ja");
		expect(await loader.load("JA")).toBe(view);
		expect((await loader.load("ja-jp")).title()).toBe("Japanese/ja-JP");
		expect((await loader.load("ZH-Hant")).title()).toBe("Chinese/zh-Hant");
		expect(loads).toBe(1);
	});

	it("rejects invalid requests before loading modules", async () => {
		let loads = 0;
		function load() {
			loads++;
			return [Promise.resolve(localized("unused"))] as const;
		}
		const loader: AsyncMessagesLoader<AsyncLocaleModules> = createAsyncMessages({
			"en-US": load,
			"en-GB": load,
			ja: load,
		});
		for (const locale of ["en", "ja-JP", "fr", "en_US", "constructor"]) {
			await expect(loader.load(locale)).rejects.toThrow();
			await expect(loader.preload(locale)).rejects.toThrow();
		}
		expect(loads).toBe(0);
	});
});
