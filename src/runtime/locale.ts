let currentLocale: string | undefined;
let localeResolver: (() => string | undefined) | null = null;

/**
 * Set the active global locale used when formatting messages without an explicit `locale` option.
 */
export function setLocale(locale: string | undefined): void {
	currentLocale = locale;
}

/**
 * Register a dynamic locale resolver (for SSR request-scoped contexts such as `AsyncLocalStorage`).
 */
export function setLocaleResolver(resolver: (() => string | undefined) | null): void {
	localeResolver = resolver;
}

/**
 * Return the explicitly configured locale from the resolver or `setLocale()`, or `undefined` if unset.
 */
export function getExplicitLocale(): string | undefined {
	const resolved = localeResolver ? localeResolver() : undefined;
	if (resolved !== undefined && resolved.length > 0) {
		return resolved;
	}
	if (currentLocale !== undefined && currentLocale.length > 0) {
		return currentLocale;
	}
	return undefined;
}

/**
 * Return the active locale, throwing if no locale has been configured.
 */
export function getLocale(): string {
	const locale = getExplicitLocale();
	if (locale === undefined) {
		throw new Error(
			"Fluent locale is not configured. Set defaultLocale, call setLocale() or setLocaleResolver(), or pass { locale }.",
		);
	}
	return locale;
}
