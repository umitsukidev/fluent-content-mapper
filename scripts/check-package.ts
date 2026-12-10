import { execFile } from "node:child_process";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run this package check with pnpm pack:check.");

await using temporary = await mkdtempDisposable(path.join(tmpdir(), "package-check-"));
const archive = path.join(temporary.path, "package.tgz");
const packArgs = ["pack", "--out", archive];
const isScript = /\.[cm]?js$/i.test(pnpm);
const { stdout, stderr } = await promisify(execFile)(
	isScript ? process.execPath : pnpm,
	isScript ? [pnpm, ...packArgs] : packArgs,
	{
		env: { ...process.env, FCM_PACK_ARCHIVE: archive },
		maxBuffer: 64 * 1024 * 1024,
	},
);
process.stdout.write(stdout);
process.stderr.write(stderr);
