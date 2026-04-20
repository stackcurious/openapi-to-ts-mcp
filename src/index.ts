#!/usr/bin/env node
/**
 * openapi-to-ts-mcp <openapi-url-or-path> <package-name> [output-dir]
 *
 * Generates a TypeScript MCP server package from an OpenAPI 3.x spec.
 * Output: a directory ready for `npm install && npm run build && npm publish --access public`.
 */

import path from "path";
import { loadSpec } from "./loader.js";
import { mapSpecToTools } from "./mapper.js";
import { emitPackage } from "./emitter.js";

async function main(): Promise<void> {
  const [, , specArg, packageName, outDirArg] = process.argv;

  if (!specArg || !packageName) {
    console.error(
      "Usage: openapi-to-ts-mcp <openapi-url-or-path> <package-name> [output-dir]\n" +
        "Example: openapi-to-ts-mcp https://api.example.com/openapi.json @stackcurious/example-mcp"
    );
    process.exit(1);
  }

  if (!packageName.startsWith("@")) {
    console.error("package-name must be scoped (start with @), e.g. @stackcurious/foo-mcp");
    process.exit(1);
  }

  const short = packageName.split("/").pop() ?? packageName;
  const outDir = outDirArg ?? path.join(process.cwd(), short);

  console.log(`→ Loading spec from ${specArg}`);
  const spec = await loadSpec(specArg);

  console.log(`→ Mapping ${Object.keys(spec.paths).length} paths to MCP tools`);
  const map = mapSpecToTools(spec, packageName);

  if (map.tools.length === 0) {
    console.error("No tools generated. Spec may have no operations or unsupported paths.");
    process.exit(1);
  }

  console.log(`→ Emitting ${map.tools.length} tools to ${outDir}`);
  await emitPackage(map, outDir);

  console.log(`\n✓ Done. Next:`);
  console.log(`  cd ${outDir}`);
  console.log(`  npm install`);
  console.log(`  npm run build`);
  console.log(`  ${map.auth.envVar}=... npm start    # smoke test`);
  console.log(`  npm publish --access public         # ship it`);
}

main().catch((err) => {
  console.error("Error:", err.message ?? err);
  process.exit(1);
});
