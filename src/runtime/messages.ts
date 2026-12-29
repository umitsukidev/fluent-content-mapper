import {
	canonicalLocale,
	createLocaleLookup,
	type IsUnion,
	type RegisteredLocale,
	type ValidLocale,
} from "./locale-lookup.js";
import { getExplicitLocale } from "./locale.js";
import { defineMessageWithAttributes, type FluentVariable, type FormatOptions } from "./runtime.js";

type UnionKeys<T> = T extends unknown ? keyof T : never;

type EntryAt<T, K extends PropertyKey> = T extends unknown
	? K extends keyof T
		? T[K]
		: never
	: never;

type IsCallable<T> = T extends (...args: never[]) => string ? true : false;

type EmptyMessages = Record<never, never>;

type MergedMessagesAcc<
	TModules extends readonly object[],
	TAcc extends object,
> = TModules extends readonly [infer Head extends object, ...infer Tail extends readonly object[]]
	? MergedMessagesAcc<Tail, TAcc & Head>
	: TAcc;

export type MergedMessages<TModules extends readonly object[]> = TModules extends readonly [
	infer Head extends object,
	...infer Tail extends readonly object[],
]
	? MergedMessagesAcc<Tail, Head>
	: EmptyMessages;

type ModuleKeys<T> = Extract<UnionKeys<T>, string>;

type DuplicateKeysOf<
	TModules extends readonly object[],
	TSeen extends string = never,
	TDup extends string = never,
> = number extends TModules["length"]
	? never
	: TModules extends readonly []
		? TDup
		: TModules extends readonly [
					infer Head extends object,
					...infer Tail extends readonly object[],
			  ]
			? DuplicateKeysOf<Tail, TSeen | ModuleKeys<Head>, TDup | (ModuleKeys<Head> & TSeen)>
			: never;

interface DuplicateMessageKeyError<TKey extends string> {
	readonly ["Duplicate Fluent message key"]: TKey;
}

type RejectDuplicateKeys<TModule extends object, TDup extends string> = [
	ModuleKeys<TModule> & TDup,
] extends [never]
	? TModule
	: {
			readonly [K in keyof TModule]: K extends TDup
				? DuplicateMessageKeyError<Extract<K, string>>
				: TModule[K];
		};

type NoDuplicateKeys<TModules extends readonly object[]> = number extends TModules["length"]
	? never
	: DuplicateKeysOf<TModules> extends infer TDup extends string
		? [TDup] extends [never]
			? TModules
			: {
					[I in keyof TModules]: TModules[I] extends object
						? RejectDuplicateKeys<TModules[I], TDup>
						: TModules[I];
				}
		: never;

export type NonEmptyModules = readonly [object, ...object[]];

export type LocaleModules = Record<string, NonEmptyModules>;

type MergedLocales<TLocales extends LocaleModules> = {
	[L in keyof TLocales]: MergedMessages<TLocales[L]>;
};

type HasLocaleMismatch<TMerged extends Record<string, object>, L extends keyof TMerged> = {
	[K in UnionKeys<TMerged[keyof TMerged]>]: K extends keyof TMerged[L]
		? boolean extends IsCallable<EntryAt<TMerged[keyof TMerged], K>>
			? K
			: never
		: K;
}[UnionKeys<TMerged[keyof TMerged]>];

export type ConsistentLocales<TLocales extends LocaleModules> = {
	[L in keyof TLocales]: [HasLocaleMismatch<MergedLocales<TLocales>, L>] extends [never]
		? NoDuplicateKeys<TLocales[L]>
		: never;
};

type UnionToIntersection<T> = (T extends unknown ? (value: T) => void : never) extends (
	value: infer I,
) => void
	? I
	: never;
type SimplifyArgs<T> = {
	[K in keyof T]: T[K];
} & {};
type ArgsOf<T> = T extends (...args: infer P) => string ? ([] extends P ? never : P[0]) : never;
type CallResult<Optional extends boolean> = Optional extends true ? string | undefined : string;
type MappedCallable<T, Optional extends boolean> = [ArgsOf<T>] extends [never]
	? (args?: Record<string, never>, options?: FormatOptions) => CallResult<Optional>
	: (
			args: SimplifyArgs<UnionToIntersection<ArgsOf<T>>>,
			options?: FormatOptions,
		) => CallResult<Optional>;
type MissingKey<T, K extends PropertyKey> = T extends unknown
	? K extends keyof T
		? never
		: true
	: never;
type MappedAttributes<T> =
	UnionToIntersection<T> extends infer TAll
		? {
				readonly [A in keyof TAll]: MappedCallable<
					EntryAt<T, A>,
					true extends MissingKey<T, A> ? true : false
				>;
			}
		: never;
type MappedEntry<T> = [T] extends [(...args: never[]) => string]
	? [UnionKeys<T>] extends [never]
		? MappedCallable<T, false>
		: MappedCallable<T, false> & MappedAttributes<T>
	: MappedAttributes<T>;

export type MappedMessages<TLocales extends Record<string, object>> = {
	readonly [K in keyof TLocales[keyof TLocales]]: MappedEntry<TLocales[keyof TLocales][K]>;
};

function resolveLocaleOrThrow(
	options: FormatOptions | undefined,
	fallbackLocale: () => string | undefined,
): string {
	const locale = options?.locale ?? fallbackLocale();
	if (locale === undefined || locale.length === 0) {
		throw new Error(
			"Fluent locale is not configured. Call setLocale() or setLocaleResolver(), use bindLocale(), or pass { locale }.",
		);
	}
	return canonicalLocale(locale);
}

function wrapEntry(
	samples: unknown[],
	resolveTarget: (locale: string) => unknown,
	fallbackLocale: () => string | undefined,
	optional = false,
): unknown {
	const sample = samples.find((entry) => entry !== undefined);
	if (typeof sample === "function") {
		// Arrow functions leave the prototype property available for Fluent attributes.
		const invoke = (
			args: Record<string, FluentVariable> | undefined,
			options?: FormatOptions,
		): string | undefined => {
			const locale = resolveLocaleOrThrow(options, fallbackLocale);
			const target = resolveTarget(locale);
			if (target === undefined && optional) return undefined;
			if (typeof target !== "function") {
				throw new Error(`Expected callable Fluent message for locale "${locale}".`);
			}
			return target(args, { locale }) as string;
		};
		const attrs = wrapAttributes(samples, resolveTarget, fallbackLocale);
		return defineMessageWithAttributes(invoke, attrs);
	}
	if (sample !== null && typeof sample === "object") {
		return wrapAttributes(samples, resolveTarget, fallbackLocale);
	}
	return sample;
}

function wrapAttributes(
	samples: unknown[],
	resolveTarget: (locale: string) => unknown,
	fallbackLocale: () => string | undefined,
): Record<string, unknown> {
	const attrs: Record<string, unknown> = {};
	const keys = new Set(
		samples.flatMap((sample) =>
			sample !== null && (typeof sample === "object" || typeof sample === "function")
				? Object.keys(sample)
				: [],
		),
	);
	for (const key of keys) {
		function getAttribute(parent: unknown): unknown {
			return parent !== null &&
				(typeof parent === "object" || typeof parent === "function") &&
				Object.prototype.propertyIsEnumerable.call(parent, key)
				? Reflect.get(parent, key)
				: undefined;
		}
		attrs[key] = wrapEntry(
			samples.map(getAttribute),
			(locale) => getAttribute(resolveTarget(locale)),
			fallbackLocale,
			true,
		);
	}
	return attrs;
}

/**
 * Return a view of a message module (or `createMessages` result) bound to a specific locale for SSR.
 */
export function bindLocale<TModule extends object>(mod: TModule, locale: string): TModule {
	const result: Record<string, unknown> = {};
	const record = mod as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		result[key] = wrapEntry(
			[record[key]],
			() => record[key],
			() => locale,
		);
	}
	return result as TModule;
}

function mergeModuleList(modules: readonly object[]): Record<string, unknown> {
	const merged: Record<string, unknown> = {};
	for (const mod of modules) {
		const record = mod as Record<string, unknown>;
		for (const key of Object.keys(record)) {
			if (Object.hasOwn(merged, key)) {
				throw new Error(`Duplicate Fluent message key "${key}" across merged modules.`);
			}
			merged[key] = record[key];
		}
	}
	return merged;
}

/**
 * Combine `.ftl` modules for a single locale or statically imported per-locale module lists into one messages namespace.
 */
export function createMessages<const TInput extends NonEmptyModules | LocaleModules>(
	input: TInput &
		NoInfer<
			TInput extends NonEmptyModules
				? NoDuplicateKeys<TInput>
				: TInput extends LocaleModules
					? ConsistentLocales<TInput>
					: never
		>,
): TInput extends NonEmptyModules
	? MergedMessages<TInput>
	: TInput extends LocaleModules
		? MappedMessages<MergedLocales<TInput>>
		: never;
export function createMessages(input: readonly object[] | LocaleModules): object {
	if (Array.isArray(input)) {
		return mergeModuleList(input);
	}

	const localeEntries = Object.entries(input) as [string, readonly object[]][];
	const mergedEntries = localeEntries.map(
		([locale, modules]) => [locale, mergeModuleList(modules)] as const,
	);
	const lookup = createLocaleLookup(mergedEntries, "createMessages");
	const firstMerged = mergedEntries[0]?.[1];
	if (firstMerged === undefined) return {};
	const result: Record<string, unknown> = {};

	for (const key of Object.keys(firstMerged)) {
		result[key] = wrapEntry(
			mergedEntries.map(([, mod]) => mod[key]),
			(locale) => lookup(locale)[key],
			getExplicitLocale,
		);
	}

	return result;
}

type AwaitedModules<TPromises extends readonly Promise<object>[]> = {
	[I in keyof TPromises]: Awaited<TPromises[I]>;
};

type ValidatedModulePromises<TPromises extends readonly Promise<object>[]> =
	NoDuplicateKeys<AwaitedModules<TPromises>> extends infer Valid extends readonly object[]
		? {
				[I in keyof TPromises]: I extends keyof Valid ? Promise<Valid[I]> : never;
			}
		: never;

export type NonEmptyModulePromises = readonly [Promise<object>, ...Promise<object>[]];

export type AsyncLocaleModules = Record<string, NonEmptyModulePromises>;

export type AsyncLocaleLoaders<TLocales extends AsyncLocaleModules = AsyncLocaleModules> = {
	[L in keyof TLocales]: () => TLocales[L];
};

export interface SingleAsyncMessagesLoader<TResult extends object> {
	load(): Promise<TResult>;
	preload(): Promise<void>;
}

// A loaded module only exposes attributes present in that module. For a dynamic
// locale, combine argument requirements only for the members common to all choices.
type LoadedEntry<M, K extends keyof M> = [M[K]] extends [(...args: never[]) => string]
	? [keyof M[K]] extends [never]
		? MappedCallable<M[K], false>
		: MappedCallable<M[K], false> & {
				readonly [A in keyof M[K]]: MappedCallable<M[K][A], false>;
			}
	: {
			readonly [A in keyof M[K]]: MappedCallable<M[K][A], false>;
		};

type LoadedMessages<M, L extends keyof M> =
	IsUnion<L> extends true ? { readonly [K in keyof M[L]]: LoadedEntry<M[L], K> } : M[L];

export interface AsyncMessagesLoader<TLocales extends AsyncLocaleModules> {
	load<TLocale extends string>(
		locale: TLocale & ValidLocale<TLocales, TLocale>,
	): Promise<LoadedMessages<MergedLoadedLocales<TLocales>, RegisteredLocale<TLocales, TLocale>>>;
	preload<TLocale extends string>(
		locale: TLocale & ValidLocale<TLocales, TLocale>,
	): Promise<void>;
}

type MergedLoadedLocales<TLocales extends AsyncLocaleModules> = {
	[L in keyof TLocales]: MergedMessages<AwaitedModules<TLocales[L]>>;
};

type ConsistentAsyncLoaders<TLocales extends AsyncLocaleModules> = {
	[L in keyof TLocales]: [HasLocaleMismatch<MergedLoadedLocales<TLocales>, L>] extends [never]
		? () => ValidatedModulePromises<TLocales[L]>
		: never;
};

/**
 * Create a cached loader for dynamically imported `.ftl` modules (single-locale list or per-locale map).
 */
export function createAsyncMessages<
	const TInput extends (() => NonEmptyModulePromises) | AsyncLocaleLoaders,
>(
	input: TInput &
		NoInfer<
			TInput extends (() => infer TPromises extends readonly Promise<object>[])
				? () => ValidatedModulePromises<TPromises>
				: TInput extends AsyncLocaleLoaders<infer TLocales>
					? ConsistentAsyncLoaders<TLocales>
					: never
		>,
): TInput extends (() => infer TPromises extends readonly Promise<object>[])
	? SingleAsyncMessagesLoader<MergedMessages<AwaitedModules<TPromises>>>
	: TInput extends AsyncLocaleLoaders<infer TLocales>
		? AsyncMessagesLoader<TLocales>
		: never;
export function createAsyncMessages(
	input: (() => readonly Promise<object>[]) | Record<string, () => readonly Promise<object>[]>,
): SingleAsyncMessagesLoader<object> | AsyncMessagesLoader<AsyncLocaleModules> {
	if (typeof input === "function") {
		return createModuleLoader(input);
	}

	const lookup = createLocaleLookup(
		Object.entries(input).map(
			([locale, loader]) => [locale, createModuleLoader(loader)] as const,
		),
		"createAsyncMessages",
	);
	const views = new Map<string, Promise<object>>();

	function loadLocale(requested: string): Promise<object> {
		try {
			const locale = canonicalLocale(requested);
			const existing = views.get(locale);
			if (existing) return existing;
			const promise = lookup(locale)
				.load()
				.then((mod) => bindLocale(mod, locale))
				.catch((error: unknown) => {
					views.delete(locale);
					throw error;
				});
			views.set(locale, promise);
			return promise;
		} catch (error) {
			return Promise.reject(error);
		}
	}

	async function preload(locale: string): Promise<void> {
		await lookup(canonicalLocale(locale)).preload();
	}

	return { load: loadLocale, preload };
}

function createModuleLoader(
	loader: () => readonly Promise<object>[],
): SingleAsyncMessagesLoader<object> {
	let cached: Promise<object> | undefined;

	function load(): Promise<object> {
		if (cached !== undefined) {
			return cached;
		}
		const promise = Promise.resolve()
			.then(() => Promise.all(loader()))
			.then((modules) => mergeModuleList(modules))
			.catch((error: unknown) => {
				cached = undefined;
				throw error;
			});
		cached = promise;
		return promise;
	}

	async function preload(): Promise<void> {
		await load();
	}

	return {
		load,
		preload,
	};
}
