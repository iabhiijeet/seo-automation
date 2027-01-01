import { createHash } from "crypto";
import { prisma } from "../lib/db";
import { getDefaultProvider } from "../services/llm";
import type { LLMRequest } from "../services/llm/types";
import { buildInput } from "./inputBuilder";
import { AI_PROMPT_VERSION } from "./templates";
import { validateGeneration } from "./validators";
import { estimateCost } from "./cost";
import { scrubSecrets, toDebugOutput } from "../services/llm/redact";
import { LLMError } from "../services/llm/errors";
import { getLinkCandidates } from "../services/linkTargets";
import type { AiGenerationOutput } from "../shared";
import type { GenerationResult, SiteAIConfig } from "./types";

const PROMPT_VERSION = AI_PROMPT_VERSION;

function toSiteConfig(site: { name?: string | null; brandVoice?: string | null }): SiteAIConfig {
  return {
    language: undefined,
    tone: undefined,
    currency: undefined,
    storeName: site.name ?? undefined,
    brandVoice: site.brandVoice ?? undefined,
  };
}

function inputHash(
  itemId: string,
  snapshotId: string,
  product: unknown,
  links: unknown
): string {
  const payload = JSON.stringify({
    itemId,
    snapshotId,
    promptVersion: PROMPT_VERSION,
    product,
    links,
  });
  return createHash("sha256").update(payload).digest("hex");
}

export interface GenerationServiceOptions {
  siteId: string;
  productId: string; // item externalId
  dryRun?: boolean;
  force?: boolean;
  links?: Array<{ url: string; title?: string | null }>;
}

export interface DryRunResult {
  dryRun: true;
  system: string;
  user: string;
  links: Array<{ url: string; title?: string | null }>;
  schema: AiGenerationOutput;
}

export class GenerationService {
  private provider: ReturnType<typeof getDefaultProvider>;

  constructor(provider?: ReturnType<typeof getDefaultProvider>) {
    this.provider = provider ?? getDefaultProvider();
  }

  async run(opts: GenerationServiceOptions): Promise<GenerationResult | DryRunResult> {
    const { siteId, productId, dryRun = false, force = false, links: rawLinks = [] } = opts;

    const site = await prisma.site.findUnique({ where: { id: siteId } });
    if (!site) throw new Error(`Site not found: ${siteId}`);

    const item = await prisma.item.findFirst({
      where: { siteId, externalId: productId, contentType: "product" },
    });
    if (!item) throw new Error(`Product not found: ${productId} on site ${siteId}`);

    const snapshot = await prisma.snapshot.findFirst({
      where: { itemId: item.id },
      orderBy: { capturedAt: "asc" },
    });
    if (!snapshot) throw new Error(`No snapshot found for item ${item.id}`);

    const normalized = snapshot.normalized as unknown as import("../shared").NormalizedItem;
    const siteConfig = toSiteConfig(site);

    // Prefer resolved link targets from #15 when present; otherwise fall back to --links.
    let links = rawLinks.map((l) => ({ url: l.url, title: l.title ?? null }));
    const candidates = await getLinkCandidates(item.id, 8);
    if (candidates.length > 0) {
      links = candidates.map((c) => ({ url: c.url, title: c.anchorText }));
    }

    const hash = inputHash(item.id, snapshot.id, normalized, links);
    const { system, user } = buildInput(normalized, siteConfig, links);

    if (dryRun) {
      return { dryRun: true, system, user, links: rawLinks, schema: {} as AiGenerationOutput };
    }

    // Idempotency: latest GeneratedContent for the item with the same inputHash (stored in issues)
    if (!force) {
      const latest = await prisma.generatedContent.findFirst({
        where: { itemId: item.id },
        orderBy: { version: "desc" },
      });
      if (latest && latest.issues && typeof latest.issues === "object" && "inputHash" in latest.issues && (latest.issues as any).inputHash === hash) {
        return {
          output: (latest.fields as unknown as AiGenerationOutput),
          usage: { inputTokens: latest.tokensIn ?? 0, outputTokens: latest.tokensOut ?? 0 },
          model: latest.model,
          provider: latest.provider,
          latencyMs: 0,
          validatorResult: {
            passed: latest.status === "VALID",
            errors: ((latest.issues as any).errors ?? []) as string[],
            warnings: ((latest.issues as any).warnings ?? []) as string[],
            qa: (latest.fields as any).qa ?? {} as AiGenerationOutput["qa"],
          },
          costEstimate: ((latest.issues as any).costEstimate ?? null) as number | null,
          generatedContentId: latest.id,
        };
      }
    }

    const provider = this.provider;
    const schema = (await import("../shared/index.js")).aiGenerationOutputSchema;

    const req: LLMRequest = {
      system,
      prompt: user,
      jsonSchema: schema as any,
      purpose: `ai:generate:item=${item.id}`,
    };

    let result: GenerationResult;
    try {
      const res = await provider.generate(req);
      const parsed: unknown = res.parsed ?? (() => { try { return JSON.parse(res.text); } catch { return res.text; } })();
      const output = schema.parse(parsed);
      const validation = validateGeneration({ output, links, product: normalized });
      const costEstimate = estimateCost(res.provider, res.model, res.usage.inputTokens, res.usage.outputTokens);

      const latest = await prisma.generatedContent.findFirst({
        where: { itemId: item.id },
        orderBy: { version: "desc" },
      });
      const version = (latest?.version ?? 0) + 1;

      const issues = {
        inputHash: hash,
        errors: validation.errors,
        warnings: validation.warnings,
        unverified: validation.qa.unverified,
        costEstimate,
      };

      const content = await prisma.generatedContent.create({
        data: {
          itemId: item.id,
          version,
          fields: output as any,
          provider: res.provider,
          model: res.model,
          promptVersion: PROMPT_VERSION,
          tokensIn: res.usage.inputTokens,
          tokensOut: res.usage.outputTokens,
          issues: issues as any,
          status: validation.passed ? "VALID" : "INVALID",
        },
      });

      await prisma.item.update({
        where: { id: item.id },
        data: { status: validation.passed ? "AWAITING_APPROVAL" : "FAILED" },
      });

      result = {
        output,
        usage: res.usage,
        model: res.model,
        provider: res.provider,
        latencyMs: res.latencyMs,
        validatorResult: validation,
        costEstimate,
        generatedContentId: content.id,
      };
    } catch (err) {
      const latest = await prisma.generatedContent.findFirst({
        where: { itemId: item.id },
        orderBy: { version: "desc" },
      });
      const version = (latest?.version ?? 0) + 1;
      const rawMessage = err instanceof Error ? err.message : String(err);
      const message = scrubSecrets(rawMessage).slice(0, 1500);
      const llmErr = err instanceof LLMError ? err : null;
      const debugOutput = toDebugOutput(llmErr?.debugOutput);
      await prisma.generatedContent.create({
        data: {
          itemId: item.id,
          version,
          fields: {} as any,
          provider: llmErr?.provider ?? "unknown",
          model: llmErr?.model ?? "unknown",
          promptVersion: PROMPT_VERSION,
          ...(llmErr?.usage
            ? { tokensIn: llmErr.usage.inputTokens, tokensOut: llmErr.usage.outputTokens }
            : {}),
          issues: {
            inputHash: hash,
            errors: [message],
            costEstimate: null,
            ...(debugOutput ? { debugOutput, validationErrors: llmErr?.validationErrors ?? [] } : {}),
          } as any,
          status: "INVALID",
        },
      });
      await prisma.item.update({ where: { id: item.id }, data: { status: "FAILED", lastError: message } });
      throw err;
    }

    return result;
  }
}
