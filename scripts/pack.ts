import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

export async function pack(directory: string) {
	const pnpm = process.env.npm_execpath;
	if (!pnpm) throw new Error("Run this package check with pnpm.");
	const archive = path.join(directory, "package.tgz");
	const { stdout, stderr } = await promisify(execFile)(pnpm, ["pack", "--out", archive], {
		env: { ...process.env, FLUENT_CONTENT_MAPPER_PACK_ARCHIVE: archive },
		maxBuffer: 64 * 1024 * 1024,
	});
	process.stdout.write(stdout);
	process.stderr.write(stderr);
	return archive;
}
