import { compileFtlToTs, type FtlDiagnostic } from "#compiler/core/index.js";
import { canonicalizePath } from "#compiler/files.js";
import { createSharedTermInput } from "#compiler/shared-term-input.js";

import { resolveProject, type OpenProjectParams } from "./project.js";

interface TransformParams {
	fileName: string;
	content: string;
	projectHandle: string;
}

/** Create an in-memory TypeScript 7.1 Content Mapper session. */
export function createMapperSession(
	open: (params: OpenProjectParams) => ReturnType<typeof resolveProject> = resolveProject,
	canonicalize: (file: string) => string = canonicalizePath,
) {
	const projects = new Map<string, ReturnType<typeof createSharedTermInput>>();

	function handleOpenProject(params: OpenProjectParams) {
		const { files, response } = open(params);
		projects.set(params.projectHandle, createSharedTermInput(files, canonicalize));
		return response;
	}

	function handleTransform(params: TransformParams): {
		text: string;
		extension: ".ts";
		mappings: [number, number, number, number, number][];
		diagnostics: FtlDiagnostic[];
	} {
		const input = projects.get(params.projectHandle);
		const output = compileFtlToTs(
			input?.(params.fileName, params.content) ?? {
				fileName: params.fileName,
				source: params.content,
			},
		);

		return {
			text: output.tsCode,
			extension: ".ts",
			mappings: output.mappings,
			diagnostics: output.diagnostics,
		};
	}

	function closeProject(projectHandle: string): null {
		projects.delete(projectHandle);
		return null;
	}

	return { openProject: handleOpenProject, transform: handleTransform, closeProject };
}
