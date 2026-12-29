import { describe, expect, expectTypeOf, it } from "vitest";

import {
	createAsyncMessages,
	createMessages,
	type ConsistentLocales,
	type MappedMessages,
	type MergedMessages,
} from "./messages.js";
import { createFluentScope, type FormatOptions } from "./runtime.js";

type Msg = (args?: Record<string, never>, options?: FormatOptions) => string;

type BuildModules<
	N extends number,
	Acc extends readonly object[] = readonly [],
> = Acc["length"] extends N
	? Acc
	: BuildModules<N, readonly [...Acc, { readonly [K in `m${Acc["length"]}`]: Msg }]>;

type BuildModulePromises<
	N extends number,
	Acc extends readonly Promise<object>[] = readonly [],
> = Acc["length"] extends N
	? Acc
	: BuildModulePromises<
			N,
			readonly [...Acc, Promise<{ readonly [K in `m${Acc["length"]}`]: Msg }>]
		>;

type ManyModules = BuildModules<60>;
type DuplicateTailModules = readonly [...ManyModules, { readonly m0: Msg }];
type DuplicateMiddleModules = readonly [
	...BuildModules<25>,
	{ readonly m0: Msg },
	...BuildModules<35>,
];

type ManyModulePromises = BuildModulePromises<60>;
type DuplicateTailModulePromises = readonly [...ManyModulePromises, Promise<{ readonly m0: Msg }>];

function mergeManySync(modules: ManyModules) {
	return createMessages(modules);
}

function mergeManyMultiLocale(locales: { en: ManyModules; ja: ManyModules }) {
	return createMessages(locales);
}

function createManySingleAsync(loader: () => ManyModulePromises) {
	return createAsyncMessages(loader);
}

function createManyMultiAsync(loaders: {
	en: () => ManyModulePromises;
	ja: () => ManyModulePromises;
}) {
	return createAsyncMessages(loaders);
}

describe("merging many Fluent modules", () => {
	it("preserves MergedMessages edge cases", () => {
		expectTypeOf<MergedMessages<readonly []>>().toEqualTypeOf<Record<never, never>>();
		expectTypeOf<MergedMessages<readonly [{ readonly a: Msg }]>>().toEqualTypeOf<{
			readonly a: Msg;
		}>();
		expectTypeOf<MergedMessages<object[]>>().toEqualTypeOf<Record<never, never>>();
	});

	it("merges 60+ modules without hitting the type instantiation depth limit", () => {
		expectTypeOf<ReturnType<typeof mergeManySync>>().toExtend<{
			readonly m0: Msg;
			readonly m29: Msg;
			readonly m59: Msg;
		}>();

		expectTypeOf<ReturnType<typeof mergeManyMultiLocale>>().toExtend<
			MappedMessages<{ en: MergedMessages<ManyModules>; ja: MergedMessages<ManyModules> }>
		>();

		expectTypeOf<
			Awaited<ReturnType<ReturnType<typeof createManySingleAsync>["load"]>>
		>().toExtend<{
			readonly m0: Msg;
			readonly m59: Msg;
		}>();

		expectTypeOf<
			Awaited<ReturnType<ReturnType<typeof createManyMultiAsync>["load"]>>
		>().toExtend<{
			readonly m0: Msg;
			readonly m59: Msg;
		}>();
	});

	it("still detects duplicate message keys across large module lists", () => {
		expectTypeOf<ManyModules>().toExtend<ConsistentLocales<{ en: ManyModules }>["en"]>();

		expectTypeOf<DuplicateTailModules>().not.toExtend<
			ConsistentLocales<{ en: DuplicateTailModules }>["en"]
		>();
		expectTypeOf<DuplicateMiddleModules>().not.toExtend<
			ConsistentLocales<{ en: DuplicateMiddleModules }>["en"]
		>();
		expectTypeOf<{ en: DuplicateTailModules; ja: ManyModules }>().not.toExtend<
			ConsistentLocales<{ en: DuplicateTailModules; ja: ManyModules }>
		>();
		expectTypeOf<() => DuplicateTailModulePromises>().not.toExtend<
			Parameters<typeof createAsyncMessages<() => DuplicateTailModulePromises>>[0]
		>();
		expectTypeOf<{
			en: () => DuplicateTailModulePromises;
			ja: () => ManyModulePromises;
		}>().not.toExtend<
			Parameters<
				typeof createAsyncMessages<{
					en: () => DuplicateTailModulePromises;
					ja: () => ManyModulePromises;
				}>
			>[0]
		>();
	});

	it("pinpoints colliding modules and preserves unrelated modules across 80+ entries", () => {
		type LargeModules = BuildModules<80>;
		type LargeDuplicateModules = readonly [
			...LargeModules,
			{ readonly m0: Msg; readonly ok: Msg },
		];
		type LargeMatchingJa = readonly [...LargeModules, { readonly ok: Msg }];
		type LargeModulePromises = BuildModulePromises<80>;
		type LargeDuplicateModulePromises = readonly [
			...LargeModulePromises,
			Promise<{ readonly m0: Msg; readonly ok: Msg }>,
		];
		type LargeMatchingJaPromises = readonly [
			...LargeModulePromises,
			Promise<{ readonly ok: Msg }>,
		];
		type DupKeyError<K extends string> = { readonly ["Duplicate Fluent message key"]: K };

		expectTypeOf<LargeModules>().toExtend<Parameters<typeof createMessages<LargeModules>>[0]>();
		expectTypeOf<{ en: LargeModules; ja: LargeModules }>().toExtend<
			Parameters<typeof createMessages<{ en: LargeModules; ja: LargeModules }>>[0]
		>();

		type SingleExpected = Parameters<typeof createMessages<LargeDuplicateModules>>[0];
		expectTypeOf<SingleExpected[1]>().toEqualTypeOf<{ readonly m1: Msg }>();
		expectTypeOf<SingleExpected[40]>().toEqualTypeOf<{ readonly m40: Msg }>();
		expectTypeOf<SingleExpected[79]>().toEqualTypeOf<{ readonly m79: Msg }>();
		expectTypeOf<SingleExpected[0]["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<SingleExpected[80]["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<SingleExpected[80]["ok"]>().toExtend<Msg>();

		type MultiExpected = Parameters<
			typeof createMessages<{ en: LargeDuplicateModules; ja: LargeMatchingJa }>
		>[0];
		expectTypeOf<MultiExpected["en"][1]>().toEqualTypeOf<{ readonly m1: Msg }>();
		expectTypeOf<MultiExpected["en"][0]["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<MultiExpected["en"][80]["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<MultiExpected["en"][80]["ok"]>().toExtend<Msg>();
		expectTypeOf<MultiExpected["ja"][0]>().toEqualTypeOf<{ readonly m0: Msg }>();

		type AsyncSingleExpected = ReturnType<
			Parameters<typeof createAsyncMessages<() => LargeDuplicateModulePromises>>[0]
		>;
		expectTypeOf<AsyncSingleExpected[1]>().toEqualTypeOf<Promise<{ readonly m1: Msg }>>();
		expectTypeOf<Awaited<AsyncSingleExpected[0]>["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<Awaited<AsyncSingleExpected[80]>["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<Awaited<AsyncSingleExpected[80]>["ok"]>().toExtend<Msg>();

		type AsyncMultiExpected = ReturnType<
			Parameters<
				typeof createAsyncMessages<{
					en: () => LargeDuplicateModulePromises;
					ja: () => LargeMatchingJaPromises;
				}>
			>[0]["en"]
		>;
		expectTypeOf<AsyncMultiExpected[1]>().toEqualTypeOf<Promise<{ readonly m1: Msg }>>();
		expectTypeOf<Awaited<AsyncMultiExpected[0]>["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<Awaited<AsyncMultiExpected[80]>["m0"]>().toExtend<DupKeyError<"m0">>();
		expectTypeOf<Awaited<AsyncMultiExpected[80]>["ok"]>().toExtend<Msg>();
	});

	it("merges 60 modules at runtime", () => {
		const scope = createFluentScope("en");
		const modules = Array.from({ length: 60 }, (_, index) => ({
			[`m${index}`]: scope.defineMessage(`m${index}`, `m${index} = Value ${index}`),
		})) as unknown as ManyModules;

		const merged = mergeManySync(modules);
		expect(merged.m0()).toBe("Value 0");
		expect(merged.m59()).toBe("Value 59");
	});
});
