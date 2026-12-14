import { getExplicitLocale } from "./locale.js";
import {
	HAS_ARGS_SYMBOL,
	defineMessageWithAttributes,
	markWithArgs,
	type FluentVariable,
	type FormatOptions,
} from "./runtime.js";

type UnionKeys<T> = T extends unknown ? keyof T : never;

type EntryAt<T, K extends PropertyKey> = T extends unknown
	? K extends keyof T
		? T[K]
		: never
	: never;

type IsCallable<T> = T extends (...args: never[]) => string ? true : false;

type EmptyMessages = Record<never, never>;

export type MergedMessages<TModules extends readonly object[]> = TModules extends readonly []
	? EmptyMessages
	: TModules extends readonly [infer Only extends object]
		? Only
		: TModules extends readonly [
					infer Head extends object,
					...infer Tail extends readonly object[],
			  ]
			? Head & MergedMessages<Tail>
			: EmptyMessages;

type DuplicateKeyCheck<TModule extends object, TSeen extends string> = {
	[K in keyof TModule]: K extends TSeen ? never : TModule[K];
};

type NoDuplicateKeys<
	TModules extends readonly object[],
	TSeen extends string = never,
> = number extends TModules["length"]
	? never
	: TModules extends readonly []
		? readonly []
		: TModules extends readonly [
					infer Head extends object,
					...infer Tail extends readonly object[],
			  ]
			? readonly [
					DuplicateKeyCheck<Head, TSeen>,
					...NoDuplicateKeys<Tail, TSeen | Extract<keyof Head, string>>,
				]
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
	? (options?: FormatOptions) => CallResult<Optional>
	: (
			args: SimplifyArgs<UnionToIntersection<ArgsOf<T>>>,
			options?: FormatOptions,
		) => CallResult<Optional>;
type MissingKey<T, K extends PropertyKey> = T extends unknown
	? K extends keyof T
		? never
		: true
	: never;
type MappedAttributesFrom<TUnion, TAll> = {
	readonly [A in keyof TAll]: MappedCallable<
		EntryAt<TUnion, A>,
		true extends MissingKey<TUnion, A> ? true : false
	>;
};
type MappedAttributes<T> = MappedAttributesFrom<T, UnionToIntersection<T>>;
type MappedEntry<T> = [T] extends [(...args: never[]) => string]
	? [UnionKeys<T>] extends [never]
		? MappedCallable<T, false>
		: MappedCallable<T, false> & MappedAttributes<T>
	: MappedAttributes<T>;

export type MappedMessages<TLocales extends Record<string, object>> = {
	readonly [K in keyof TLocales[keyof TLocales]]: MappedEntry<TLocales[keyof TLocales][K]>;
};

type ArglessCallable = (options?: FormatOptions) => string;
type ArgsCallable = (args: Record<string, FluentVariable>, options?: FormatOptions) => string;

function hasMessageArgs(fn: object): boolean {
	return Reflect.get(fn, HAS_ARGS_SYMBOL) === true;
}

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
	return locale;
}

function wrapEntry(
	samples: unknown[],
	resolveTarget: (locale: string) => unknown,
	fallbackLocale: () => string | undefined,
	optional = false,
): unknown {
	const sample = samples.find((entry) => entry !== undefined);
	if (typeof sample === "function") {
		const takesArgs = samples.some(
			(entry) => typeof entry === "function" && hasMessageArgs(entry),
		);
		function invoke(
			args: Record<string, FluentVariable> | undefined,
			options?: FormatOptions,
		): string | undefined {
			const locale = resolveLocaleOrThrow(options, fallbackLocale);
			const target = resolveTarget(locale);
			if (target === undefined && optional) return undefined;
			if (typeof target !== "function") {
				throw new Error(`Expected callable Fluent message for locale "${locale}".`);
			}
			return hasMessageArgs(target)
				? (target as ArgsCallable)(args ?? {}, { locale })
				: (target as ArglessCallable)({ locale });
		}
		const fn = takesArgs
			? markWithArgs((args: Record<string, FluentVariable>, options?: FormatOptions) =>
					invoke(args, options),
				)
			: (options?: FormatOptions) => invoke(undefined, options);
		const attrs = wrapAttributes(samples, resolveTarget, fallbackLocale);
		return defineMessageWithAttributes(fn, attrs);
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
 * Combine multiple `.ftl` modules for a single locale into one messages namespace.
 */
export function createMessages<const TModules extends NonEmptyModules>(
	modules: TModules & NoInfer<NoDuplicateKeys<TModules>>,
): MergedMessages<TModules>;
/**
 * Combine statically imported `.ftl` locale module lists into a single locale-aware messages object.
 */
export function createMessages<const TLocales extends LocaleModules>(
	locales: TLocales & NoInfer<ConsistentLocales<TLocales>>,
): MappedMessages<MergedLocales<TLocales>>;
export function createMessages(input: readonly object[] | LocaleModules): object {
	if (Array.isArray(input)) {
		return mergeModuleList(input);
	}

	const localeEntries = Object.entries(input) as [string, readonly object[]][];
	const first = localeEntries[0];
	if (first === undefined) {
		return {};
	}

	const mergedLocales: Record<string, Record<string, unknown>> = {};
	for (const [locale, modules] of localeEntries) {
		mergedLocales[locale] = mergeModuleList(modules);
	}

	const firstMerged = mergedLocales[first[0]];
	if (firstMerged === undefined) {
		return {};
	}
	const mergedEntries = Object.entries(mergedLocales);
	const result: Record<string, unknown> = {};

	for (const key of Object.keys(firstMerged)) {
		result[key] = wrapEntry(
			mergedEntries.map(([, mod]) => mod[key]),
			(locale) => {
				const mod = mergedLocales[locale];
				if (mod === undefined) {
					throw new Error(`Locale "${locale}" is not registered in createMessages.`);
				}
				return mod[key];
			},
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

export interface AsyncMessagesLoader<TLocales extends AsyncLocaleModules> {
	load<TLocale extends keyof TLocales & string>(
		locale: TLocale,
	): Promise<MergedMessages<AwaitedModules<TLocales[TLocale]>>>;
	preload<TLocale extends keyof TLocales & string>(locale: TLocale): Promise<void>;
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
		const loader = input;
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

	const loaders = input;
	const cache = new Map<string, Promise<object>>();

	function loadLocale(locale: string): Promise<object> {
		const existing = cache.get(locale);
		if (existing !== undefined) {
			return existing;
		}
		const loaderFn = loaders[locale];
		if (loaderFn === undefined) {
			return Promise.reject(
				new Error(`Locale "${locale}" is not registered in createAsyncMessages.`),
			);
		}
		const promise = Promise.resolve()
			.then(() => Promise.all(loaderFn()))
			.then((modules) => bindLocale(mergeModuleList(modules), locale))
			.catch((error: unknown) => {
				cache.delete(locale);
				throw error;
			});
		cache.set(locale, promise);
		return promise;
	}

	async function preload(locale: string): Promise<void> {
		await loadLocale(locale);
	}

	return {
		load: loadLocale,
		preload,
	};
}
