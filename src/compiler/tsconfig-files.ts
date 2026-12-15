import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import {
	extractExtendsSpecifiers,
	parseJsonc,
	resolveContentMappersGraph,
	type ExtendedContentMappers,
	type TsconfigGraphNode,
} from "./tsconfig.js";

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
 * Read a `tsconfig.json` and resolve its `extends` chain to obtain the effective `contentMappers` declaration and all visited config files.
 */
export function readExtendedContentMappers(tsconfigPath: string): ExtendedContentMappers {
	const resolvedRoot = path.resolve(tsconfigPath);
	if (!existsSync(resolvedRoot)) {
		return { contentMappers: undefined, configFiles: [resolvedRoot] };
	}

	const graph = new Map<string, TsconfigGraphNode>();
	const rootKey = canonicalizeConfigPath(resolvedRoot);
	const queue: Array<{ key: string; filePath: string }> = [
		{ key: rootKey, filePath: resolvedRoot },
	];

	while (queue.length > 0) {
		const current = queue.shift()!;
		if (graph.has(current.key)) {
			continue;
		}
		const raw = readFileSync(current.filePath, "utf8");
		const parsed = parseJsonc(raw, current.filePath);
		const specifiers = extractExtendsSpecifiers(parsed, current.filePath);
		const extendsPaths: string[] = [];
		for (const specifier of specifiers) {
			const parentPath = path.resolve(resolveExtendsPath(specifier, current.filePath));
			const parentKey = canonicalizeConfigPath(parentPath);
			extendsPaths.push(parentKey);
			if (!graph.has(parentKey)) {
				queue.push({ key: parentKey, filePath: parentPath });
			}
		}
		graph.set(current.key, {
			path: current.filePath,
			extendsPaths,
			hasContentMappers: Object.hasOwn(parsed, "contentMappers"),
			contentMappers: parsed.contentMappers,
		});
	}

	return resolveContentMappersGraph(rootKey, graph);
}
