/**
 * DocWallet "escondido" no MindCompliance (NR1Check) — cliente de servico (rodada 3, 11/12/2026).
 * INERTE: nenhum modulo importa este arquivo ainda; ligar exige fiar rota/UI
 * autenticada (workspace/plano da sessao, NUNCA do corpo) + chaves + staging.
 * DESLIGADO por padrao: sem DOCWALLET_HIDDEN_ENABLED=true, zero rede.
 *
 * Contrato backend docwallet-backend #41 (frente A, rodada 3):
 * - Auth Bearer dwsk_<prefix>.<segredo> (escopos); produto vem da chave.
 * - POST /api/service/v1/documents {title, content_text XOR pdf_base64,
 *   filename?, external_ref, workspace_ref, workspace_limits} — so guarda.
 * - POST /api/service/v1/signatures {title, content XOR pdf_base64, filename?,
 *   parties[{name,email?,phone?}], signature_mode: electronic|icp,
 *   external_ref, workspace_ref, workspace_limits}.
 *   ICP EXIGE pdf_base64 (validado aqui antes da rede).
 * - workspace_limits = franquia mensal do workspace derivada do plano de
 *   origem NESTE cliente ({documents, signatures, icp}; signatures =
 *   eletronicas). Backend impoe por workspace + teto da conta do produto.
 * - GET /api/service/v1/usage?workspace_ref=<ref>[&period=YYYY-MM]
 * - 402 {code:"service_quota", scope, metric, limit, used, workspace_ref,
 *   period} (parser aceita tambem o formato legado limit{kind,limit,used}).
 * - Webhook SOMENTE signature.completed: X-DocWallet-Signature
 *   t=<unix>,v1=<HMAC-SHA256 de "t.rawBody"> (janela 300s) +
 *   X-DocWallet-Event-Id; receptor DEVE deduplicar por eventId com
 *   persistencia (helper abaixo; Set em memoria nao basta multi-instancia).
 * - Idempotency-Key <=180 por conta, sem separar rota: namespace
 *   "<produto>:<workspace>:document|signature:<externalRef>".
 *
 * LGPD (regra dura): so o documento FINAL atravessa (PGR, laudo, relatorio
 * NR-1 consolidado, contrato). NUNCA respostas individuais da avaliacao
 * psicossocial nem dado de trabalhador identificavel — allowlist de kind +
 * recusa de chaves de resposta individual no input (teste cobre).
 * Envs server-only (so nomes): DOCWALLET_HIDDEN_ENABLED=false,
 * DOCWALLET_BASE_URL, DOCWALLET_API_KEY, DOCWALLET_WEBHOOK_SECRET.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const DOCWALLET_PRODUCT = "mindcompliance" as const;

/** Franquia mensal por workspace/plano de origem (docs/eletronicas/ICP).
 *  Custo ICP Lacuna ~R$ 0,50/assinatura. Proposta frente D — confirmar. */
export const DOCWALLET_PLAN_LIMITS = {
  solo: { documents: 100, electronicSignatures: 10, icpSignatures: 2 },
  pme_pro: { documents: 500, electronicSignatures: 30, icpSignatures: 6 },
  // Contador: sub-quota POR EMPRESA cliente (workspace = empresa);
  // teto total do contador (1000/60/20) e quota da conta no backend.
  contador_empresa: { documents: 100, electronicSignatures: 10, icpSignatures: 2 },
} as const;
export type DocWalletPlanCode = keyof typeof DOCWALLET_PLAN_LIMITS;
export type DocWalletWorkspaceLimits = { documents: number; signatures: number; icp: number };

export const DOCWALLET_DOCUMENT_KINDS = ["pgr", "laudo", "relatorio_nr1_consolidado", "contrato", "documento_final"] as const;
export type DocWalletDocumentKind = (typeof DOCWALLET_DOCUMENT_KINDS)[number];

const FORBIDDEN_KEYS = ["answers", "assessmentresponses", "assessment_responses", "respostas", "respostas_individuais", "workerid", "worker_id", "trabalhador_id", "employeeid", "employee_id", "cpf_trabalhador"];

export class DocWalletHiddenError extends Error {
  code: string; status?: number;
  quota?: { scope?: string; metric?: string; limit?: number; used?: number; workspaceRef?: string; period?: string };
  constructor(code: string, message: string, extra?: { status?: number; quota?: DocWalletHiddenError["quota"] }) {
    super(message); this.name = "DocWalletHiddenError"; this.code = code;
    this.status = extra?.status; this.quota = extra?.quota;
  }
}

type Env = Record<string, string | undefined>;
type FetchFn = typeof fetch;

export function docWalletHiddenEnabled(env: Env = process.env): boolean {
  return env.DOCWALLET_HIDDEN_ENABLED === "true";
}
export function docWalletHiddenConfigured(env: Env = process.env): boolean {
  return Boolean(env.DOCWALLET_BASE_URL && env.DOCWALLET_API_KEY);
}
export function workspaceLimitsForPlan(plan: DocWalletPlanCode): DocWalletWorkspaceLimits {
  const l = DOCWALLET_PLAN_LIMITS[plan];
  if (!l) throw new DocWalletHiddenError("invalid_input", `Plano sem franquia DocWallet: ${String(plan)}`);
  return { documents: l.documents, signatures: l.electronicSignatures, icp: l.icpSignatures };
}

/** LGPD: so documento final; nunca resposta individual. Recusa chaves proibidas em qualquer nivel do input. */
export function assertDocWalletPayloadAllowed(input: unknown): void {
  const seen = new Set<unknown>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.includes(k.toLowerCase()))
        throw new DocWalletHiddenError("forbidden_data", `Campo nao permitido atravessar para documentos: ${k}`);
      walk(val);
    }
  };
  walk(input);
}

function assertEnabledConfigured(env: Env) {
  if (!docWalletHiddenEnabled(env))
    throw new DocWalletHiddenError("disabled", "Documentos/assinaturas ainda nao habilitados neste produto.");
  if (!docWalletHiddenConfigured(env))
    throw new DocWalletHiddenError("not_configured", "Integracao de documentos nao configurada.");
}

function idempotencyKey(op: "document" | "signature", workspaceRef: string, externalRef: string): string {
  const key = `${DOCWALLET_PRODUCT}:${workspaceRef}:${op}:${externalRef}`;
  if (!workspaceRef?.trim() || !externalRef?.trim() || key.length > 180)
    throw new DocWalletHiddenError("invalid_input", "workspaceRef/externalRef vazios ou Idempotency-Key > 180.");
  return key;
}

async function serviceRequest(path: string, init: { method: string; body?: unknown; idempotencyKey?: string },
  opts: { env?: Env; fetchFn?: FetchFn }): Promise<any> {
  const env = opts.env ?? process.env;
  assertEnabledConfigured(env);
  const fetchFn = opts.fetchFn ?? fetch;
  const base = String(env.DOCWALLET_BASE_URL).replace(/\/$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${env.DOCWALLET_API_KEY}`,
  };
  if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
  const res = await fetchFn(`${base}${path}`, {
    method: init.method, headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const message = typeof body?.error === "string" ? body.error : `DocWallet respondeu ${res.status}.`;
  if (res.status === 402 && body?.code === "service_quota") {
    const legacy = body.limit && typeof body.limit === "object" ? body.limit : {};
    throw new DocWalletHiddenError("quota_exceeded", "Franquia mensal de documentos/assinaturas acabou.", {
      status: 402,
      quota: {
        scope: body.scope, metric: body.metric ?? legacy.kind,
        limit: typeof body.limit === "number" ? body.limit : legacy.limit,
        used: body.used ?? legacy.used,
        workspaceRef: body.workspace_ref, period: body.period,
      },
    });
  }
  if (res.status === 409) throw new DocWalletHiddenError("idempotency_conflict", message, { status: 409 });
  if (res.status === 401 || res.status === 403) throw new DocWalletHiddenError("upstream_auth", message, { status: res.status });
  if (res.status === 404) throw new DocWalletHiddenError("upstream_not_found_or_disabled", message, { status: 404 });
  throw new DocWalletHiddenError("upstream", message, { status: res.status });
}

function contentFields(input: { contentText?: string; pdfBase64?: string; filename?: string }) {
  const hasText = Boolean(input.contentText?.trim());
  const hasPdf = Boolean(input.pdfBase64);
  if (hasText === hasPdf)
    throw new DocWalletHiddenError("invalid_input", "Informe exatamente um de contentText ou pdfBase64.");
  return hasPdf
    ? { pdf_base64: input.pdfBase64, filename: input.filename ?? "documento.pdf" }
    : { content_text: input.contentText, ...(input.filename ? { filename: input.filename } : {}) };
}

export type CreateDocumentInput = {
  /** Workspace do cliente final, resolvido da sessao no servidor. */
  workspaceRef: string; planCode: DocWalletPlanCode;
  externalRef: string; title: string; kind: DocWalletDocumentKind;
  contentText?: string; pdfBase64?: string; filename?: string;
  
};

function validateCommon(input: CreateDocumentInput) {
  assertDocWalletPayloadAllowed(input);
  if (!DOCWALLET_DOCUMENT_KINDS.includes(input.kind))
    throw new DocWalletHiddenError("invalid_input", `Tipo de documento nao permitido: ${String(input.kind)}`);
  
  return workspaceLimitsForPlan(input.planCode);
}

/** POST /api/service/v1/documents — SO guarda (nao assina). */
export async function createDocWalletDocument(input: CreateDocumentInput,
  opts: { env?: Env; fetchFn?: FetchFn } = {}) {
  const workspace_limits = validateCommon(input);
  const body = await serviceRequest("/api/service/v1/documents", {
    method: "POST",
    idempotencyKey: idempotencyKey("document", input.workspaceRef, input.externalRef),
    body: { title: input.title, external_ref: input.externalRef,
      workspace_ref: input.workspaceRef, workspace_limits, ...contentFields(input) },
  }, opts);
  const d = body.document ?? {};
  return { documentId: String(d.id ?? ""), title: String(d.title ?? input.title),
    sha256: String(d.sha256 ?? ""), sizeBytes: Number(d.sizeBytes ?? 0),
    externalRef: d.externalRef ?? input.externalRef, workspaceRef: input.workspaceRef };
}

export type CreateSignatureInput = CreateDocumentInput & {
  parties: Array<{ name: string; email?: string; phone?: string }>;
  signatureMode: "electronic" | "icp";
};

/** POST /api/service/v1/signatures. ICP exige pdf_base64 (bytes reais). */
export async function createDocWalletSignature(input: CreateSignatureInput,
  opts: { env?: Env; fetchFn?: FetchFn } = {}) {
  const workspace_limits = validateCommon(input);
  if (!input.parties?.length || input.parties.some((p) => !p.name?.trim() || (!p.email && !p.phone)))
    throw new DocWalletHiddenError("invalid_input", "Informe ao menos uma parte com nome e e-mail ou telefone.");
  if (input.signatureMode === "icp" && !input.pdfBase64)
    throw new DocWalletHiddenError("invalid_input", "Assinatura ICP exige pdfBase64 (PDF real); texto nao serve.");
  const fields = contentFields(input);
  const { content_text, ...rest } = fields as any;
  const body = await serviceRequest("/api/service/v1/signatures", {
    method: "POST",
    idempotencyKey: idempotencyKey("signature", input.workspaceRef, input.externalRef),
    body: { title: input.title, signature_mode: input.signatureMode, parties: input.parties,
      external_ref: input.externalRef, workspace_ref: input.workspaceRef, workspace_limits,
      ...(content_text ? { content: content_text } : rest) },
  }, opts);
  const s = body.signature ?? {};
  return { signatureId: String(s.id ?? ""), status: String(s.status ?? "pending"),
    mode: String(s.mode ?? input.signatureMode), source: s.source ?? null,
    parties: Array.isArray(s.parties) ? s.parties : [], workspaceRef: input.workspaceRef };
}

/** GET /api/service/v1/usage?workspace_ref=...[&period=YYYY-MM] */
export async function getDocWalletUsage(workspaceRef: string,
  opts: { env?: Env; fetchFn?: FetchFn; period?: string } = {}) {
  if (!workspaceRef?.trim())
    throw new DocWalletHiddenError("invalid_input", "workspaceRef obrigatorio para usage por workspace.");
  const q = new URLSearchParams({ workspace_ref: workspaceRef });
  if (opts.period) q.set("period", opts.period);
  const body = await serviceRequest(`/api/service/v1/usage?${q.toString()}`, { method: "GET" }, opts);
  return { product: body.product, period: body.period, workspaceRef: body.workspace_ref ?? workspaceRef,
    usage: body.usage, quotas: body.quotas ?? body.limits };
}

export async function getDocWalletSignature(id: string, opts: { env?: Env; fetchFn?: FetchFn } = {}) {
  const body = await serviceRequest(`/api/service/v1/signatures/${encodeURIComponent(id)}`, { method: "GET" }, opts);
  return body.signature;
}

/** Webhook: X-DocWallet-Signature t=<unix>,v1=<HMAC de "t.rawBody">, 300s. */
export function verifyDocWalletWebhook(rawBody: string, header: string | null | undefined,
  secret: string | undefined, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((s) => {
    const i = s.indexOf("="); return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
  }));
  const t = Number(parts.t); const v1 = parts.v1 ?? "";
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > 300 || !/^[0-9a-f]{64}$/.test(v1)) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}

export type DocWalletWebhookEvent = {
  eventId: string; type: string; product?: string;
  signature?: { id: string; title?: string; status?: string; finalHash?: string; completedAt?: string | null };
};
export function parseDocWalletWebhookEvent(rawBody: string): DocWalletWebhookEvent | null {
  try {
    const e = JSON.parse(rawBody);
    if (!e || typeof e.eventId !== "string" || typeof e.type !== "string") return null;
    return e as DocWalletWebhookEvent;
  } catch { return null; }
}

/**
 * Dedupe por eventId. O receptor deve passar um store PERSISTENTE
 * (tabela com unique(event_id)); o Set padrao e so p/ teste/processo unico.
 * Retorna true se ja visto (ignorar), false se novo (processar e gravar).
 */
export async function isDuplicateDocWalletEvent(eventId: string,
  store: { has(id: string): Promise<boolean> | boolean; add(id: string): Promise<void> | void }): Promise<boolean> {
  if (await store.has(eventId)) return true;
  await store.add(eventId);
  return false;
}
