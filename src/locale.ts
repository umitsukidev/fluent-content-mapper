let currentLocale = "en";

/**
 * Set the active global locale used when formatting messages without an explicit `locale` option.
 */
export function setLocale(locale: string): void {
	currentLocale = locale;
}

/**
 * Return the active global locale (defaults to `"en"`).
 */
export function getLocale(): string {
	return currentLocale;
}
