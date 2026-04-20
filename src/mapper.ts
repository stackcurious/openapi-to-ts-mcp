import type {
  OpenAPISpec,
  OpenAPIOperation,
  OpenAPIParameter,
  OpenAPISecurityScheme,
} from "./loader.js";

export interface MCPTool {
  name: string; // snake_case, prefixed with package short name
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; // e.g. /pets/{petId}
  description: string;
  parameters: MCPToolParam[]; // path + query + header + body fields, flattened
  hasBody: boolean;
}

export interface MCPToolParam {
  name: string; // js identifier (camelCase)
  source: "path" | "query" | "header" | "body";
  jsonName: string; // original name from spec (sent on the wire)
  required: boolean;
  description?: string;
  zodType: string; // e.g. "z.string()" or "z.number()"
  pathParam?: boolean; // for url interpolation
}

export interface AuthInfo {
  scheme: "bearer" | "apiKey" | "none";
  envVar: string;
  apiKeyHeader?: string; // for apiKey-in-header
  apiKeyQuery?: string; // for apiKey-in-query
}

export interface MapResult {
  packageName: string; // @stackcurious/<short>
  toolPrefix: string; // e.g. "polar"
  baseUrl: string;
  auth: AuthInfo;
  tools: MCPTool[];
  description: string;
}

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;
const MAX_TOOLS = 18;

function toolNameFromOp(op: OpenAPIOperation, method: string, path: string, prefix: string): string {
  const opId = op.operationId;
  if (opId) {
    // operationId like "subscriptions.list" or "listSubscriptions"
    const norm = opId
      .replace(/[.\/]/g, "_")
      .replace(/([a-z])([A-Z])/g, "$1_$2")
      .toLowerCase();
    return `${prefix}_${norm}`.slice(0, 64);
  }
  const cleanPath = path
    .replace(/\{[^}]+\}/g, "by_id")
    .replace(/\//g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/__+/g, "_");
  return `${prefix}_${method}_${cleanPath}`.slice(0, 64);
}

function jsIdent(name: string): string {
  // snake_case or kebab-case → camelCase, sanitize
  const out = name
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/_([a-z])/g, (_m, c) => c.toUpperCase())
    .replace(/^([0-9])/, "_$1");
  return out.length === 0 ? "_p" : out;
}

function zodFromSchema(schema?: { type?: string; enum?: string[]; format?: string }): string {
  if (!schema) return "z.unknown()";
  if (schema.enum && schema.enum.length > 0) {
    return `z.enum([${schema.enum.map((e) => JSON.stringify(e)).join(", ")}])`;
  }
  switch (schema.type) {
    case "string":
      if (schema.format === "date-time" || schema.format === "date") return "z.string()";
      if (schema.format === "email") return "z.string().email()";
      if (schema.format === "uri" || schema.format === "url") return "z.string().url()";
      return "z.string()";
    case "integer":
      return "z.number().int()";
    case "number":
      return "z.number()";
    case "boolean":
      return "z.boolean()";
    case "array":
      return "z.array(z.unknown())";
    case "object":
      return "z.record(z.string(), z.unknown())";
    default:
      return "z.unknown()";
  }
}

function detectAuth(spec: OpenAPISpec, prefix: string): AuthInfo {
  const schemes = spec.components?.securitySchemes ?? {};
  const upper = prefix.toUpperCase();
  const fallback: AuthInfo = { scheme: "bearer", envVar: `${upper}_ACCESS_TOKEN` };

  for (const s of Object.values(schemes) as OpenAPISecurityScheme[]) {
    if (s.type === "http" && (s.scheme === "bearer" || s.scheme === "Bearer")) {
      return { scheme: "bearer", envVar: `${upper}_ACCESS_TOKEN` };
    }
    if (s.type === "apiKey") {
      if (s.in === "header") {
        return { scheme: "apiKey", envVar: `${upper}_API_KEY`, apiKeyHeader: s.name };
      }
      if (s.in === "query") {
        return { scheme: "apiKey", envVar: `${upper}_API_KEY`, apiKeyQuery: s.name };
      }
    }
  }
  return fallback;
}

function paramsForOperation(op: OpenAPIOperation): MCPToolParam[] {
  const out: MCPToolParam[] = [];

  for (const p of op.parameters ?? []) {
    if (p.in === "cookie") continue; // cookie params not supported in MCP
    out.push({
      name: jsIdent(p.name),
      source: p.in,
      jsonName: p.name,
      required: p.required ?? p.in === "path",
      description: p.description,
      zodType: zodFromSchema(p.schema),
      pathParam: p.in === "path",
    });
  }

  if (op.requestBody) {
    out.push({
      name: "body",
      source: "body",
      jsonName: "body",
      required: op.requestBody.required ?? false,
      description: "Request body (JSON object).",
      zodType: "z.record(z.string(), z.unknown())",
    });
  }

  return out;
}

export function mapSpecToTools(spec: OpenAPISpec, packageName: string): MapResult {
  const shortName = packageName.split("/").pop() ?? packageName;
  const toolPrefix = shortName.replace(/[^a-z0-9]/gi, "_").toLowerCase().slice(0, 16);

  const baseUrl = spec.servers?.[0]?.url ?? "https://api.example.com";
  const auth = detectAuth(spec, toolPrefix);
  const tools: MCPTool[] = [];

  for (const [path, methods] of Object.entries(spec.paths)) {
    if (!methods) continue;
    for (const method of HTTP_METHODS) {
      const op = methods[method];
      if (!op) continue;
      const upperMethod = method.toUpperCase() as MCPTool["method"];
      const params = paramsForOperation(op);
      const description = (op.summary ?? op.description ?? `${upperMethod} ${path}`).slice(0, 256);
      tools.push({
        name: toolNameFromOp(op, method, path, toolPrefix),
        method: upperMethod,
        path,
        description,
        parameters: params,
        hasBody: params.some((p) => p.source === "body"),
      });
      if (tools.length >= MAX_TOOLS) break;
    }
    if (tools.length >= MAX_TOOLS) break;
  }

  return {
    packageName,
    toolPrefix,
    baseUrl,
    auth,
    tools,
    description:
      spec.info.description?.slice(0, 200) ??
      `MCP server wrapping the ${spec.info.title} API.`,
  };
}
