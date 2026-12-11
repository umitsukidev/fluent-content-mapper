import path from "node:path";

import type { Plugin } from "vite";

import {
	loadFluentConfigFromTsconfig,
	readSharedTermFiles,
	type ResolvedSharedTermEntry,
	resolveSharedTermsOption,
	type SharedTermsOption,
} from "./config.js";
import { compileFtlToJs, type FtlDiagnostic, generateSharedTermsJs } from "./wasm.js";

const VIRTUAL_SHARED_TERMS_ID = "virtual:fluent-content-mapper/shared-terms";
const RESOLVED_VIRTUAL_SHARED_TERMS_ID = "\0fluent-content-mapper:shared-terms";

export interface FluentPluginOptions {
	tsconfig?: string;
	sharedTerms?: SharedTermsOption;
	defaultLocale?: string;
	useIsolating?: boolean;
}

function offsetToLineColumn(source: string, utf16Offset: number): { line: number; column: number } {
	const clamped = Math.max(0, Math.min(utf16Offset, source.length));
	let line = 1;
	let column = 1;
	for (let i = 0; i < clamped; i += 1) {
		if (source[i] === "\n") {
			line += 1;
			column = 1;
		} else {
			column += 1;
		}
	}
	return { line, column };
}

function formatDiagnosticsError(
	fileName: string,
	source: string,
	diagnostics: readonly FtlDiagnostic[],
): string {
	return diagnostics
		.map((diag) => {
			const { line, column } = offsetToLineColumn(source, diag.start);
			return `[fluent] ${fileName}:${line}:${column}: ${diag.messageText}`;
		})
		.join("\n");
}

function isTargetFtlId(id: string): string | null {
	const [cleanId] = id.split("?", 1);
	if (!cleanId || cleanId.startsWith("\0") || !cleanId.endsWith(".ftl")) {
		return null;
	}
	return cleanId;
}

/**
 * Vite plugin that compiles `.ftl` files into tree-shakeable `@fluent/bundle` ES modules.
 */
export default function fluent(options?: FluentPluginOptions): Plugin {
	let projectRoot = process.cwd();
	let tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
	let resolvedSharedTerms: ResolvedSharedTermEntry[] = [];
	let resolvedDefaultLocale: string | undefined = options?.defaultLocale;
	let resolvedUseIsolating: boolean | undefined = options?.useIsolating;

	function refreshConfig(): void {
		const tsConfig = loadFluentConfigFromTsconfig(tsconfigPath);
		resolvedSharedTerms =
			options?.sharedTerms !== undefined
				? resolveSharedTermsOption(options.sharedTerms, projectRoot)
				: tsConfig.sharedTerms;
		resolvedDefaultLocale = options?.defaultLocale ?? tsConfig.defaultLocale;
		resolvedUseIsolating = options?.useIsolating ?? tsConfig.useIsolating;
	}

	return {
		name: "fluent-content-mapper",
		configResolved(config) {
			projectRoot = config.root;
			tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
			refreshConfig();
		},
		resolveId(id) {
			if (id === VIRTUAL_SHARED_TERMS_ID) {
				return RESOLVED_VIRTUAL_SHARED_TERMS_ID;
			}
			return null;
		},
		load(id) {
			if (id !== RESOLVED_VIRTUAL_SHARED_TERMS_ID) {
				return null;
			}
			const { files, missingPaths } = readSharedTermFiles(resolvedSharedTerms);
			if (missingPaths.length > 0) {
				throw new Error(`[fluent] Shared term file not found: ${missingPaths.join(", ")}`);
			}
			const out = generateSharedTermsJs({ sharedTerms: files });
			if (out.diagnostics.length > 0) {
				throw new Error(
					out.diagnostics.map((diag) => `[fluent] ${diag.messageText}`).join("\n"),
				);
			}
			return {
				code: out.jsCode,
				map: null,
				moduleSideEffects: false,
			};
		},
		transform(code, id) {
			const cleanId = isTargetFtlId(id);
			if (cleanId === null) {
				return null;
			}
			const { files, missingPaths } = readSharedTermFiles(resolvedSharedTerms);
			if (missingPaths.length > 0) {
				throw new Error(`[fluent] Shared term file not found: ${missingPaths.join(", ")}`);
			}
			const out = compileFtlToJs({
				fileName: cleanId,
				source: code,
				sharedTerms: files,
				...(resolvedUseIsolating !== undefined
					? { useIsolating: resolvedUseIsolating }
					: {}),
				...(resolvedDefaultLocale !== undefined
					? { defaultLocale: resolvedDefaultLocale }
					: {}),
			});
			if (out.diagnostics.length > 0) {
				throw new Error(formatDiagnosticsError(cleanId, code, out.diagnostics));
			}
			return {
				code: out.jsCode,
				map: null,
				moduleSideEffects: false,
			};
		},
		configureServer(server) {
			if (
				options?.sharedTerms === undefined ||
				options?.defaultLocale === undefined ||
				options?.useIsolating === undefined
			) {
				server.watcher.add(tsconfigPath);
			}
			for (const entry of resolvedSharedTerms) {
				server.watcher.add(entry.path);
			}

			function handleSharedChange(changedPath: string): void {
				const resolvedChanged = path.resolve(changedPath);
				const isTsconfig =
					(options?.sharedTerms === undefined ||
						options?.defaultLocale === undefined ||
						options?.useIsolating === undefined) &&
					resolvedChanged === tsconfigPath;
				const isSharedTerm = resolvedSharedTerms.some(
					(entry) => entry.path === resolvedChanged,
				);
				if (!isTsconfig && !isSharedTerm) {
					return;
				}

				if (isTsconfig) {
					refreshConfig();
					for (const entry of resolvedSharedTerms) {
						server.watcher.add(entry.path);
					}
				}

				const virtualMod = server.moduleGraph.getModuleById(
					RESOLVED_VIRTUAL_SHARED_TERMS_ID,
				);
				if (virtualMod) {
					server.moduleGraph.invalidateModule(virtualMod);
				}
				for (const mod of server.moduleGraph.idToModuleMap.values()) {
					if (mod.id && isTargetFtlId(mod.id) !== null) {
						server.moduleGraph.invalidateModule(mod);
					}
				}
				server.ws.send({ type: "full-reload" });
			}

			server.watcher.on("add", handleSharedChange);
			server.watcher.on("change", handleSharedChange);
			server.watcher.on("unlink", handleSharedChange);
		},
	};
}
