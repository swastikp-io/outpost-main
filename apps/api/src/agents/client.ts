import {
  AgentSpecialistDescriptorSchema,
  SpecialistExecutionResultSchema,
  SpecialistIdSchema,
  type AgentSpecialistDescriptor,
  type SpecialistExecutionRequest,
  type SpecialistExecutionResult,
  type SpecialistId,
} from "@outpost/shared";
import { z } from "zod";

export type AgentsClientErrorCode = "HTTP_ERROR" | "TIMEOUT" | "ABORTED" | "NETWORK_ERROR";

export class AgentsClientError extends Error {
  readonly status: number;
  readonly code: AgentsClientErrorCode;

  constructor(
    status: number,
    message: string,
    code: AgentsClientErrorCode = status > 0 ? "HTTP_ERROR" : "NETWORK_ERROR",
  ) {
    super(message);
    this.name = "AgentsClientError";
    this.status = status;
    this.code = code;
  }
}

export interface AgentsRequestOptions {
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
}

export interface AgentsClientLike {
  listSpecialists(options?: AgentsRequestOptions): Promise<AgentSpecialistDescriptor[]>;
  execute(
    specialistId: SpecialistId,
    request: SpecialistExecutionRequest,
    options?: AgentsRequestOptions,
  ): Promise<SpecialistExecutionResult>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const WireDescriptorSchema = z.object({
  specialist_id: SpecialistIdSchema,
  display_name: z.string(),
  purpose: z.string(),
  version: z.string().optional(),
  disciplines: z.array(z.string()).optional(),
  supporting_modules: z.array(z.string()).optional(),
  task_types: z.array(z.string()),
  deterministic: z.literal(true),
  uses_external_llm: z.literal(false),
});

const WireResultSchema = z.object({
  execution_status: z.enum(["succeeded", "failed"]),
  specialist_name: z.string(),
  task_id: z.string(),
  structured_output: z.record(z.string(), z.unknown()),
  evidence_sources: z.array(
    z.object({
      reference: z.string(),
      source_type: z.string(),
      note: z.string(),
      supported_claims: z.array(z.string()).optional(),
    }),
  ),
  assumptions: z.array(z.string()),
  limitations: z.array(z.string()),
  recommendations: z.array(z.string()),
  execution_metrics: z.record(z.string(), z.number()),
});

/**
 * HTTP client for the deterministic Python specialist service. Calls are
 * authenticated with the shared internal token header; no Supabase
 * credentials or company data beyond the scoped execution envelope cross
 * this boundary.
 */
export class AgentsClient implements AgentsClientLike {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly internalToken: string | undefined,
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
    private readonly timeoutMs = 30_000,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async requestJson(
    path: string,
    init?: RequestInit,
    options?: AgentsRequestOptions,
  ): Promise<unknown> {
    const externalSignal = options?.signal;
    if (externalSignal?.aborted) {
      throw new AgentsClientError(0, "Agents request was aborted.", "ABORTED");
    }

    const effectiveTimeoutMs = options?.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const state: { abortKind: "external" | "timeout" | null } = { abortKind: null };

    const onExternalAbort = () => {
      state.abortKind = "external";
      controller.abort(externalSignal?.reason);
    };
    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const timer = setTimeout(() => {
      state.abortKind = "timeout";
      controller.abort(
        new Error(`Agents request timed out after ${String(effectiveTimeoutMs)}ms.`),
      );
    }, effectiveTimeoutMs);

    try {
      const headers = new Headers(init?.headers);
      if (this.internalToken) headers.set("x-outpost-internal-token", this.internalToken);
      if (init?.body) headers.set("content-type", "application/json");
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const detail =
          typeof json === "object" && json !== null && "detail" in json
            ? String(json.detail)
            : `Agents service request failed with status ${String(response.status)}.`;
        throw new AgentsClientError(response.status, detail, "HTTP_ERROR");
      }
      return json;
    } catch (error) {
      if (error instanceof AgentsClientError) throw error;
      if (state.abortKind === "external" || externalSignal?.aborted) {
        throw new AgentsClientError(0, "Agents request was aborted.", "ABORTED");
      }
      if (state.abortKind === "timeout") {
        throw new AgentsClientError(
          0,
          `Agents service timed out after ${String(effectiveTimeoutMs)}ms.`,
          "TIMEOUT",
        );
      }
      throw new AgentsClientError(0, "Could not reach the agents service.", "NETWORK_ERROR");
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  async listSpecialists(options?: AgentsRequestOptions): Promise<AgentSpecialistDescriptor[]> {
    const json = await this.requestJson("/specialists", undefined, options);
    const parsed = z
      .object({ count: z.number(), specialists: z.array(WireDescriptorSchema) })
      .parse(json);
    return parsed.specialists.map((item) =>
      AgentSpecialistDescriptorSchema.parse({
        specialistId: item.specialist_id,
        displayName: item.display_name,
        purpose: item.purpose,
        ...(item.version !== undefined ? { version: item.version } : {}),
        ...(item.disciplines !== undefined ? { disciplines: item.disciplines } : {}),
        ...(item.supporting_modules !== undefined
          ? { supportingModules: item.supporting_modules }
          : {}),
        taskTypes: item.task_types,
        deterministic: item.deterministic,
        usesExternalLlm: item.uses_external_llm,
      }),
    );
  }

  async execute(
    specialistId: SpecialistId,
    request: SpecialistExecutionRequest,
    options?: AgentsRequestOptions,
  ): Promise<SpecialistExecutionResult> {
    const json = await this.requestJson(
      `/specialists/${specialistId}/execute`,
      {
        method: "POST",
        body: JSON.stringify({
          company_id: request.companyId,
          task_id: request.taskId,
          task_type: request.taskType,
          structured_input: request.structuredInput,
          company_context_reference: request.companyContextReference,
          execution_metadata: request.executionMetadata,
        }),
      },
      options,
    );
    const wire = WireResultSchema.parse(json);
    return SpecialistExecutionResultSchema.parse({
      executionStatus: wire.execution_status,
      specialistName: wire.specialist_name,
      taskId: wire.task_id,
      structuredOutput: wire.structured_output,
      evidenceSources: wire.evidence_sources.map((source) => ({
        reference: source.reference,
        sourceType: source.source_type,
        note: source.note,
        ...(source.supported_claims !== undefined
          ? { supportedClaims: source.supported_claims }
          : {}),
      })),
      assumptions: wire.assumptions,
      limitations: wire.limitations,
      recommendations: wire.recommendations,
      executionMetrics: wire.execution_metrics,
    });
  }
}
