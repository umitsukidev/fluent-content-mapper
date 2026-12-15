import type { SharedTermFile } from "./core/index.js";

/** Match physical files at the host boundary while keeping registered paths in compiler inputs. */
export function createSharedTermInput(
	files: SharedTermFile[],
	canonicalize: (file: string) => string,
) {
	const registrations = new Map<string, Set<string>>();
	for (const path of new Set(files.map((file) => file.path))) {
		const identity = canonicalize(path);
		const paths = registrations.get(identity) ?? new Set<string>();
		paths.add(path);
		registrations.set(identity, paths);
	}

	return function input(fileName: string, source: string) {
		const paths = registrations.size ? registrations.get(canonicalize(fileName)) : undefined;
		if (!paths) return { fileName, source, sharedTerms: files };

		// The core uses the active source for exact path matches. Other aliases of the
		// same file need the same edit without changing the cached project snapshot.
		const registered = paths.has(fileName)
			? fileName
			: (paths.values().next().value ?? fileName);
		const sharedTerms =
			paths.size === 1
				? files
				: files.map((file) =>
						file.path !== registered && paths.has(file.path)
							? { ...file, source }
							: file,
					);
		return { fileName: registered, source, sharedTerms };
	};
}
