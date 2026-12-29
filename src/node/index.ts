import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createFluentCompiler, type FluentPluginOptions } from "#compiler/index.js";
import { isTargetFtlId, VIRTUAL_SHARED_TERMS_ID } from "#compiler/module-id.js";

export type { FluentPluginOptions };

export interface FluentNodeHooksHandle {
	deregister(): void;
	[Symbol.dispose](): void;
}

function stripUrlQueryAndHash(url: string): string {
	const [withoutHash] = url.split("#", 1);
	const [cleanUrl] = (withoutHash ?? url).split("?", 1);
	return cleanUrl ?? url;
}

let nextRegistrationId = 0;

/**
 * Register Node.js module hooks (`node:module` `registerHooks`) to import `.ftl` files directly at runtime.
 */
export function registerFluentHooks(options?: FluentPluginOptions): FluentNodeHooksHandle {
	const compiler = createFluentCompiler(options);
	const configUrl = pathToFileURL(compiler.getTsconfigPath()).href;
	const registrationId = ++nextRegistrationId;
	const virtualSharedTermsUrl = `fluent-content-mapper:shared-terms?id=${registrationId}&config=${encodeURIComponent(configUrl)}`;

	let disposed = false;
	const hooks = registerHooks({
		resolve(specifier, context, nextResolve) {
			if (specifier === VIRTUAL_SHARED_TERMS_ID) {
				return {
					url: virtualSharedTermsUrl,
					shortCircuit: true,
				};
			}
			// Resolve runtime dependencies of the virtual module from the consumer.
			if (context.parentURL === virtualSharedTermsUrl) {
				return nextResolve(specifier, { ...context, parentURL: configUrl });
			}
			return nextResolve(specifier, context);
		},
		load(url, context, nextLoad) {
			if (url === virtualSharedTermsUrl) {
				return {
					format: "module",
					source: compiler.loadSharedTermsModule(),
					shortCircuit: true,
				};
			}

			if (url.startsWith("file:")) {
				const cleanUrl = stripUrlQueryAndHash(url);
				const filePath = fileURLToPath(cleanUrl);
				const cleanFtlPath = isTargetFtlId(filePath);
				if (cleanFtlPath !== null) {
					const source = readFileSync(cleanFtlPath, "utf8");
					return {
						format: "module",
						source: compiler.compileFtl(cleanFtlPath, source),
						shortCircuit: true,
					};
				}
			}

			return nextLoad(url, context);
		},
	});

	function deregister(): void {
		if (disposed) {
			return;
		}
		disposed = true;
		hooks.deregister();
	}

	return {
		deregister,
		[Symbol.dispose]: deregister,
	};
}
