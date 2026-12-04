import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { db } from "@nr1check/db";
import { protectedProcedure } from "../trpc";

/**
 * Bloqueio de plano no servidor — espelha exatamente a regra do BillingGate do frontend
 * (modo "either"), para não travar ninguém que hoje tem acesso:
 *
 *   empresa com plano ativo  OU  teste de 7 dias desde a criação da empresa
 *   OU  conta de contador ativa  OU  conta de revisão do Google Play.
 */

export const GOOGLE_REVIEW_EMAIL = "notarizex@gmail.com";
const TRIAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isActiveStatus(status?: string | null) {
  return status === "active" || status === "trialing" || status === "paid";
}

export function isPeriodActive(status?: string | null, periodEnd?: string | Date | null) {
  if (!isActiveStatus(status)) return false;
  // Legado sem período continua ativo para não bloquear clientes existentes.
  if (!periodEnd) return true;
  return new Date(periodEnd).getTime() > Date.now();
}

function rowsOf(result: unknown): any[] {
  return Array.isArray(result) ? result : ((result as any)?.rows ?? []);
}

export async function hasPaidAccess(user: { id: number; email: string }, companyId: number): Promise<boolean> {
  if (user.email?.toLowerCase() === GOOGLE_REVIEW_EMAIL) return true;

  const [company] = rowsOf(
    await db.execute(sql`
      select billing_provider, billing_status, stripe_status, billing_period_end, created_at
      from companies
      where id = ${companyId} and owner_id = ${user.id}
      limit 1
    `),
  );

  if (company) {
    const companyActive =
      company.billing_provider === "woovi"
        ? isPeriodActive(company.billing_status, company.billing_period_end)
        : isActiveStatus(company.billing_status) || isActiveStatus(company.stripe_status);
    if (companyActive) return true;

    const createdAt = company.created_at ? new Date(company.created_at).getTime() : NaN;
    if (Number.isFinite(createdAt) && Date.now() < createdAt + TRIAL_DAYS * DAY_MS) return true;
  }

  const [account] = rowsOf(
    await db.execute(sql`
      select billing_plan, billing_status, billing_period_end
      from users
      where id = ${user.id}
      limit 1
    `),
  );

  return Boolean(
    account && account.billing_plan === "contador" && isPeriodActive(account.billing_status, account.billing_period_end),
  );
}

export async function assertPaidAccess(user: { id: number; email: string }, companyId: number) {
  if (!(await hasPaidAccess(user, companyId))) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Plano inativo para esta empresa. Ative um plano para continuar.",
    });
  }
}

/**
 * Procedimento de recurso pago: exige login e, quando o input tem `companyId`,
 * plano ativo (ou teste) para essa empresa. Procedimentos sem `companyId` no input
 * devem chamar `assertPaidAccess` depois de descobrir a empresa.
 */
export const paidProcedure = protectedProcedure.use(async ({ ctx, getRawInput, next }) => {
  const raw = (await getRawInput()) as { companyId?: unknown } | undefined;
  const companyId = raw && typeof raw === "object" ? raw.companyId : undefined;

  if (typeof companyId === "number") {
    await assertPaidAccess(ctx.user, companyId);
  }

  return next();
});
