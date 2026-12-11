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

type ConsistentLocale<TLocales extends Record<string, object>, L extends keyof TLocales> = {
	[K in UnionKeys<TLocales[keyof TLocales]>]: K extends keyof TLocales[L]
		? boolean extends IsCallable<EntryAt<TLocales[keyof TLocales], K>>
			? never
			: TLocales[L][K]
		: never;
};

export type ConsistentLocales<TLocales extends Record<string, object>> = {
	[L in keyof TLocales]: ConsistentLocale<TLocales, L>;
};

type UnionToIntersection<T> = (T extends unknown ? (value: T) => void : never) extends (
	value: infer I,
) => void
	? I
	: never;
type ArgsOf<T> = T extends (...args: infer P) => string ? ([] extends P ? never : P[0]) : never;
type CallResult<Optional extends boolean> = Optional extends true ? string | undefined : string;
type MappedCallable<T, Optional extends boolean> = [ArgsOf<T>] extends [never]
	? (options?: FormatOptions) => CallResult<Optional>
	: (args: UnionToIntersection<ArgsOf<T>>, options?: FormatOptions) => CallResult<Optional>;
type MissingKey<T, K extends PropertyKey> = T extends unknown
	? K extends keyof T
		? never
		: true
	: never;
type MappedAttributes<T> = {
	readonly [A in UnionKeys<T>]: MappedCallable<
		EntryAt<T, A>,
		true extends MissingKey<T, A> ? true : false
	>;
};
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

/**
 * Combine multiple statically imported `.ftl` locale modules into a single locale-aware messages object.
 */
export function createMessages<TLocales extends Record<string, object>>(
	locales: TLocales & ConsistentLocales<TLocales>,
): MappedMessages<TLocales> {
	const localeEntries = Object.entries(locales) as [string, Record<string, unknown>][];
	const first = localeEntries[0];
	if (first === undefined) {
		return {} as MappedMessages<TLocales>;
	}

	const [, sampleModule] = first;
	const result: Record<string, unknown> = {};

	for (const key of Object.keys(sampleModule)) {
		result[key] = wrapEntry(
			localeEntries.map(([, mod]) => mod[key]),
			(locale) => {
				const mod = (locales as Record<string, Record<string, unknown>>)[locale];
				if (mod === undefined) {
					throw new Error(`Locale "${locale}" is not registered in createMessages.`);
				}
				return mod[key];
			},
			getExplicitLocale,
		);
	}

	return result as MappedMessages<TLocales>;
}

export interface AsyncMessagesLoader<TLoaders extends Record<string, () => Promise<object>>> {
	load<TLocale extends keyof TLoaders & string>(
		locale: TLocale,
	): Promise<Awaited<ReturnType<TLoaders[TLocale]>>>;
	preload<TLocale extends keyof TLoaders & string>(locale: TLocale): Promise<void>;
}

type LoadedLocales<TLoaders extends Record<string, () => Promise<object>>> = {
	[L in keyof TLoaders]: Awaited<ReturnType<TLoaders[L]>>;
};

type ConsistentLoaders<TLoaders extends Record<string, () => Promise<object>>> = {
	[L in keyof TLoaders]: () => Promise<ConsistentLocales<LoadedLocales<TLoaders>>[L]>;
};

/**
 * Create a cached loader for code-split dynamic `import("./<locale>.ftl")` modules.
 */
export function createAsyncMessages<TLoaders extends Record<string, () => Promise<object>>>(
	loaders: TLoaders & ConsistentLoaders<TLoaders>,
): AsyncMessagesLoader<TLoaders> {
	const cache = new Map<string, Promise<object>>();

	function loadLocale<TLocale extends keyof TLoaders & string>(
		locale: TLocale,
	): Promise<Awaited<ReturnType<TLoaders[TLocale]>>> {
		const existing = cache.get(locale);
		if (existing !== undefined) {
			return existing as Promise<Awaited<ReturnType<TLoaders[TLocale]>>>;
		}
		const loaderFn = loaders[locale];
		if (loaderFn === undefined) {
			return Promise.reject(
				new Error(`Locale "${locale}" is not registered in createAsyncMessages.`),
			);
		}
		const promise = Promise.resolve()
			.then(loaderFn)
			.then((mod) => bindLocale(mod, locale))
			.catch((error: unknown) => {
				cache.delete(locale);
				throw error;
			});
		cache.set(locale, promise);
		return promise as Promise<Awaited<ReturnType<TLoaders[TLocale]>>>;
	}

	async function preload<TLocale extends keyof TLoaders & string>(
		locale: TLocale,
	): Promise<void> {
		await loadLocale(locale);
	}

	return {
		load: loadLocale,
		preload,
	};
}
