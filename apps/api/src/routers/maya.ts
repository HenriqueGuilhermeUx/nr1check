import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@nr1check/db";
import {
  assessmentCycles,
  companies,
  departmentRiskScores,
  employees,
  pgrReports,
  psychosocialDocuments,
  psychosocialFindings,
  psychosocialRiskInventory,
} from "@nr1check/db/schema";
import { router } from "../trpc";
import { paidProcedure } from "../security/billingAccess";

/**
 * Maya do MindCompliance / NR1Check — Fase 1 do ecossistema Alternative Ventures.
 *
 * Nível 0 responde / Nível 1 prepara (rascunhos para 1 toque de aprovação).
 * Nível 2 (execução interna) NÃO existe aqui: nada é enviado, publicado,
 * assinado ou cobrado pela Maya.
 *
 * O chat é um proxy autenticado para a função `mindcompliance-assistant` do
 * Staff (repo smart-bot-staff): a LLM vive lá; aqui só montamos o contexto
 * operacional da empresa e repassamos a resposta. Nenhum segredo vai para o
 * frontend: `STAFF_MINDCOMPLIANCE_SERVICE_KEY` vive só no servidor da API.
 *
 * LGPD (regra do mapeamento Fase 1): só atravessa o agregado — dados da
 * empresa, contagens, níveis de risco por dimensão, status de documentos/PGR
 * e próximos passos. NUNCA respostas individuais da avaliação psicossocial
 * (`assessmentResponses.answers` não é lido em nenhum ponto deste arquivo),
 * nunca nomes de trabalhadores, nunca conteúdo de documento.
 *
 * Acesso: mesma regra dos demais routers — só o dono da empresa
 * (`company.ownerId === ctx.user.id`). Plano pago (paidProcedure), igual ao
 * Dashboard que hospeda o card.
 */

const companyIdInput = z.object({ companyId: z.number().int().positive() });

const historyItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(6000),
});

type GroupCount = { key: string | null; total: number };

function toRecord(rows: GroupCount[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    if (row.key) out[row.key] = Number(row.total);
  }
  return out;
}

async function assertCompanyOwner(userId: number, companyId: number) {
  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (!company || company.ownerId !== userId) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return company;
}

async function buildContext(companyId: number) {
  const [company] = await db
    .select({
      id: companies.id,
      name: companies.name,
      plan: companies.stripePlan,
      pgrDueDate: companies.pgrDueDate,
      onboardingCompleted: companies.onboardingCompleted,
    })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);

  if (!company) throw new TRPCError({ code: "NOT_FOUND" });

  const [employeeRows, cycleRows, cycleCountRows, findingRows, inventoryRows, documentRows, pgrRows] =
    await Promise.all([
      db.select({ id: employees.id }).from(employees).where(eq(employees.companyId, companyId)),
      db
        .select()
        .from(assessmentCycles)
        .where(eq(assessmentCycles.companyId, companyId))
        .orderBy(desc(assessmentCycles.id))
        .limit(1),
      db
        .select({ total: count() })
        .from(assessmentCycles)
        .where(eq(assessmentCycles.companyId, companyId)),
      db
        .select({ key: psychosocialFindings.riskLevel, total: count() })
        .from(psychosocialFindings)
        .where(eq(psychosocialFindings.companyId, companyId))
        .groupBy(psychosocialFindings.riskLevel),
      db
        .select()
        .from(psychosocialRiskInventory)
        .where(eq(psychosocialRiskInventory.companyId, companyId)),
      db
        .select({ key: psychosocialDocuments.status, total: count() })
        .from(psychosocialDocuments)
        .where(eq(psychosocialDocuments.companyId, companyId))
        .groupBy(psychosocialDocuments.status),
      db
        .select({ key: pgrReports.status, total: count() })
        .from(pgrReports)
        .where(eq(pgrReports.companyId, companyId))
        .groupBy(pgrReports.status),
    ]);

  const latestCycle = cycleRows[0];
  const riskByLevel: Record<string, number> = {};
  if (latestCycle) {
    const deptScores = await db
      .select({ key: departmentRiskScores.overallRisk, total: count() })
      .from(departmentRiskScores)
      .where(eq(departmentRiskScores.cycleId, latestCycle.id))
      .groupBy(departmentRiskScores.overallRisk);
    Object.assign(riskByLevel, toRecord(deptScores));
  }

  const invited = Number(latestCycle?.totalInvited ?? 0);
  const responded = Number(latestCycle?.totalResponded ?? 0);
  const responseRatePct = invited > 0 ? Math.round((responded / invited) * 100) : 0;

  const pendingActions = inventoryRows.filter((item) => item.actionStatus !== "concluido").length;
  const overdueActions = inventoryRows.filter(
    (item) =>
      item.actionStatus !== "concluido" &&
      item.deadline !== null &&
      new Date(item.deadline).getTime() < Date.now(),
  ).length;
  const unsignedRows = await db
    .select({ total: count() })
    .from(psychosocialDocuments)
    .where(
      and(
        eq(psychosocialDocuments.companyId, companyId),
        // Documentos gerados sem assinatura registrada.
        isNull(psychosocialDocuments.signedAt),
      ),
    );
  const unsignedDocuments = Number(unsignedRows[0]?.total ?? 0);

  const nextSteps: string[] = [];
  if (!company.onboardingCompleted) nextSteps.push("Concluir o cadastro da empresa.");
  if (employeeRows.length === 0) nextSteps.push("Cadastrar os trabalhadores da empresa.");
  if (!latestCycle) {
    nextSteps.push("Enviar a avaliação psicossocial aos trabalhadores.");
  } else if (latestCycle.status === "active" && responseRatePct < 100) {
    nextSteps.push(`Acompanhar a participação na avaliação (${responseRatePct}% até agora).`);
  }
  if (pendingActions > 0) nextSteps.push(`${pendingActions} ação(ões) pendente(s) no plano de ação.`);
  if (overdueActions > 0) nextSteps.push(`${overdueActions} ação(ões) com prazo vencido no plano de ação.`);
  if (unsignedDocuments > 0) nextSteps.push(`${unsignedDocuments} documento(s) aguardando assinatura.`);
  if (company.pgrDueDate && new Date(company.pgrDueDate).getTime() < Date.now()) {
    nextSteps.push("Revisar o PGR: a data prevista já passou.");
  }

  return {
    company: {
      id: company.id,
      name: company.name,
      plan: company.plan,
    },
    readiness: {
      cycleName: latestCycle?.name ?? null,
      cycleStatus: latestCycle?.status ?? null,
      invited,
      responded,
      responseRatePct,
      riskByLevel,
    },
    operations: {
      employees: employeeRows.length,
      cycles: Number(cycleCountRows[0]?.total ?? 0),
      findingsByRisk: toRecord(findingRows),
      pendingActions,
      overdueActions,
      documentsByStatus: toRecord(documentRows),
      pgrReportsByStatus: toRecord(pgrRows),
      pgrDueDate: company.pgrDueDate ? company.pgrDueDate.toISOString() : null,
      onboardingCompleted: company.onboardingCompleted,
    },
    nextSteps,
  };
}

export const mayaRouter = router({
  /** Contexto operacional (só leitura, agregado) que alimenta a Maya. */
  context: paidProcedure.input(companyIdInput).query(async ({ ctx, input }) => {
    await assertCompanyOwner(ctx.user.id, input.companyId);
    const context = await buildContext(input.companyId);
    const configured = Boolean(String(process.env.STAFF_MINDCOMPLIANCE_ASSISTANT_URL || "").trim() && String(process.env.STAFF_MINDCOMPLIANCE_SERVICE_KEY || "").trim());
    return { ...context, configured };
  }),

  /** Conversa com a Maya via Staff (proxy; a LLM vive no smart-bot-staff). */
  chat: paidProcedure
    .input(
      companyIdInput.extend({
        message: z.string().trim().min(1).max(10000),
        conversationHistory: z.array(historyItemSchema).max(12).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertCompanyOwner(ctx.user.id, input.companyId);
      const context = await buildContext(input.companyId);

      const assistantUrl = String(process.env.STAFF_MINDCOMPLIANCE_ASSISTANT_URL || "").trim();
      const serviceKey = String(process.env.STAFF_MINDCOMPLIANCE_SERVICE_KEY || "").trim();
      if (!assistantUrl || !serviceKey) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Maya ainda não configurada. Fale com o suporte.",
        });
      }

      let response: Response;
      try {
        response = await fetch(assistantUrl, {
          method: "POST",
          headers: {
            authorization: `Bearer ${serviceKey}`,
            "content-type": "application/json",
            "x-mindcompliance-company-id": String(input.companyId),
          },
          body: JSON.stringify({
            message: input.message,
            conversationHistory: input.conversationHistory ?? [],
            context,
            correlationId: `nr1check-${input.companyId}-${Date.now()}`,
          }),
          signal: AbortSignal.timeout(30000),
        });
      } catch (error) {
        console.error("maya chat: falha ao chamar o Staff", error instanceof Error ? error.message.slice(0, 160) : "unknown");
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Maya indisponível no momento. Tente novamente." });
      }

      if (!response.ok) {
        // Nunca vazar corpo/status interno do Staff para o cliente.
        console.error("maya chat: Staff respondeu", response.status);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Maya indisponível no momento. Tente novamente." });
      }

      const payload = (await response.json().catch(() => ({}))) as { response?: unknown };
      const text = typeof payload.response === "string" ? payload.response.trim() : "";
      if (!text) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Maya não respondeu. Tente novamente." });
      }

      return { response: text };
    }),
});
