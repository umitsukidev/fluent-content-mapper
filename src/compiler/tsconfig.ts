import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { parse as parseJsoncTree, printParseErrorCode, type ParseError } from "jsonc-parser";

export interface ExtendedContentMappers {
	contentMappers: unknown;
	declaringConfigPath?: string;
	configFiles: string[];
}

function isFile(filePath: string): boolean {
	try {
		return statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function canonicalizeConfigPath(filePath: string): string {
	const resolved = path.resolve(filePath);
	try {
		return realpathSync(resolved);
	} catch {
		return resolved;
	}
}

function isPathSpecifier(specifier: string): boolean {
	return (
		path.isAbsolute(specifier) ||
		specifier === "." ||
		specifier === ".." ||
		specifier.startsWith("./") ||
		specifier.startsWith("../")
	);
}

function resolveRelativeConfigPath(specifier: string, fromFile: string): string | null {
	const resolved = path.resolve(path.dirname(fromFile), specifier);
	if (isFile(resolved)) {
		return resolved;
	}
	if (!resolved.endsWith(".json") && isFile(`${resolved}.json`)) {
		return `${resolved}.json`;
	}
	const dirConfig = path.join(resolved, "tsconfig.json");
	if (isFile(dirConfig)) {
		return dirConfig;
	}
	return null;
}

function tryPackageResolve(requireFn: NodeJS.Require, specifier: string): string | null {
	try {
		const resolved = requireFn.resolve(specifier);
		return isFile(resolved) ? resolved : null;
	} catch {
		return null;
	}
}

function resolvePackageConfigPath(specifier: string, fromFile: string): string | null {
	const requireFn = createRequire(path.resolve(fromFile));
	const direct = tryPackageResolve(requireFn, specifier);
	if (direct && (specifier.endsWith(".json") || direct.endsWith(".json"))) {
		return direct;
	}
	if (!specifier.endsWith(".json")) {
		const withExtension = tryPackageResolve(requireFn, `${specifier}.json`);
		if (withExtension) {
			return withExtension;
		}
		const asDirectory = tryPackageResolve(requireFn, `${specifier}/tsconfig.json`);
		if (asDirectory) {
			return asDirectory;
		}
	}
	return direct;
}

function resolveExtendsPath(specifier: string, fromFile: string): string {
	if (specifier.length === 0) {
		throw new Error(`Invalid empty tsconfig extends entry in ${fromFile}`);
	}
	const resolved = isPathSpecifier(specifier)
		? resolveRelativeConfigPath(specifier, fromFile)
		: resolvePackageConfigPath(specifier, fromFile);
	if (resolved === null) {
		throw new Error(`Cannot resolve tsconfig extends "${specifier}" from ${fromFile}`);
	}
	return resolved;
}

/**
 * Parse JSONC text into a top-level object, supporting comments, trailing commas, UTF-8 BOM, and CR-only line endings.
 */
export function parseJsonc(input: string, filePath?: string): Record<string, unknown> {
	const normalized = input.startsWith("\uFEFF") ? input.slice(1) : input;
	const errors: ParseError[] = [];
	const parsed: unknown = parseJsoncTree(normalized, errors, {
		allowTrailingComma: true,
		disallowComments: false,
		allowEmptyContent: true,
	});
	const location = filePath ? ` (${filePath})` : "";
	if (errors.length > 0) {
		const first = errors[0]!;
		throw new Error(
			`Invalid JSONC${location}: ${printParseErrorCode(first.error)} at offset ${first.offset}`,
		);
	}
	if (parsed === undefined) {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Invalid JSONC${location}: expected a top-level JSON object`);
	}
	return parsed as Record<string, unknown>;
}

/**
 * Read a `tsconfig.json` and resolve its `extends` chain to obtain the effective `contentMappers` declaration and all visited config files.
 */
export function readExtendedContentMappers(tsconfigPath: string): ExtendedContentMappers {
	const resolvedRoot = path.resolve(tsconfigPath);
	if (!existsSync(resolvedRoot)) {
		return { contentMappers: undefined, configFiles: [resolvedRoot] };
	}

	const configFiles: string[] = [];
	const seenConfigFiles = new Set<string>();
	const visiting = new Set<string>();
	let contentMappers: unknown = undefined;
	let declaringConfigPath: string | undefined;

	function visit(filePath: string): void {
		const resolvedPath = path.resolve(filePath);
		const canonical = canonicalizeConfigPath(resolvedPath);
		if (visiting.has(canonical)) {
			throw new Error(`Circular tsconfig extends detected at ${resolvedPath}`);
		}
		if (!seenConfigFiles.has(canonical)) {
			seenConfigFiles.add(canonical);
			configFiles.push(resolvedPath);
		}
		visiting.add(canonical);
		try {
			const raw = readFileSync(resolvedPath, "utf8");
			const parsed = parseJsonc(raw, resolvedPath);
			const extendsValue = parsed.extends;
			if (typeof extendsValue === "string") {
				visit(resolveExtendsPath(extendsValue, resolvedPath));
			} else if (Array.isArray(extendsValue)) {
				for (const item of extendsValue) {
					if (typeof item !== "string") {
						throw new Error(`Invalid tsconfig extends entry in ${resolvedPath}`);
					}
					visit(resolveExtendsPath(item, resolvedPath));
				}
			} else if (extendsValue !== undefined) {
				throw new Error(`Invalid tsconfig extends value in ${resolvedPath}`);
			}

			if (Object.hasOwn(parsed, "contentMappers")) {
				contentMappers = parsed.contentMappers;
				declaringConfigPath = resolvedPath;
			}
		} finally {
			visiting.delete(canonical);
		}
	}

	visit(resolvedRoot);
	return {
		contentMappers,
		...(declaringConfigPath !== undefined ? { declaringConfigPath } : {}),
		configFiles,
	};
}
