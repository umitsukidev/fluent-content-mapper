import { getLocale } from "./locale.js";
import { extractCallArgs, type FluentVariable, type FormatOptions } from "./runtime.js";

type UnionKeys<T> = T extends unknown ? keyof T : never;

type ExpectedEntry<TLocales extends Record<string, object>, K extends PropertyKey> = {
	[L in keyof TLocales]: K extends keyof TLocales[L] ? TLocales[L][K] : never;
}[keyof TLocales];

type ConsistentLocale<TLocales extends Record<string, object>, L extends keyof TLocales> = {
	[K in UnionKeys<TLocales[keyof TLocales]>]: K extends keyof TLocales[L]
		? TLocales[L][K] extends (...args: never[]) => string
			? TLocales[L][K]
			: TLocales[L][K] extends Record<string, unknown>
				? {
						[A in UnionKeys<ExpectedEntry<TLocales, K>>]: A extends keyof TLocales[L][K]
							? TLocales[L][K][A]
							: never;
					}
				: TLocales[L][K]
		: never;
};

export type ConsistentLocales<TLocales extends Record<string, object>> = {
	[L in keyof TLocales]: ConsistentLocale<TLocales, L>;
};

export type MappedMessages<TLocales extends Record<string, object>> = {
	readonly [K in keyof TLocales[keyof TLocales]]: TLocales[keyof TLocales][K];
};

type DynamicCallable = ((
	arg1?: Record<string, FluentVariable> | FormatOptions,
	arg2?: FormatOptions,
) => string) &
	Record<string, unknown>;

function resolveActiveLocale(
	arg1: Record<string, FluentVariable> | FormatOptions | undefined,
	arg2: FormatOptions | undefined,
	fallbackLocale: () => string,
): { args: Record<string, FluentVariable> | undefined; locale: string } {
	if (arg2 !== undefined) {
		return {
			args: arg1 as Record<string, FluentVariable> | undefined,
			locale: arg2.locale ?? fallbackLocale(),
		};
	}
	const extracted = extractCallArgs(arg1, undefined);
	if (
		arg1 !== undefined &&
		typeof arg1 === "object" &&
		"locale" in arg1 &&
		typeof (arg1 as FormatOptions).locale === "string" &&
		Object.keys(arg1).length === 1
	) {
		return extracted;
	}
	return {
		args: extracted.args,
		locale: fallbackLocale(),
	};
}

function callWithLocale(
	target: DynamicCallable,
	args: Record<string, FluentVariable> | undefined,
	locale: string,
): string {
	if (args !== undefined) {
		return target(args, { locale });
	}
	return target({ locale });
}

function wrapEntry(
	sample: unknown,
	resolveTarget: (locale: string) => unknown,
	fallbackLocale: () => string,
): unknown {
	if (typeof sample === "function") {
		const fn = function wrappedMessage(
			arg1?: Record<string, FluentVariable> | FormatOptions,
			arg2?: FormatOptions,
		): string {
			const { args, locale } = resolveActiveLocale(arg1, arg2, fallbackLocale);
			const target = resolveTarget(locale);
			if (typeof target !== "function") {
				throw new Error(`Expected callable Fluent message for locale "${locale}".`);
			}
			return callWithLocale(target as DynamicCallable, args, locale);
		};

		const attrKeys = Object.keys(sample);
		if (attrKeys.length > 0) {
			const wrappedAttrs: Record<string, unknown> = {};
			for (const attrKey of attrKeys) {
				wrappedAttrs[attrKey] = wrapEntry(
					Reflect.get(sample, attrKey),
					(locale) => {
						const parent = resolveTarget(locale);
						return parent !== null &&
							(typeof parent === "object" || typeof parent === "function")
							? Reflect.get(parent, attrKey)
							: undefined;
					},
					fallbackLocale,
				);
			}
			return Object.assign(fn, wrappedAttrs);
		}
		return fn;
	}

	if (sample !== null && typeof sample === "object") {
		const group: Record<string, unknown> = {};
		for (const attrKey of Object.keys(sample)) {
			group[attrKey] = wrapEntry(
				(sample as Record<string, unknown>)[attrKey],
				(locale) => {
					const parent = resolveTarget(locale) as Record<string, unknown> | undefined;
					return parent?.[attrKey];
				},
				fallbackLocale,
			);
		}
		return group;
	}

	return sample;
}

function buildLocaleBoundModule<TModule extends object>(
	mod: TModule,
	defaultLocale: string,
): TModule {
	const result: Record<string, unknown> = {};
	const record = mod as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		result[key] = wrapEntry(
			record[key],
			() => record[key],
			() => defaultLocale,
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
			sampleModule[key],
			(locale) => {
				const mod = (locales as Record<string, Record<string, unknown>>)[locale];
				if (mod === undefined) {
					throw new Error(`Locale "${locale}" is not registered in createMessages.`);
				}
				return mod[key];
			},
			getLocale,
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

/**
 * Create a cached loader for code-split dynamic `import("./<locale>.ftl")` modules.
 */
export function createAsyncMessages<TLoaders extends Record<string, () => Promise<object>>>(
	loaders: TLoaders,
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
		const promise = loaderFn().then((mod) => buildLocaleBoundModule(mod, locale));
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
