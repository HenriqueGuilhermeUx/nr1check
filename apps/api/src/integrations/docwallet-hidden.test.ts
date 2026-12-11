import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  createDocWalletDocument, createDocWalletSignature, getDocWalletUsage,
  verifyDocWalletWebhook, parseDocWalletWebhookEvent, isDuplicateDocWalletEvent,
  workspaceLimitsForPlan,
} from "./docwallet-hidden.js";

const ENV = { DOCWALLET_HIDDEN_ENABLED: "true", DOCWALLET_BASE_URL: "https://dw.example", DOCWALLET_API_KEY: "dwsk_test.x" };
const base = { workspaceRef: "ws-1", planCode: "solo" as const, externalRef: "ref-1", title: "Doc", kind: "pgr" as const, contentText: "texto" };

function fakeFetch(capture: any[], status = 201, payload: any = { document: { id: "d1" }, signature: { id: "s1", status: "pending", parties: [] } }) {
  return async (url: any, init: any) => { capture.push({ url, init }); return { ok: status < 300, status, json: async () => payload }; };
}

test("flag off = zero rede", async () => {
  let calls = 0;
  await assert.rejects(createDocWalletDocument(base, { env: {}, fetchFn: (async () => { calls++; }) as any }), /nao habilitados/);
  assert.equal(calls, 0);
});

test("documento envia workspace_ref + workspace_limits do plano", async () => {
  const cap: any[] = [];
  await createDocWalletDocument(base, { env: ENV, fetchFn: fakeFetch(cap) as any });
  const body = JSON.parse(cap[0].init.body);
  assert.equal(body.workspace_ref, "ws-1");
  assert.deepEqual(body.workspace_limits, workspaceLimitsForPlan("solo"));
  assert.match(cap[0].init.headers["idempotency-key"], /:ws-1:document:ref-1$/);
});

test("icp sem pdf_base64 recusa antes da rede; com pdf passa", async () => {
  const cap: any[] = [];
  await assert.rejects(createDocWalletSignature({ ...base, parties: [{ name: "A", email: "a@b.c" }], signatureMode: "icp" },
    { env: ENV, fetchFn: fakeFetch(cap) as any }), /ICP exige pdfBase64/);
  assert.equal(cap.length, 0);
  const { contentText, ...rest } = base as any;
  await createDocWalletSignature({ ...rest, pdfBase64: "JVBERi0=", parties: [{ name: "A", email: "a@b.c" }], signatureMode: "icp" },
    { env: ENV, fetchFn: fakeFetch(cap) as any });
  assert.equal(JSON.parse(cap[0].init.body).pdf_base64, "JVBERi0=");
});

test("402 service_quota novo expoe scope/metric/limit/used/workspace/period", async () => {
  const cap: any[] = [];
  const payload = { code: "service_quota", scope: "workspace", metric: "icp", limit: 2, used: 2, workspace_ref: "ws-1", period: "2026-12", error: "quota" };
  await assert.rejects(createDocWalletDocument(base, { env: ENV, fetchFn: fakeFetch(cap, 402, payload) as any }),
    (e: any) => e.code === "quota_exceeded" && e.quota.scope === "workspace" && e.quota.metric === "icp" && e.quota.limit === 2 && e.quota.period === "2026-12");
});

test("usage por workspace na query", async () => {
  const cap: any[] = [];
  await getDocWalletUsage("ws-1", { env: ENV, fetchFn: fakeFetch(cap, 200, { usage: {}, quotas: {} }) as any, period: "2026-12" });
  assert.match(cap[0].url, /\/usage\?workspace_ref=ws-1&period=2026-12$/);
});

test("webhook HMAC + parse + dedupe eventId", async () => {
  const raw = JSON.stringify({ eventId: "signature.completed:s1", type: "signature.completed", signature: { id: "s1" } });
  const t = 1_700_000_000;
  const sig = createHmac("sha256", "segredo-teste").update(`${t}.${raw}`).digest("hex");
  assert.equal(verifyDocWalletWebhook(raw, `t=${t},v1=${sig}`, "segredo-teste", t), true);
  assert.equal(verifyDocWalletWebhook(raw + "x", `t=${t},v1=${sig}`, "segredo-teste", t), false);
  assert.equal(parseDocWalletWebhookEvent(raw)?.eventId, "signature.completed:s1");
  const seen = new Set<string>();
  const store = { has: (id: string) => seen.has(id), add: (id: string) => { seen.add(id); } };
  assert.equal(await isDuplicateDocWalletEvent("e1", store), false);
  assert.equal(await isDuplicateDocWalletEvent("e1", store), true);
});

test("LGPD: resposta individual recusada; kind fora da allowlist recusado", async () => {
  await assert.rejects(createDocWalletDocument({ ...base, answers: [{ q: 1 }] } as any, { env: ENV, fetchFn: fakeFetch([]) as any }), /nao permitido/);
  await assert.rejects(createDocWalletDocument({ ...base, kind: "respostas" } as any, { env: ENV, fetchFn: fakeFetch([]) as any }), /nao permitido/);
});

