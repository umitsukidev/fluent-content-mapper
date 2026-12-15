import { compileFtlToTs, type FtlDiagnostic, type SharedTermFile } from "#compiler/core/index.js";

import { resolveProject, type OpenProjectParams } from "./project.js";

interface TransformParams {
	fileName: string;
	content: string;
	projectHandle: string;
}

interface ProjectState {
	sharedTermFiles: SharedTermFile[];
}

/** Create an in-memory TypeScript 7.1 Content Mapper session. */
export function createMapperSession(
	open: (params: OpenProjectParams) => ReturnType<typeof resolveProject> = resolveProject,
) {
	const projects = new Map<string, ProjectState>();

	function handleOpenProject(params: OpenProjectParams) {
		const { files, response } = open(params);
		projects.set(params.projectHandle, { sharedTermFiles: files });
		return response;
	}

	function handleTransform(params: TransformParams): {
		text: string;
		extension: ".ts";
		mappings: [number, number, number, number, number][];
		diagnostics: FtlDiagnostic[];
	} {
		const project = projects.get(params.projectHandle);
		const output = compileFtlToTs({
			fileName: params.fileName,
			source: params.content,
			sharedTerms: project?.sharedTermFiles ?? [],
		});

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
