const canonicalLocales = new Map<string, string>();
const cacheLimit = 16;

function cacheLocale(key: string, canonical: string): void {
	if (canonicalLocales.has(key)) return;
	if (canonicalLocales.size === cacheLimit) {
		const oldest = canonicalLocales.keys().next();
		if (!oldest.done) canonicalLocales.delete(oldest.value);
	}
	canonicalLocales.set(key, canonical);
}

export function canonicalLocale(locale: string): string {
	const cached = canonicalLocales.get(locale);
	if (cached !== undefined) return cached;

	const [canonical] = Intl.getCanonicalLocales(locale);
	if (!canonical) throw new RangeError(`Invalid locale "${locale}".`);
	cacheLocale(locale, canonical);
	if (locale !== canonical) cacheLocale(canonical, canonical);
	return canonical;
}

// Index proper subtag prefixes once. A null entry records an ambiguous prefix.
export function createLocaleLookup<T extends object>(
	entries: readonly (readonly [string, T])[],
	context: string,
) {
	const exact = new Map<string, T>();
	const prefixes = new Map<string, T | null>();
	for (const [key, value] of entries) {
		const locale = canonicalLocale(key);
		if (exact.has(locale)) {
			throw new Error(`Duplicate locale "${locale}" in ${context}.`);
		}
		exact.set(locale, value);
		for (let i = locale.indexOf("-"); i !== -1; i = locale.indexOf("-", i + 1)) {
			const prefix = locale.slice(0, i);
			prefixes.set(prefix, prefixes.has(prefix) ? null : value);
		}
	}
	return function lookup(canonical: string): T {
		const match = exact.get(canonical) ?? prefixes.get(canonical);
		if (match === null) throw new Error(`Ambiguous locale "${canonical}" in ${context}.`);
		if (match === undefined)
			throw new Error(`Locale "${canonical}" is not registered in ${context}.`);
		return match;
	};
}

export type IsUnion<T, All = T> = T extends unknown ? ([All] extends [T] ? false : true) : never;

type Candidates<Keys extends string, Pattern extends string> = Keys extends unknown
	? Lowercase<Keys> extends Pattern
		? Keys
		: never
	: never;

type Unique<T> = IsUnion<T> extends true ? never : T;

type Match<
	Keys extends string,
	Locale extends string,
	Exact = Candidates<Keys, Lowercase<Locale>>,
> = [Exact] extends [never]
	? Unique<Candidates<Keys, `${Lowercase<Locale>}-${string}`>>
	: Unique<Exact>;

// TypeScript can fold case but cannot apply Intl's locale aliases.
export type RegisteredLocale<
	Locales,
	L extends string,
	Keys extends string = keyof Locales & string,
> = string extends Keys
	? Keys
	: string extends L
		? never
		: L extends unknown
			? Match<Keys, L>
			: never;

export type ValidLocale<Locales, L extends string> = L extends unknown
	? [RegisteredLocale<Locales, L>] extends [never]
		? never
		: L
	: never;
