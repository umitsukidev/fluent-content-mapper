import path from "node:path";

import { type UnpluginContextMeta, type UnpluginOptions } from "unplugin";

import type { FluentCompiler } from "#compiler/index.js";
import { isTargetFtlId, VIRTUAL_SHARED_TERMS_ID } from "#compiler/module-id.js";

const PLUGIN_NAME = "fluent-content-mapper";
const ROLLUP_VIRTUAL_SHARED_TERMS_ID = "\0fluent-content-mapper:shared-terms";
const ROLLUP_LIKE_FRAMEWORKS = new Set(["vite", "rollup", "rolldown", "bun", "unloader"]);
const FTL_ID_PATTERN = /^[^\0]+\.ftl(?:\?.*)?$/;
const VIRTUAL_SPECIFIER_PATTERN = /^fluent-content-mapper\/shared-terms$/;
const ROLLUP_VIRTUAL_PATTERN = /^\0fluent-content-mapper:shared-terms$/;

interface WatchAwareContext {
	addWatchFile?: (id: string) => void;
}

function registerWatchTargets(
	context: WatchAwareContext | undefined,
	compiler: HookCompiler,
): void {
	if (typeof context?.addWatchFile !== "function") {
		return;
	}
	for (const target of compiler.getWatchTargets()) {
		context.addWatchFile(target);
	}
}

function viteFtlId(id: string): string | null {
	// Match Vite's asset plugin flags, including when combined with other queries.
	return /[?&](?:raw|url)(?:&|$)/.test(id) ? null : isTargetFtlId(id);
}

function createSideEffectFreeRollupHooks(
	compiler: HookCompiler,
	resolvedVirtualId: string,
	virtualFilterPattern: RegExp,
	resolveFtlId: typeof isTargetFtlId,
) {
	return {
		load: {
			filter: { id: virtualFilterPattern },
			handler(this: WatchAwareContext, id: string) {
				if (id !== resolvedVirtualId) {
					return null;
				}
				registerWatchTargets(this, compiler);
				return {
					code: compiler.loadSharedTermsModule(),
					map: null,
					moduleSideEffects: false,
				};
			},
		},
		transform: {
			filter: { id: FTL_ID_PATTERN },
			handler(this: WatchAwareContext, code: string, id: string) {
				const cleanId = resolveFtlId(id);
				if (cleanId === null) {
					return null;
				}
				registerWatchTargets(this, compiler);
				return {
					code: compiler.compileFtl(cleanId, code),
					map: null,
					moduleSideEffects: false,
				};
			},
		},
	};
}

export function createEsbuildHooks(
	compiler: HookCompiler,
): NonNullable<UnpluginOptions["esbuild"]> {
	return {
		config({ absWorkingDir }) {
			compiler.setProjectRoot(absWorkingDir ?? process.cwd());
		},
		setup(build) {
			// unplugin derives resolveDir from the module ID, which is not a file path.
			build.onLoad({ filter: VIRTUAL_SPECIFIER_PATTERN, namespace: PLUGIN_NAME }, () => {
				try {
					return {
						contents: compiler.loadSharedTermsModule(),
						loader: "js",
						resolveDir: path.dirname(compiler.getTsconfigPath()),
						watchFiles: compiler.getWatchTargets(),
					};
				} catch (error) {
					return {
						errors: [
							{
								text: error instanceof Error ? error.message : String(error),
							},
						],
						watchFiles: compiler.getWatchTargets(),
					};
				}
			});
		},
	};
}

type HookCompiler = Pick<
	FluentCompiler,
	| "getWatchTargets"
	| "loadSharedTermsModule"
	| "compileFtl"
	| "refreshConfig"
	| "handleFileChange"
	| "getTsconfigPath"
	| "setProjectRoot"
	| "isRelevantWatchPath"
>;

export function createFluentHooks(
	compiler: HookCompiler,
	framework: UnpluginContextMeta["framework"],
) {
	const isRollupLike = ROLLUP_LIKE_FRAMEWORKS.has(framework);
	const resolvedVirtualId = isRollupLike
		? ROLLUP_VIRTUAL_SHARED_TERMS_ID
		: VIRTUAL_SHARED_TERMS_ID;
	const virtualFilterPattern = isRollupLike ? ROLLUP_VIRTUAL_PATTERN : VIRTUAL_SPECIFIER_PATTERN;
	const resolveFtlId = framework === "vite" ? viteFtlId : isTargetFtlId;
	const rollupHooks = createSideEffectFreeRollupHooks(
		compiler,
		resolvedVirtualId,
		virtualFilterPattern,
		resolveFtlId,
	);

	function applyContext({ context }: { context: string }) {
		compiler.setProjectRoot(context);
	}

	return {
		name: PLUGIN_NAME,
		webpack: applyContext,
		rspack: applyContext,
		buildStart(this: WatchAwareContext) {
			// These adapters do not report individual changes through watchChange.
			if (framework === "bun" || framework === "esbuild") {
				compiler.refreshConfig();
			}
			if (framework !== "esbuild") {
				registerWatchTargets(this, compiler);
			}
		},
		watchChange(this: void, id) {
			compiler.handleFileChange(id);
		},
		resolveId: {
			filter: { id: VIRTUAL_SPECIFIER_PATTERN },
			handler(this: void, id) {
				if (id === VIRTUAL_SHARED_TERMS_ID) {
					return resolvedVirtualId;
				}
				return null;
			},
		},
		load: {
			filter: { id: virtualFilterPattern },
			handler(this: WatchAwareContext, id) {
				if (id !== resolvedVirtualId) {
					return null;
				}
				registerWatchTargets(this, compiler);
				return {
					code: compiler.loadSharedTermsModule(),
					map: null,
				};
			},
		},
		transform: {
			filter: { id: FTL_ID_PATTERN },
			handler(this: WatchAwareContext & { error(message: string): void }, code, id) {
				const cleanId = resolveFtlId(id);
				if (cleanId === null) {
					return null;
				}
				registerWatchTargets(this, compiler);
				try {
					return { code: compiler.compileFtl(cleanId, code), map: null };
				} catch (error) {
					if (framework !== "esbuild") throw error;
					// Returning a result preserves watchFiles while a shared file is missing.
					this.error(error instanceof Error ? error.message : String(error));
					return { code: "", map: null };
				}
			},
		},
		rollup: {
			// Rollup 5's ID filter rejects virtual module IDs containing "\0".
			load(this: WatchAwareContext, id: string) {
				return rollupHooks.load.handler.call(this, id);
			},
			transform: rollupHooks.transform,
		},
		rolldown: rollupHooks,
		vite: {
			enforce: "pre",
			...rollupHooks,
			configResolved(config) {
				compiler.setProjectRoot(config.root);
			},
			hotUpdate({ file, modules }) {
				if (!compiler.isRelevantWatchPath(file)) {
					return;
				}
				const affected = new Set(modules);
				const virtualMod = this.environment.moduleGraph.getModuleById(resolvedVirtualId);
				if (virtualMod) {
					affected.add(virtualMod);
				}
				for (const mod of this.environment.moduleGraph.idToModuleMap.values()) {
					if (mod.id && viteFtlId(mod.id) !== null) {
						affected.add(mod);
					}
				}
				return [...affected];
			},
		},
	} satisfies UnpluginOptions;
}
