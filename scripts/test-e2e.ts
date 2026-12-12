import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, cp, mkdtempDisposable, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { pack } from "./pack.ts";

await using directory = await mkdtempDisposable(path.resolve(".e2e-"));
const archive = await pack(directory.path);
const destination = path.join(directory.path, "node_modules/fluent-content-mapper");
await mkdir(destination, { recursive: true });
await promisify(execFile)("tar", ["-xf", archive, "-C", destination, "--strip-components=1"]);
// Prevent package self-references from resolving to the repository's own dist.
await writeFile(
	path.join(directory.path, "package.json"),
	JSON.stringify({ type: "module", private: true }),
);
const fixtures = path.join(directory.path, "fixtures");
await cp("e2e/fixtures", fixtures, { recursive: true });
const child = spawn("vitest", ["run", "--config", "e2e/vitest.config.ts"], {
	stdio: "inherit",
	env: {
		...process.env,
		FCM_E2E_ROOT: directory.path,
		FCM_E2E_TARGETS: process.argv.slice(2).join(","),
	},
});
const [code] = await once(child, "exit");
if (code !== 0) process.exitCode = code ?? 1;
