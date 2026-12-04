import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@nr1check/db";
import {
  assessmentCycles,
  assessmentResponses,
  copsoqQuestions,
  companies,
  departmentRiskScores,
  employees,
  notifications,
} from "@nr1check/db/schema";
import { calcRiskLevel } from "@nr1check/shared";
import { employeeProcedure, publicProcedure, router } from "../trpc";
import { paidProcedure } from "../security/billingAccess";
import { createInviteToken, verifyInviteToken } from "../security/signedTokens";
import { sendAssessmentInvitation } from "../integrations/whatsapp";

const SCALE_MAX = 4; // 0-4

/**
 * Anonimato: nenhum resultado é mostrado ao empregador para grupos com menos
 * respostas que isso. Respostas individuais nunca saem da API.
 */
export const MIN_GROUP_SIZE = 5;

function averageByDimension(rows: { scores: Record<string, number> | null }[]) {
  const buckets: Record<string, number[]> = {};
  for (const row of rows) {
    for (const [dimension, value] of Object.entries(row.scores ?? {})) {
      if (typeof value !== "number") continue;
      (buckets[dimension] ??= []).push(value);
    }
  }
  const result: Record<string, number> = {};
  for (const [dimension, values] of Object.entries(buckets)) {
    result[dimension] = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  }
  return result;
}

async function getOwnedCycle(userId: number, companyId: number, cycleId: number) {
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
  if (!company || company.ownerId !== userId) throw new TRPCError({ code: "FORBIDDEN" });

  const [cycle] = await db
    .select()
    .from(assessmentCycles)
    .where(and(eq(assessmentCycles.id, cycleId), eq(assessmentCycles.companyId, companyId)))
    .limit(1);
  if (!cycle) throw new TRPCError({ code: "NOT_FOUND", message: "Ciclo não encontrado." });

  return { company, cycle };
}

function calcScores(
  answers: Record<number, number>,
  questions: { id: number; dimension: string; reverseScore: boolean }[],
) {
  const dimensionScores: Record<string, number[]> = {};
  for (const q of questions) {
    const raw = answers[q.id];
    if (raw === undefined) continue;
    const score = q.reverseScore ? (SCALE_MAX - raw) * 25 : raw * 25;
    if (!dimensionScores[q.dimension]) dimensionScores[q.dimension] = [];
    dimensionScores[q.dimension].push(score);
  }
  const result: Record<string, number> = {};
  for (const [dim, scores] of Object.entries(dimensionScores)) {
    result[dim] = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  }
  return result;
}

export const assessmentRouter = router({
  // Lista de perguntas COPSOQ
  questions: publicProcedure.query(async () => {
    return db.select().from(copsoqQuestions).where(eq(copsoqQuestions.active, true));
  }),

  // Ciclo ativo da empresa do funcionário logado no portal
  activeCycle: employeeProcedure.query(async ({ ctx }) => {
    const [cycle] = await db
      .select({ id: assessmentCycles.id, name: assessmentCycles.name, endDate: assessmentCycles.endDate })
      .from(assessmentCycles)
      .where(and(eq(assessmentCycles.companyId, ctx.employee.companyId), eq(assessmentCycles.status, "active")))
      .orderBy(assessmentCycles.id)
      .limit(1);
    return cycle ?? null;
  }),

  // Ciclos de avaliação da empresa
  cycles: paidProcedure
    .input(z.object({ companyId: z.number() }))
    .query(async ({ ctx, input }) => {
      const [company] = await db.select().from(companies).where(eq(companies.id, input.companyId)).limit(1);
      if (!company || company.ownerId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
      return db.select().from(assessmentCycles).where(eq(assessmentCycles.companyId, input.companyId));
    }),

  // Links individuais assinados (para copiar / QR). Não revelam respostas.
  inviteLinks: paidProcedure
    .input(z.object({ companyId: z.number(), cycleId: z.number() }))
    .query(async ({ ctx, input }) => {
      await getOwnedCycle(ctx.user.id, input.companyId, input.cycleId);
      const emps = await db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.companyId, input.companyId));
      return emps.map((emp) => ({ employeeId: emp.id, token: createInviteToken(input.cycleId, emp.id) }));
    }),

  // Criar ciclo + disparar pesquisa via WhatsApp
  createCycle: paidProcedure
    .input(z.object({ companyId: z.number(), name: z.string().min(2), endDate: z.string().datetime().optional() }))
    .mutation(async ({ ctx, input }) => {
      const [company] = await db.select().from(companies).where(eq(companies.id, input.companyId)).limit(1);
      if (!company || company.ownerId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });

      const [cycle] = await db.insert(assessmentCycles).values({
        companyId: input.companyId,
        name: input.name,
        status: "active",
        startDate: new Date(),
        endDate: input.endDate ? new Date(input.endDate) : undefined,
      }).returning();

      const emps = await db.select().from(employees).where(eq(employees.companyId, input.companyId));
      const baseUrl = (process.env.APP_BASE_URL ?? "http://localhost:5173").split(",")[0].trim();
      let whatsappSent = 0;

      for (const emp of emps) {
        await db.insert(notifications).values({
          employeeId: emp.id,
          companyId: input.companyId,
          type: "questionario",
          title: "Novo questionário disponível",
          message: `Responda o questionário "${input.name}" para contribuir com a saúde no trabalho.`,
          sentVia: ["whatsapp"],
        });

        if (emp.phone) {
          const link = `${baseUrl}/responder-avaliacao?t=${encodeURIComponent(createInviteToken(cycle.id, emp.id))}`;
          const result = await sendAssessmentInvitation(
            emp.phone,
            emp.name,
            link,
            company.name,
            input.endDate ? new Date(input.endDate).toLocaleDateString("pt-BR") : undefined,
          );
          if (result.success) whatsappSent++;
        }
      }

      await db.update(assessmentCycles).set({ totalInvited: emps.length }).where(eq(assessmentCycles.id, cycle.id));

      return { success: true, cycle, employeesNotified: emps.length, whatsappSent };
    }),

  // Encerrar ciclo
  closeCycle: paidProcedure
    .input(z.object({ cycleId: z.number(), companyId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await getOwnedCycle(ctx.user.id, input.companyId, input.cycleId);
      await db
        .update(assessmentCycles)
        .set({ status: "closed", updatedAt: new Date() })
        .where(and(eq(assessmentCycles.id, input.cycleId), eq(assessmentCycles.companyId, input.companyId)));
      return { success: true };
    }),

  // Funcionário responde: pelo link assinado (inviteToken) ou logado no portal (sessão).
  submitResponse: publicProcedure
    .input(z.object({
      inviteToken: z.string().max(2048).optional(),
      cycleId: z.number().optional(),
      answers: z.record(z.string(), z.number().int().min(0).max(4)),
    }))
    .mutation(async ({ ctx, input }) => {
      let cycleId: number | null = null;
      let employeeId: number | null = null;

      if (input.inviteToken) {
        const invite = verifyInviteToken(input.inviteToken);
        if (!invite) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Link inválido ou expirado. Peça um novo link à empresa." });
        }
        cycleId = invite.cycleId;
        employeeId = invite.employeeId;
      } else if (ctx.employee && input.cycleId) {
        cycleId = input.cycleId;
        employeeId = ctx.employee.id;
      } else {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Acesse pelo link enviado pela empresa ou entre no portal." });
      }

      const [employee] = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
      const [cycle] = await db.select().from(assessmentCycles).where(eq(assessmentCycles.id, cycleId)).limit(1);
      if (!employee || !cycle || cycle.companyId !== employee.companyId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Avaliação não encontrada." });
      }
      if (cycle.status !== "active") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Este ciclo de avaliação já foi encerrado." });
      }

      const [existing] = await db
        .select({ id: assessmentResponses.id })
        .from(assessmentResponses)
        .where(and(eq(assessmentResponses.cycleId, cycleId), eq(assessmentResponses.employeeId, employeeId)))
        .limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "Você já respondeu este questionário." });

      const questions = await db.select().from(copsoqQuestions);
      const validIds = new Set(questions.map((q) => q.id));
      const answersNum: Record<number, number> = {};
      for (const [k, v] of Object.entries(input.answers)) {
        const id = Number(k);
        if (validIds.has(id)) answersNum[id] = v;
      }
      if (Object.keys(answersNum).length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Respostas inválidas." });
      }

      const scores = calcScores(answersNum, questions);
      const valuesArr = Object.values(scores) as number[];
      const avg = valuesArr.length > 0 ? valuesArr.reduce((a, b) => a + b, 0) / valuesArr.length : 0;
      const riskLevel = calcRiskLevel(avg);

      try {
        await db.insert(assessmentResponses).values({
          cycleId,
          employeeId,
          departmentId: employee.departmentId,
          answers: answersNum,
          scores,
          riskLevel,
          completedAt: new Date(),
        });
      } catch {
        // Índice único (ciclo, funcionário) — corrida entre dois envios.
        throw new TRPCError({ code: "CONFLICT", message: "Você já respondeu este questionário." });
      }

      await db
        .update(assessmentCycles)
        .set({ totalResponded: sql`coalesce(${assessmentCycles.totalResponded}, 0) + 1` })
        .where(eq(assessmentCycles.id, cycleId));

      // Resultado devolvido só para o próprio respondente.
      return { success: true, riskLevel };
    }),

  // Resultados do ciclo (gestor) — SOMENTE agregados, com mínimo de respostas por grupo.
  cycleResults: paidProcedure
    .input(z.object({ cycleId: z.number(), companyId: z.number() }))
    .query(async ({ ctx, input }) => {
      const { cycle } = await getOwnedCycle(ctx.user.id, input.companyId, input.cycleId);

      const rows = await db
        .select({ departmentId: assessmentResponses.departmentId, scores: assessmentResponses.scores })
        .from(assessmentResponses)
        .where(eq(assessmentResponses.cycleId, input.cycleId));

      const responseCount = rows.length;
      const enoughForCompany = responseCount >= MIN_GROUP_SIZE;

      const byDepartment = new Map<number, typeof rows>();
      for (const row of rows) {
        if (row.departmentId == null) continue;
        const list = byDepartment.get(row.departmentId) ?? [];
        list.push(row);
        byDepartment.set(row.departmentId, list);
      }

      const departmentsAggregated = [...byDepartment.entries()]
        .filter(([, list]) => list.length >= MIN_GROUP_SIZE)
        .map(([departmentId, list]) => ({
          departmentId,
          respondentCount: list.length,
          dimensions: averageByDimension(list),
        }));

      return {
        cycle,
        responseCount,
        minGroupSize: MIN_GROUP_SIZE,
        anonymityProtected: !enoughForCompany,
        dimensions: enoughForCompany ? averageByDimension(rows) : {},
        departments: enoughForCompany ? departmentsAggregated : [],
        hiddenDepartments: [...byDepartment.values()].filter((list) => list.length < MIN_GROUP_SIZE).length,
      };
    }),

  // Heatmap por departamento (apenas grupos com respostas suficientes)
  heatmap: paidProcedure
    .input(z.object({ companyId: z.number(), cycleId: z.number() }))
    .query(async ({ ctx, input }) => {
      await getOwnedCycle(ctx.user.id, input.companyId, input.cycleId);
      const rows = await db
        .select()
        .from(departmentRiskScores)
        .where(and(eq(departmentRiskScores.cycleId, input.cycleId), eq(departmentRiskScores.companyId, input.companyId)));
      return rows.filter((row) => (row.respondentCount ?? 0) >= MIN_GROUP_SIZE);
    }),
});
