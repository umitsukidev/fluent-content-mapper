import { FluentBundle, FluentResource, type FluentVariable } from "@fluent/bundle";

import { getLocale } from "./locale.js";

export type { FluentVariable };

export interface FormatOptions {
	locale?: string;
}

export interface FluentResourceHandle {
	register(bundle: FluentBundle): void;
}

export interface FluentScope {
	defineMessage(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (options?: FormatOptions) => string;
	defineMessage<TArgs extends Record<string, FluentVariable>>(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (args: TArgs, options?: FormatOptions) => string;
	defineMessageFromResource(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (options?: FormatOptions) => string;
	defineMessageFromResource<TArgs extends Record<string, FluentVariable>>(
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
				selected = handlesByLocale.en ?? Object.values(handlesByLocale)[0];
			}
			if (selected !== undefined) {
				selected.register(bundle);
			}
			registeredBundles.add(bundle);
		},
	};
}

function isPlainFormatOptions(value: object): value is FormatOptions {
	const keys = Object.keys(value);
	if (keys.length === 0) {
		return true;
	}
	return keys.length === 1 && keys[0] === "locale";
}

export function extractCallArgs(
	arg1: Record<string, FluentVariable> | FormatOptions | undefined,
	arg2: FormatOptions | undefined,
): { args: Record<string, FluentVariable> | undefined; locale: string } {
	if (arg2 !== undefined) {
		return {
			args: arg1 as Record<string, FluentVariable> | undefined,
			locale: arg2.locale ?? getLocale(),
		};
	}
	if (arg1 !== undefined && typeof arg1 === "object" && isPlainFormatOptions(arg1)) {
		const opts = arg1 as FormatOptions;
		return {
			args: undefined,
			locale: typeof opts.locale === "string" ? opts.locale : getLocale(),
		};
	}
	return {
		args: arg1 as Record<string, FluentVariable> | undefined,
		locale: getLocale(),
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
 * Create an isolated per-module Fluent scope supporting dynamic locales.
 */
export function createFluentScope(): FluentScope {
	const bundles = new Map<string, FluentBundle>();

	function getBundle(locale: string): FluentBundle {
		let bundle = bundles.get(locale);
		if (bundle === undefined) {
			bundle = new FluentBundle(locale, { useIsolating: false });
			bundles.set(locale, bundle);
		}
		return bundle;
	}

	function scopeDefineMessage(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (options?: FormatOptions) => string;
	function scopeDefineMessage<TArgs extends Record<string, FluentVariable>>(
		id: string,
		source: string,
		deps?: readonly FluentResourceHandle[],
	): (args: TArgs, options?: FormatOptions) => string;
	function scopeDefineMessage(
		id: string,
		source: string,
		deps: readonly FluentResourceHandle[] = [],
	): (
		arg1?: Record<string, FluentVariable> | FormatOptions,
		arg2?: FormatOptions,
	) => string {
		const resource = defineResource(source, deps);
		return function formatMessage(
			arg1?: Record<string, FluentVariable> | FormatOptions,
			arg2?: FormatOptions,
		): string {
			const { args, locale } = extractCallArgs(arg1, arg2);
			return formatFromBundle(getBundle(locale), id, resource, undefined, args);
		};
	}

	function scopeDefineMessageFromResource(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (options?: FormatOptions) => string;
	function scopeDefineMessageFromResource<TArgs extends Record<string, FluentVariable>>(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (args: TArgs, options?: FormatOptions) => string;
	function scopeDefineMessageFromResource(
		id: string,
		resource: FluentResourceHandle,
		attributeName?: string,
	): (
		arg1?: Record<string, FluentVariable> | FormatOptions,
		arg2?: FormatOptions,
	) => string {
		return function formatMessage(
			arg1?: Record<string, FluentVariable> | FormatOptions,
			arg2?: FormatOptions,
		): string {
			const { args, locale } = extractCallArgs(arg1, arg2);
			return formatFromBundle(getBundle(locale), id, resource, attributeName, args);
		};
	}

	return {
		defineMessage: scopeDefineMessage,
		defineMessageFromResource: scopeDefineMessageFromResource,
	};
}

/**
 * Expose a group of attribute message functions for an attribute-only Fluent message.
 */
export function defineAttributeGroup<TAttrs extends Record<string, unknown>>(attrs: TAttrs): TAttrs {
	return attrs;
}

/**
 * Attach attribute message functions onto a callable message function.
 */
export function defineMessageWithAttributes<
	TFn extends (...args: never[]) => string,
	TAttrs extends Record<string, unknown>,
>(fn: TFn, attrs: TAttrs): TFn & TAttrs {
	return Object.assign(fn, attrs);
}
