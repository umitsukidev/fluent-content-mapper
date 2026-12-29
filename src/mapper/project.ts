import { existsSync } from "node:fs";
import path from "node:path";

import {
	computeConfigIdentity,
	type ConfigOptionDiagnostic,
	type ReadSharedTermsResult,
	validateAndResolveFluentOptions,
} from "#compiler/config.js";
import { loadFluentConfigFromTsconfig, readSharedTermFiles } from "#compiler/files.js";

export interface OpenProjectParams {
	configFileName: string;
	projectHandle: string;
	options?: Record<string, unknown>;
	compilerOptions: unknown;
}

export function resolveProject(
	params: OpenProjectParams,
	io = {
		exists: (file: string) => existsSync(file),
		loadConfig: loadFluentConfigFromTsconfig,
		readSharedTerms: readSharedTermFiles,
	},
) {
	if (!io.exists(params.configFileName)) {
		throw new Error(`tsconfig file not found: ${params.configFileName}`);
	}
	const loaded = io.loadConfig(params.configFileName);
	const baseDir = path.dirname(loaded.declaringConfigPath ?? params.configFileName);
	const configDir = path.dirname(params.configFileName);

	const optionResult =
		params.options !== undefined
			? validateAndResolveFluentOptions(params.options, baseDir, configDir)
			: loaded;

	const terms = io.readSharedTerms(optionResult.sharedTerms);
	return {
		files: terms.files,
		response: projectResponse(optionResult.diagnostics, terms),
	};
}

function projectResponse(
	diagnostics: readonly ConfigOptionDiagnostic[],
	{ files, watchedFiles, missingPaths }: ReadSharedTermsResult,
) {
	const optionDiagnostics: ConfigOptionDiagnostic[] = [
		...diagnostics,
		...missingPaths.map<ConfigOptionDiagnostic>((missingPath) => ({
			path: ["sharedTerms"],
			messageText: `Shared term file not found: ${missingPath}`,
			code: 1007,
		})),
	];

	return {
		configIdentity: computeConfigIdentity(files),
		watchedFiles,
		...(optionDiagnostics.length > 0 ? { optionDiagnostics } : {}),
	};
}
