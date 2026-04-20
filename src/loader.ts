import { parse as parseYaml } from "yaml";

export interface OpenAPISpec {
  openapi: string;
  info: { title: string; description?: string; version: string };
  servers?: Array<{ url: string; description?: string }>;
  paths: Record<string, Record<string, OpenAPIOperation>>;
  components?: {
    securitySchemes?: Record<string, OpenAPISecurityScheme>;
  };
}

export interface OpenAPIOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: OpenAPIParameter[];
  requestBody?: { content?: Record<string, { schema?: unknown }>; required?: boolean };
  responses?: Record<string, { description?: string }>;
  security?: Array<Record<string, string[]>>;
}

export interface OpenAPIParameter {
  name: string;
  in: "query" | "path" | "header" | "cookie";
  required?: boolean;
  description?: string;
  schema?: { type?: string; enum?: string[]; format?: string };
}

export type OpenAPISecurityScheme =
  | { type: "http"; scheme: string; bearerFormat?: string }
  | { type: "apiKey"; in: "header" | "query" | "cookie"; name: string }
  | { type: "oauth2"; flows: Record<string, unknown> };

export async function loadSpec(urlOrPath: string): Promise<OpenAPISpec> {
  let raw: string;
  if (/^https?:\/\//.test(urlOrPath)) {
    const res = await fetch(urlOrPath, {
      headers: { Accept: "application/json, text/yaml, application/yaml" },
    });
    if (!res.ok) {
      throw new Error(`fetch ${urlOrPath} → ${res.status}`);
    }
    raw = await res.text();
  } else {
    const fs = await import("fs/promises");
    raw = await fs.readFile(urlOrPath, "utf8");
  }

  const trimmed = raw.trim();
  let spec: OpenAPISpec;
  if (trimmed.startsWith("{")) {
    spec = JSON.parse(trimmed) as OpenAPISpec;
  } else {
    spec = parseYaml(trimmed) as OpenAPISpec;
  }

  if (!spec.openapi || !spec.paths) {
    throw new Error("not a valid OpenAPI 3.x spec (missing openapi or paths)");
  }
  if (!spec.openapi.startsWith("3.")) {
    throw new Error(`only OpenAPI 3.x supported, got ${spec.openapi}`);
  }

  return spec;
}
