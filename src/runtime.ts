import { FluentBundle, FluentResource, type FluentVariable } from "@fluent/bundle";

import { getExplicitLocale } from "./locale.js";

export type { FluentVariable };

export interface FormatOptions {
	locale?: string;
}

export interface FluentResourceHandle {
	register(bundle: FluentBundle): void;
}

export const HAS_ARGS_SYMBOL = Symbol.for("fluent-content-mapper.hasArgs");

export function markWithArgs<TFn extends object>(fn: TFn): TFn {
	Object.defineProperty(fn, HAS_ARGS_SYMBOL, {
		value: true,
		enumerable: false,
	});
	return fn;
}

export interface FluentScope {
	defineMessage(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (options?: FormatOptions) => string;
	defineMessageWithArgs<TArgs extends Record<string, FluentVariable>>(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (args: TArgs, options?: FormatOptions) => string;
	defineMessageFromResource(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (options?: FormatOptions) => string;
	defineMessageFromResourceWithArgs<TArgs extends Record<string, FluentVariable>>(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (args: TArgs, options?: FormatOptions) => string;
}

function registerResource(
	bundle: FluentBundle,
	source: string,
	deps: readonly FluentResourceHandle[],
	registeredBundles: WeakSet<FluentBundle>,
): void {
	if (registeredBundles.has(bundle)) {
		return;
	}

	// Register dependencies before the resource itself so terms/messages exist when referenced.
	for (const dep of deps) {
		dep.register(bundle);
	}

	const errors = bundle.addResource(new FluentResource(source), { allowOverrides: false });
	if (errors.length > 0) {
		const details = errors.map((error) => error.message).join("; ");
		throw new Error(`Failed to register Fluent resource: ${details}`);
	}

	registeredBundles.add(bundle);
}

/**
 * Create a lazy-registering handle for a Fluent resource snippet and its dependencies.
 */
export function defineResource(
	source: string,
	deps: readonly FluentResourceHandle[] = [],
): FluentResourceHandle {
	const registeredBundles = new WeakSet<FluentBundle>();
	return {
		register(bundle: FluentBundle): void {
			registerResource(bundle, source, deps, registeredBundles);
		},
	};
}

/**
 * Alias of `defineResource` for Fluent Term definitions in compiled modules.
 */
export function defineTerm(
	source: string,
	deps: readonly FluentResourceHandle[] = [],
): FluentResourceHandle {
	return defineResource(source, deps);
}

/**
 * Create a locale-aware handle that selects the matching `FluentResourceHandle` from `bundle.locales`.
 */
export function defineLocaleTerm(
	handlesByLocale: Record<string, FluentResourceHandle>,
): FluentResourceHandle {
	const registeredBundles = new WeakSet<FluentBundle>();
	return {
		register(bundle: FluentBundle): void {
			if (registeredBundles.has(bundle)) {
				return;
			}
			let selected: FluentResourceHandle | undefined;
			for (const loc of bundle.locales) {
				selected = handlesByLocale[loc];
				if (selected !== undefined) {
					break;
				}
				const base = loc.split("-")[0];
				if (base !== undefined) {
					selected = handlesByLocale[base];
					if (selected !== undefined) {
						break;
					}
				}
			}
			if (selected === undefined) {
				selected = Object.values(handlesByLocale)[0];
			}
			if (selected !== undefined) {
				selected.register(bundle);
			}
			registeredBundles.add(bundle);
		},
	};
}

function formatFromBundle(
	bundle: FluentBundle,
	id: string,
	resource: FluentResourceHandle,
	attributeName: string | undefined,
	args: Record<string, FluentVariable> | undefined,
): string {
	resource.register(bundle);

	const message = bundle.getMessage(id);
	if (!message) {
		throw new Error(`Fluent message "${id}" is not registered.`);
	}

	const pattern =
		attributeName === undefined ? message.value : (message.attributes[attributeName] ?? null);
	if (pattern === null) {
		const target = attributeName === undefined ? id : `${id}.${attributeName}`;
		throw new Error(`Fluent pattern "${target}" is missing.`);
	}

	const errors: Error[] = [];
	const formatted = bundle.formatPattern(pattern, args, errors);
	if (errors.length > 0) {
		const details = errors.map((error) => error.message).join("; ");
		const target = attributeName === undefined ? id : `${id}.${attributeName}`;
		throw new Error(`Failed to format Fluent pattern "${target}": ${details}`);
	}
	return formatted;
}

/**
 * Create an isolated per-module Fluent scope supporting dynamic locales and optional `defaultLocale`.
 */
export function createFluentScope(
	defaultLocale?: string,
	options?: { useIsolating?: boolean },
): FluentScope {
	const bundles = new Map<string, FluentBundle>();

	function getBundle(locale: string): FluentBundle {
		let bundle = bundles.get(locale);
		if (bundle === undefined) {
			bundle = new FluentBundle(locale, options);
			bundles.set(locale, bundle);
		}
		return bundle;
	}

	function resolveLocale(options?: FormatOptions): string {
		const candidate = options?.locale ?? getExplicitLocale() ?? defaultLocale;
		if (candidate === undefined || candidate.length === 0) {
			throw new Error(
				"Fluent locale is not configured. Set defaultLocale, call setLocale() or setLocaleResolver(), or pass { locale }.",
			);
		}
		return candidate;
	}

	function scopeDefineMessage(
		id: string,
		source: string,
		deps: readonly FluentResourceHandle[] = [],
	): (options?: FormatOptions) => string {
		const resource = defineResource(source, deps);
		return (options?: FormatOptions): string => {
			return formatFromBundle(
				getBundle(resolveLocale(options)),
				id,
				resource,
				undefined,
				undefined,
			);
		};
	}

	function scopeDefineMessageWithArgs<TArgs extends Record<string, FluentVariable>>(
		id: string,
		source: string,
		deps: readonly FluentResourceHandle[] = [],
	): (args: TArgs, options?: FormatOptions) => string {
		const resource = defineResource(source, deps);
		return markWithArgs((args: TArgs, options?: FormatOptions): string => {
			return formatFromBundle(
				getBundle(resolveLocale(options)),
				id,
				resource,
				undefined,
				args,
			);
		});
	}

	function scopeDefineMessageFromResource(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (options?: FormatOptions) => string {
		return (options?: FormatOptions): string => {
			return formatFromBundle(
				getBundle(resolveLocale(options)),
				id,
				resource,
				attributeName,
				undefined,
			);
		};
	}

	function scopeDefineMessageFromResourceWithArgs<TArgs extends Record<string, FluentVariable>>(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (args: TArgs, options?: FormatOptions) => string {
		return markWithArgs((args: TArgs, options?: FormatOptions): string => {
			return formatFromBundle(
				getBundle(resolveLocale(options)),
				id,
				resource,
				attributeName,
				args,
			);
		});
	}

	return {
		defineMessage: scopeDefineMessage,
		defineMessageWithArgs: scopeDefineMessageWithArgs,
		defineMessageFromResource: scopeDefineMessageFromResource,
		defineMessageFromResourceWithArgs: scopeDefineMessageFromResourceWithArgs,
	};
}

/**
 * Expose a group of attribute message functions for an attribute-only Fluent message.
 */
export function defineAttributeGroup<TAttrs extends Record<string, unknown>>(
	attrs: TAttrs,
): TAttrs {
	return attrs;
}

/**
 * Attach attribute message functions onto a callable message function.
 */
export function defineMessageWithAttributes<
	TFn extends (...args: never[]) => string | undefined,
	TAttrs extends Record<string, unknown>,
>(fn: TFn, attrs: TAttrs): TFn & TAttrs {
	for (const key of Reflect.ownKeys(attrs)) {
		if (Object.getOwnPropertyDescriptor(attrs, key)?.enumerable) {
			Object.defineProperty(fn, key, {
				value: Reflect.get(attrs, key),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
	}
	return fn as TFn & TAttrs;
}
