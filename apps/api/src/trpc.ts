import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { Context } from "./context";

const t = initTRPC.context<Context>().create({ transformer: superjson });

export const router = t.router;
export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Faça login para continuar" });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const employeeProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.employee) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão do funcionário expirada. Entre novamente." });
  }
  return next({ ctx: { ...ctx, employee: ctx.employee } });
});

export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acesso restrito a administradores" });
  }
  return next({ ctx });
});
