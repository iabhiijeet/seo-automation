import { z } from "zod";
import { aiGenerationOutputSchema } from "../shared/ai";

export interface JsonSchemaNode {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  format?: string;
  default?: unknown;
  anyOf?: JsonSchemaNode[];
}

/**
 * Derive a JSON Schema (strict-compatible: every property listed in `required`,
 * `additionalProperties: false`) directly from a zod schema. Descriptions come
 * from the same zod fields, so limits/meanings cannot drift from validation.
 */
export function zodToJsonSchema(schema: z.ZodTypeAny): JsonSchemaNode {
  return fromDef(schema, true);
}

function fromDef(schema: z.ZodTypeAny, strict: boolean): JsonSchemaNode {
  const def: any = (schema as any)._def;
  const description: string | undefined = typeof def.description === "string" ? def.description : undefined;
  const withDescription = (node: JsonSchemaNode): JsonSchemaNode =>
    description ? { ...node, description } : node;

  switch (def.typeName) {
    case "ZodDefault":
      return {
        ...fromDef(innerType(def), strict),
        ...(description ? { description } : {}),
        default: typeof def.defaultValue === "function" ? def.defaultValue() : def.defaultValue,
      };
    case "ZodOptional":
      return {
        ...fromDef(innerType(def), strict),
        ...(description ? { description } : {}),
      };
    case "ZodNullable":
      return { anyOf: [fromDef(innerType(def), strict), { type: "null" }], ...(description ? { description } : {}) };
    case "ZodString": {
      const node: JsonSchemaNode = { type: "string" };
      for (const check of def.checks ?? []) {
        if (check.kind === "min") node.minLength = check.value;
        if (check.kind === "max") node.maxLength = check.value;
        if (check.kind === "url" || check.kind === "uri") node.format = "uri";
      }
      return withDescription(node);
    }
    case "ZodNumber":
      return withDescription({ type: "number" });
    case "ZodBoolean":
      return withDescription({ type: "boolean" });
    case "ZodArray": {
      const node: JsonSchemaNode = { type: "array", items: fromDef(def.type, strict) };
      for (const check of def.checks ?? []) {
        if (check.kind === "min") node.minItems = check.value;
      }
      return withDescription(node);
    }
    case "ZodObject": {
      const shape = shapeOf(def);
      const properties: Record<string, JsonSchemaNode> = {};
      for (const [key, child] of Object.entries(shape)) {
        properties[key] = fromDef(child as z.ZodTypeAny, strict);
      }
      // In strict mode all keys must be present (the model uses "" / [] when empty).
      const required = strict
        ? Object.keys(shape)
        : Object.entries(shape)
            .filter(([, child]: [string, any]) => !isOptional(child))
            .map(([key]) => key);
      return withDescription({
        type: "object",
        properties,
        required,
        additionalProperties: false,
      });
    }
    case "ZodUnion":
      return withDescription({ anyOf: (def.options ?? []).map((o: z.ZodTypeAny) => fromDef(o, strict)) });
    case "ZodEnum":
      return withDescription({ type: "string", ...(def.values ? {} : {}) });
    default:
      return withDescription({});
  }
}

function innerType(def: any): z.ZodTypeAny {
  return typeof def.innerType === "function" ? def.innerType() : def.innerType;
}

function shapeOf(def: any): Record<string, z.ZodTypeAny> {
  return typeof def.shape === "function" ? def.shape() : def.shape;
}

function isOptional(schema: z.ZodTypeAny): boolean {
  const def: any = (schema as any)._def;
  if (def.typeName === "ZodOptional" || def.typeName === "ZodDefault") return true;
  return false;
}

/** Strip keywords Gemini's responseSchema does not accept. */
export function stripJsonSchemaExtras(node: JsonSchemaNode): JsonSchemaNode {
  const result: JsonSchemaNode = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "additionalProperties" || key === "default") continue;
    if (key === "properties" && value) {
      result.properties = Object.fromEntries(
        Object.entries(value as Record<string, JsonSchemaNode>).map(([k, v]) => [k, stripJsonSchemaExtras(v)])
      );
    } else if (key === "items" && value) {
      result.items = stripJsonSchemaExtras(value as JsonSchemaNode);
    } else if (key === "anyOf" && Array.isArray(value)) {
      result.anyOf = value.map((v) => stripJsonSchemaExtras(v as JsonSchemaNode));
    } else {
      (result as any)[key] = value;
    }
  }
  return result;
}

/** Concrete example values by zod path; every other value is derived from the schema. */
const EXAMPLE_BY_PATH: Record<string, unknown> = {
  seoTitle: "Example Brand Puppy Dog Food | Dry Food India",
  metaDescription: "Shop Example Brand Puppy Dog Food with clear product details and pack sizes.",
  primaryKeyword: "Example Brand Puppy Dog Food",
  secondaryKeywords: ["puppy dry food", "dog food online"],
  longTailQueries: ["example brand puppy food 4kg"],
  descriptionHtml: "<h2>About this product</h2><p>Use only details present in the supplied product data.</p>",
  shortDescriptionHtml: "<p>Short grounded product summary.</p>",
  imageAlt: "Example Brand Puppy Dog Food main product image",
  "faqs[]": { question: "What pack sizes are listed?", answer: "List only the pack sizes in the supplied product data." },
  "qa.category": "food / grocery",
  "qa.searchIntent": "transactional",
  "qa.sourcesUsed[]": "https://example.com/related/puppy-food-guide",
  "qa.linksUsed[]": "https://example.com/related/puppy-food-guide",
  "qa.linksExcluded[]": { url: "https://example.com/related/unrelated-toy", reason: "Not relevant to this product." },
  "qa.unverified[]": "No pack size stated in input",
  "qa.needsHumanReview[]": "Confirm unverified details before publishing",
};

/** Derive a concrete, schema-valid example object from the same zod schema. */
export function exampleFromZod(schema: z.ZodTypeAny, path = ""): unknown {
  const override = EXAMPLE_BY_PATH[path];
  if (override !== undefined) {
    if (Array.isArray(override) === false && typeof override === "object" && override !== null) {
      return structuredClone(override);
    }
    return override;
  }
  const def: any = (schema as any)._def;
  switch (def.typeName) {
    case "ZodDefault":
    case "ZodOptional":
      return exampleFromZod(innerType(def), path);
    case "ZodString": {
      let example = path.split(".").pop() ?? "example";
      for (const check of def.checks ?? []) {
        if (check.kind === "url" || check.kind === "uri") return "https://example.com/page";
        if (check.kind === "max" && example.length > check.value) example = example.slice(0, check.value);
      }
      return example || "example";
    }
    case "ZodNumber":
      return 1;
    case "ZodBoolean":
      return false;
    case "ZodArray": {
      const itemPath = `${path}[]`;
      const item = exampleFromZod(def.type, itemPath);
      return [item];
    }
    case "ZodObject": {
      const shape = shapeOf(def);
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(shape)) {
        const childPath = path ? `${path}.${key}` : key;
        out[key] = exampleFromZod(child as z.ZodTypeAny, childPath);
      }
      return out;
    }
    case "ZodUnion":
      return exampleFromZod(def.options?.[0], path);
    case "ZodEnum":
      return def.values?.[0] ?? "example";
    default:
      return "example";
  }
}

export const aiGenerationOutputJsonSchema = zodToJsonSchema(aiGenerationOutputSchema) as {
  type: "object";
  properties: Record<string, JsonSchemaNode>;
  required: string[];
  additionalProperties: boolean;
};

export const aiGenerationOutputExample = exampleFromZod(aiGenerationOutputSchema) as Record<string, unknown>;

/** Human-readable field guide auto-generated from the JSON Schema descriptions. */
export function formatFieldGuide(jsonSchema: JsonSchemaNode): string {
  const lines: string[] = [];
  for (const [key, prop] of Object.entries(jsonSchema.properties ?? {})) {
    lines.push(`- ${key}: ${prop.description ?? describeShape(prop)}`);
    if (prop.properties) {
      for (const [nestedKey, nested] of Object.entries(prop.properties)) {
        lines.push(`  - ${key}.${nestedKey}: ${nested.description ?? describeShape(nested)}`);
      }
    }
  }
  const arrayFields = listArrayFields(jsonSchema);
  lines.push("");
  lines.push(`Array fields (and their item types): ${arrayFields.join("; ")}`);
  lines.push("Fields that may be empty: seoTitle/metaDescription only if data is absent; descriptionHtml, shortDescriptionHtml and imageAlt may be omitted or empty; all array fields may be [].");
  lines.push("imageAlt is ONE string for the MAIN image (not an array).");
  return lines.join("\n");
}

function describeShape(node: JsonSchemaNode): string {
  if (node.type === "array") return `array of ${describeShape(node.items ?? {})}`;
  if (node.type === "object") return "object";
  return node.type ?? "value";
}

function listArrayFields(node: JsonSchemaNode, prefix = ""): string[] {
  const out: string[] = [];
  for (const [key, prop] of Object.entries(node.properties ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (prop.type === "array") out.push(`${path} (items: ${describeShape(prop.items ?? {})})`);
    if (prop.properties) out.push(...listArrayFields(prop, path));
  }
  return out;
}

/** Full contract block appended to the generation prompt. */
export function formatSchemaContract(
  jsonSchema = aiGenerationOutputJsonSchema,
  example = aiGenerationOutputExample
): string {
  return [
    "Return ONLY a JSON object with exactly these keys (no code fences, no extra keys, no commentary).",
    "Use empty strings for optional text fields and [] for empty array fields; include every key.",
    "",
    "Field guide (type, limits and meaning):",
    formatFieldGuide(jsonSchema),
    "",
    "JSON Schema:",
    JSON.stringify(jsonSchema, null, 2),
    "",
    "Concrete example (illustrative shape only — use the real product data above):",
    JSON.stringify(example, null, 2),
  ].join("\n");
}
