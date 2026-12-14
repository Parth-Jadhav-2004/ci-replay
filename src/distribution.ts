import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Hash names as well as bytes. Never trust a version file in the destination.
export function fingerprint(contents: Map<string, Buffer>) {
  const records = [...contents.keys()]
    .sort()
    .map((file) => [
      file,
      createHash("sha256").update(contents.get(file)!).digest("hex"),
    ]);
  return createHash("sha256").update(JSON.stringify(records)).digest("hex");
}

// Reject extra directories, symlinks, special files and unpublished file names.
export function readTree(root: string, allowed?: string[]) {
  const contents = new Map<string, Buffer>();
  function visit(relative: string) {
    for (const name of readdirSync(join(root, relative))) {
      const file = relative ? relative + "/" + name : name;
      const path = join(root, file);
      const info = lstatSync(path);
      if (
        info.isDirectory() &&
        (!allowed || allowed.some((f) => f.startsWith(file + "/")))
      )
        visit(file);
      else if (info.isFile() && (!allowed || allowed.includes(file)))
        contents.set(file, readFileSync(path));
      else
        throw new Error(
          "Existing skill differs at " +
            path +
            ". Extra files and links are never replaced.",
        );
    }
  }
  visit("");
  return contents;
}
