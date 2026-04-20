import { mkdir, writeFile } from "fs/promises";
import path from "path";
import type { MapResult, MCPTool, MCPToolParam, AuthInfo } from "./mapper.js";

function authHeaderCode(auth: AuthInfo): string {
  if (auth.scheme === "bearer") {
    return `Authorization: \`Bearer \${process.env.${auth.envVar}!}\``;
  }
  if (auth.scheme === "apiKey" && auth.apiKeyHeader) {
    return `"${auth.apiKeyHeader}": process.env.${auth.envVar}!`;
  }
  return "";
}

function authCheckCode(auth: AuthInfo): string {
  return `if (!process.env.${auth.envVar}) {
  console.error("Error: ${auth.envVar} environment variable is required");
  process.exit(1);
}`;
}

function paramSchemaBlock(params: MCPToolParam[]): string {
  if (params.length === 0) return "{}";
  const lines = params.map((p) => {
    const z = p.required ? p.zodType : `${p.zodType}.optional()`;
    const desc = p.description
      ? `.describe(${JSON.stringify(p.description.slice(0, 200))})`
      : "";
    return `      ${JSON.stringify(p.jsonName)}: ${z}${desc}`;
  });
  return `{\n${lines.join(",\n")}\n    }`;
}

function fetchCallCode(tool: MCPTool, auth: AuthInfo): string {
  const pathParams = tool.parameters.filter((p) => p.source === "path");
  const queryParams = tool.parameters.filter((p) => p.source === "query");
  const headerParams = tool.parameters.filter((p) => p.source === "header");
  const bodyParam = tool.parameters.find((p) => p.source === "body");

  const argsAccess = (p: MCPToolParam) => `args[${JSON.stringify(p.jsonName)}]`;

  let urlExpr = `\`\${BASE_URL}${tool.path}\``;
  for (const p of pathParams) {
    const placeholder = `{${p.jsonName}}`;
    urlExpr = urlExpr.replace(
      placeholder,
      `\${encodeURIComponent(String(${argsAccess(p)}))}`
    );
  }

  const queryLines: string[] = [];
  if (queryParams.length > 0) {
    queryLines.push("    const __qs = new URLSearchParams();");
    for (const q of queryParams) {
      queryLines.push(
        `    if (${argsAccess(q)} !== undefined) __qs.set(${JSON.stringify(q.jsonName)}, String(${argsAccess(q)}));`
      );
    }
    queryLines.push("    const __qsStr = __qs.toString();");
    queryLines.push("    if (__qsStr) __url += (__url.includes('?') ? '&' : '?') + __qsStr;");
  }

  const headerLines: string[] = [
    `      "Accept": "application/json"`,
  ];
  if (auth.scheme !== "none") headerLines.push(`      ${authHeaderCode(auth)}`);
  if (bodyParam) headerLines.push(`      "Content-Type": "application/json"`);
  for (const h of headerParams) {
    headerLines.push(
      `      ...(${argsAccess(h)} !== undefined ? { ${JSON.stringify(h.jsonName)}: String(${argsAccess(h)}) } : {})`
    );
  }

  const bodyLine = bodyParam ? `      body: JSON.stringify(${argsAccess(bodyParam)} ?? {}),` : "";

  return `    let __url = ${urlExpr};
${queryLines.join("\n")}
    const __res = await fetch(__url, {
      method: "${tool.method}",
      headers: {
${headerLines.join(",\n")}
      },
${bodyLine ? bodyLine + "\n" : ""}    });
    const __text = await __res.text();
    if (!__res.ok) {
      return { content: [{ type: "text", text: \`HTTP \${__res.status}: \${__text}\` }] };
    }
    return { content: [{ type: "text", text: __text }] };`;
}

function toolBlock(tool: MCPTool, auth: AuthInfo): string {
  return `server.tool(
    ${JSON.stringify(tool.name)},
    ${JSON.stringify(tool.description)},
    ${paramSchemaBlock(tool.parameters)},
    async (args) => {
${fetchCallCode(tool, auth)}
    }
  );`;
}

function indexTs(map: MapResult): string {
  const toolBlocks = map.tools.map((t) => toolBlock(t, map.auth)).join("\n\n  ");
  return `#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

${authCheckCode(map.auth)}

const BASE_URL = ${JSON.stringify(map.baseUrl)};

const server = new McpServer({
  name: ${JSON.stringify(map.packageName.split("/").pop() ?? map.packageName)},
  version: "0.1.0",
});

  ${toolBlocks}

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
`;
}

function packageJson(map: MapResult): string {
  const short = map.packageName.split("/").pop() ?? map.packageName;
  return JSON.stringify(
    {
      name: map.packageName,
      version: "0.1.0",
      description: map.description,
      main: "dist/index.js",
      bin: { [short]: "dist/index.js" },
      type: "module",
      scripts: {
        build: "tsc",
        start: "node dist/index.js",
        dev: "tsc --watch",
      },
      keywords: ["mcp", short, "model-context-protocol", "ai-agent"],
      author: "Q <q@getqpro.com>",
      license: "MIT",
      files: ["dist", "README.md"],
      dependencies: {
        "@modelcontextprotocol/sdk": "^1.29.0",
        zod: "^4.3.6",
      },
      devDependencies: {
        "@types/node": "^22.19.17",
        typescript: "^5.9.3",
      },
      engines: { node: ">=18.0.0" },
    },
    null,
    2
  );
}

function tsconfig(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "Node16",
        moduleResolution: "node16",
        outDir: "dist",
        rootDir: "src",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        declaration: true,
        resolveJsonModule: true,
      },
      include: ["src/**/*"],
    },
    null,
    2
  );
}

function readme(map: MapResult): string {
  const short = map.packageName.split("/").pop() ?? map.packageName;
  return `# ${map.packageName}

${map.description}

Auto-generated by [@stackcurious/openapi-to-ts-mcp](https://github.com/stackcurious/openapi-to-ts-mcp).

## Install

\`\`\`bash
npm install -g ${map.packageName}
\`\`\`

## Setup

Set your access token:

\`\`\`bash
export ${map.auth.envVar}=...
\`\`\`

## Configure your MCP client

\`\`\`json
{
  "mcpServers": {
    "${short}": {
      "command": "npx",
      "args": ["${map.packageName}"],
      "env": { "${map.auth.envVar}": "..." }
    }
  }
}
\`\`\`

## Tools (${map.tools.length})

${map.tools.map((t) => `- \`${t.name}\` — ${t.description}`).join("\n")}

## License

MIT.
`;
}

function gitignore(): string {
  return `node_modules/\ndist/\n.DS_Store\n*.log\n`;
}

export async function emitPackage(map: MapResult, outDir: string): Promise<void> {
  await mkdir(path.join(outDir, "src"), { recursive: true });
  await writeFile(path.join(outDir, "package.json"), packageJson(map) + "\n");
  await writeFile(path.join(outDir, "tsconfig.json"), tsconfig() + "\n");
  await writeFile(path.join(outDir, ".gitignore"), gitignore());
  await writeFile(path.join(outDir, "README.md"), readme(map));
  await writeFile(path.join(outDir, "src/index.ts"), indexTs(map));
}
