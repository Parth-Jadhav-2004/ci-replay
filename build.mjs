import { build } from "esbuild";
import { writeFileSync, copyFileSync } from "node:fs";
import { z } from "zod";
import * as schema from "./src/schema.ts";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "skills/ci-replay/scripts/ci-replay.mjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: { js: "#!/usr/bin/env node" },
  minify: false,
  sourcemap: true,
  legalComments: "inline",
});
copyFileSync(
  "node_modules/zod/LICENSE",
  "skills/ci-replay/scripts/ZOD-LICENSE",
);
for (const name of ["input", "config"])
  writeFileSync(
    "skills/ci-replay/assets/" + name + ".schema.json",
    JSON.stringify(z.toJSONSchema(schema[name], { io: "input" }), null, 2) +
      "\n",
  );
