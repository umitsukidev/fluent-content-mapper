import { createHash } from "node:crypto";
import path from "node:path";

import type { SharedTermFile } from "./core/index.js";
import type { ExtendedContentMappers } from "./tsconfig.js";

export const INVALID_CONFIG_OPTION_CODE = 1008;

const CONFIG_DIR_TEMPLATE = "${configDir}";

function resolveSharedTermPath(rawPath: string, baseDir: string, configDir?: string): string {
	if (configDir !== undefined && rawPath.startsWith(CONFIG_DIR_TEMPLATE)) {
		const rest = rawPath.slice(CONFIG_DIR_TEMPLATE.length).replaceAll("\\", "/");
		return path.resolve(configDir, rest.replace(/^\/+/, ""));
	}
	return path.resolve(baseDir, rawPath);
}

export type SharedTermsOption = string[] | Record<string, string[]>;

export interface ConfigOptionDiagnostic {
	path: Array<string | number>;
	messageText: string;
	code: number;
}

export interface ResolvedSharedTermEntry {
	path: string;
	locale?: string;
}

export interface ReadSharedTermsResult {
	files: SharedTermFile[];
	watchedFiles: string[];
	missingPaths: string[];
}

export interface ValidatedFluentOptions {
	sharedTerms: ResolvedSharedTermEntry[];
	defaultLocale?: string;
	useIsolating?: boolean;
	diagnostics: ConfigOptionDiagnostic[];
}

export interface LoadedFluentConfig extends ValidatedFluentOptions {
	declaringConfigPath?: string;
	configFiles: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function registerSharedLocale(locale: string, registered: Map<string, string>): string | undefined {
	if (locale.trim().length === 0) {
		return 'Invalid "sharedTerms" locale key: expected a non-empty locale string.';
	}
	let canonical: string;
	try {
		canonical = Intl.getCanonicalLocales(locale)[0]!;
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		return `Invalid "sharedTerms" locale key "${locale}": expected a valid locale tag.`;
	}
	const previous = registered.get(canonical);
	if (previous !== undefined) {
		return `Duplicate "sharedTerms" locale keys "${previous}" and "${locale}" both resolve to "${canonical}".`;
	}
	registered.set(canonical, locale);
}

function resolveSharedTermsWithDiagnostics(
	option: unknown,
	baseDir: string,
	diagnostics: ConfigOptionDiagnostic[],
	configDir?: string,
): ResolvedSharedTermEntry[] {
	if (option === undefined) {
		return [];
	}

	const entries: ResolvedSharedTermEntry[] = [];
	const seen = new Set<string>();

	function pushEntry(rawPath: string, locale?: string): void {
		const resolved = resolveSharedTermPath(rawPath, baseDir, configDir);
		const key = `${locale ?? ""}::${resolved}`;
		if (seen.has(key)) {
			return;
		}
		seen.add(key);
		entries.push(locale !== undefined ? { path: resolved, locale } : { path: resolved });
	}

	if (Array.isArray(option)) {
		for (const [index, item] of option.entries()) {
			if (typeof item === "string" && item.trim().length > 0) {
				pushEntry(item);
			} else {
				diagnostics.push({
					path: ["sharedTerms", index],
					messageText:
						'Invalid "sharedTerms" entry: expected a non-empty file path string.',
					code: INVALID_CONFIG_OPTION_CODE,
				});
			}
		}
		return entries;
	}

	if (isPlainObject(option)) {
		const registered = new Map<string, string>();
		for (const [locale, list] of Object.entries(option)) {
			const messageText = registerSharedLocale(locale, registered);
			if (messageText !== undefined) {
				diagnostics.push({
					path: ["sharedTerms", locale],
					messageText,
					code: INVALID_CONFIG_OPTION_CODE,
				});
				continue;
			}
			if (!Array.isArray(list)) {
				diagnostics.push({
					path: ["sharedTerms", locale],
					messageText: `Invalid "sharedTerms" value for locale "${locale}": expected an array of file paths.`,
					code: INVALID_CONFIG_OPTION_CODE,
				});
				continue;
			}
			for (const [index, item] of list.entries()) {
				if (typeof item === "string" && item.trim().length > 0) {
					pushEntry(item, locale);
				} else {
					diagnostics.push({
						path: ["sharedTerms", locale, index],
						messageText: `Invalid "sharedTerms" entry for locale "${locale}": expected a non-empty file path string.`,
						code: INVALID_CONFIG_OPTION_CODE,
					});
				}
			}
		}
		return entries;
	}

	diagnostics.push({
		path: ["sharedTerms"],
		messageText:
			'Invalid "sharedTerms" option: expected an array of paths or a locale-to-paths map.',
		code: INVALID_CONFIG_OPTION_CODE,
	});
	return entries;
}

/**
 * Validate and resolve Fluent options (`sharedTerms`, `defaultLocale`, `useIsolating`) relative to `baseDir`.
 */
export function validateAndResolveFluentOptions(
	options: unknown,
	baseDir: string,
	configDir?: string,
): ValidatedFluentOptions {
	if (options === undefined) {
		return { sharedTerms: [], diagnostics: [] };
	}

	const diagnostics: ConfigOptionDiagnostic[] = [];
	if (!isPlainObject(options)) {
		diagnostics.push({
			path: [],
			messageText: "Invalid Fluent options: expected an object.",
			code: INVALID_CONFIG_OPTION_CODE,
		});
		return { sharedTerms: [], diagnostics };
	}

	const sharedTerms = resolveSharedTermsWithDiagnostics(
		options.sharedTerms,
		baseDir,
		diagnostics,
		configDir,
	);

	let defaultLocale: string | undefined;
	if (options.defaultLocale !== undefined) {
		if (typeof options.defaultLocale === "string" && options.defaultLocale.trim().length > 0) {
			let isValid = false;
			try {
				isValid = Intl.getCanonicalLocales(options.defaultLocale).length > 0;
			} catch (error) {
				if (!(error instanceof RangeError)) throw error;
			}
			if (isValid) {
				defaultLocale = options.defaultLocale;
			} else {
				diagnostics.push({
					path: ["defaultLocale"],
					messageText: `Invalid "defaultLocale" option "${options.defaultLocale}": expected a valid locale tag.`,
					code: INVALID_CONFIG_OPTION_CODE,
				});
			}
		} else {
			diagnostics.push({
				path: ["defaultLocale"],
				messageText: 'Invalid "defaultLocale" option: expected a non-empty string.',
				code: INVALID_CONFIG_OPTION_CODE,
			});
		}
	}

	let useIsolating: boolean | undefined;
	if (options.useIsolating !== undefined) {
		if (typeof options.useIsolating === "boolean") {
			useIsolating = options.useIsolating;
		} else {
			diagnostics.push({
				path: ["useIsolating"],
				messageText: 'Invalid "useIsolating" option: expected a boolean.',
				code: INVALID_CONFIG_OPTION_CODE,
			});
		}
	}

	return {
		sharedTerms,
		...(defaultLocale !== undefined ? { defaultLocale } : {}),
		...(useIsolating !== undefined ? { useIsolating } : {}),
		diagnostics,
	};
}

/**
 * Format configuration option diagnostics into a human-readable error message.
 */
export function formatConfigOptionDiagnostics(
	diagnostics: readonly ConfigOptionDiagnostic[],
): string {
	return diagnostics
		.map((diag) => {
			const location = diag.path.length > 0 ? ` (${diag.path.join(".")})` : "";
			return `[fluent]${location} ${diag.messageText}`;
		})
		.join("\n");
}

export function resolveFluentConfig({
	contentMappers,
	declaringConfigPath,
	configFiles,
}: ExtendedContentMappers): LoadedFluentConfig {
	if (!Array.isArray(contentMappers) || declaringConfigPath === undefined) {
		return { sharedTerms: [], diagnostics: [], configFiles };
	}

	const baseDir = path.dirname(declaringConfigPath);
	const configDir = configFiles[0] !== undefined ? path.dirname(configFiles[0]) : baseDir;
	for (const entry of contentMappers) {
		if (isPlainObject(entry) && entry.package === "fluent-content-mapper") {
			const validated = validateAndResolveFluentOptions(entry.options, baseDir, configDir);
			return {
				...validated,
				declaringConfigPath,
				configFiles,
			};
		}
	}

	return { sharedTerms: [], diagnostics: [], declaringConfigPath, configFiles };
}

/**
 * Compute a deterministic non-empty fingerprint for `dynamicConfig` projects.
 */
export function computeConfigIdentity(files: readonly SharedTermFile[]): string {
	if (files.length === 0) {
		return "default";
	}
	const hash = createHash("sha256");
	for (const file of files) {
		hash.update(file.locale ?? "");
		hash.update("\0");
		hash.update(file.path);
		hash.update("\0");
		hash.update(file.source);
		hash.update("\0");
	}
	return hash.digest("hex");
}

export interface FluentPluginOptions {
	tsconfig?: string;
	sharedTerms?: SharedTermsOption;
	defaultLocale?: string;
	useIsolating?: boolean;
}

export function usesTsconfig(options: FluentPluginOptions = {}): boolean {
	return (
		options.sharedTerms === undefined ||
		options.defaultLocale === undefined ||
		options.useIsolating === undefined
	);
}

export function mergeCompilerOptions(
	config: ValidatedFluentOptions,
	options: FluentPluginOptions | undefined,
	projectRoot: string,
) {
	const explicit = validateAndResolveFluentOptions(options, projectRoot);
	const inherited = config.diagnostics.filter(({ path: [key] }) => {
		if (key === "sharedTerms" || key === "defaultLocale" || key === "useIsolating") {
			return options?.[key] === undefined;
		}
		return true;
	});
	const diagnostics = [...inherited, ...explicit.diagnostics];
	if (diagnostics.length > 0) throw new Error(formatConfigOptionDiagnostics(diagnostics));
	return {
		sharedTerms: options?.sharedTerms === undefined ? config.sharedTerms : explicit.sharedTerms,
		defaultLocale: explicit.defaultLocale ?? config.defaultLocale,
		useIsolating: explicit.useIsolating ?? config.useIsolating,
	};
}
