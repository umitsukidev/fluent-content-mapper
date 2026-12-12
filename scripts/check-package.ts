import { copyFile, mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { pack } from "./pack.ts";

await using temporary = await mkdtempDisposable(path.join(tmpdir(), "package-check-"));
const archive = await pack(temporary.path);
if (process.env.FLUENT_CONTENT_MAPPER_CI_ARCHIVE)
	await copyFile(archive, process.env.FLUENT_CONTENT_MAPPER_CI_ARCHIVE);
