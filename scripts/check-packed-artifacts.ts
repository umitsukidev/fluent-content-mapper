import { spawnSync } from "node:child_process";

const SUBPATH_IMPORT_PATTERN = /(?:from|import\s*\()\s*["']#/;

function readTarEntry(archive: string, entry: string): Buffer {
	const result = spawnSync("tar", ["-xOf", archive, entry], { maxBuffer: 64 * 1024 * 1024 });
	if (result.error) throw result.error;
	if (result.status !== 0) {
		throw new Error(`Failed to read package artifact ${entry}: ${result.stderr.toString()}`);
	}
	return result.stdout;
}

const archive = process.env.FLUENT_CONTENT_MAPPER_PACK_ARCHIVE;
if (archive) {
	for (const entry of [
		"package/dist/generated/wasm/fluent_content_mapper_core_bg.wasm",
		"package/dist/THIRD_PARTY_LICENSES.txt",
	]) {
		const content = readTarEntry(archive, entry);
		if (!content.length) {
			throw new Error(`Missing or empty package artifact: ${entry}`);
		}
	}

	const listResult = spawnSync("tar", ["-tf", archive], { maxBuffer: 64 * 1024 * 1024 });
	if (listResult.error) throw listResult.error;
	if (listResult.status !== 0) {
		throw new Error(`Failed to list package artifacts: ${listResult.stderr.toString()}`);
	}

	const entries = listResult.stdout.toString("utf8").split(/\r?\n/).filter(Boolean);
	for (const entry of entries) {
		if (
			entry.startsWith("package/dist/") &&
			(entry.endsWith(".js") || entry.endsWith(".d.ts"))
		) {
			const text = readTarEntry(archive, entry).toString("utf8");
			if (SUBPATH_IMPORT_PATTERN.test(text)) {
				throw new Error(`Leaked internal subpath import "#" in packed artifact: ${entry}`);
			}
		}
	}
}
