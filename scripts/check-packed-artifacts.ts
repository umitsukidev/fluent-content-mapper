import { spawnSync } from "node:child_process";

const archive = process.env.FCM_PACK_ARCHIVE;
if (archive) {
	for (const entry of [
		"package/dist/generated/wasm/fluent_content_mapper_core_bg.wasm",
		"package/dist/THIRD_PARTY_LICENSES.txt",
	]) {
		const result = spawnSync("tar", ["-xOf", archive, entry], { maxBuffer: 64 * 1024 * 1024 });
		if (result.error) throw result.error;
		if (result.status !== 0 || !result.stdout.length) {
			throw new Error(
				`Missing or empty package artifact: ${entry}\n${result.stderr.toString()}`,
			);
		}
	}
}
