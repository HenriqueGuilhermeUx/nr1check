import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

/**
 * "Gestão da consultoria" — NR1Check → NexOffice (pack compliance).
 *
 * The NR1Check keeps the NR-1 domain (inventory, psychosocial assessment, PGR, employee answers).
 * NexOffice runs the consultancy back-office: client companies, NR-1 projects, action plan follow-up,
 * contracts and billing. Only the consultant identity and the business name cross the bridge.
 *
 * sourceProduct "mindcompliance" is accepted by every NexOffice version and maps to the compliance pack.
 */
const SOURCE_PRODUCT = "mindcompliance";

type NexOfficeResponse = Record<string, unknown> & { url?: string; expiresAt?: string; created?: boolean; workspace?: { vertical?: string }; nicheOnboarding?: unknown };

async function callNexOffice(path: string, body: Record<string, unknown>): Promise<NexOfficeResponse> {
  const baseUrl = String(process.env.NEXOFFICE_API_BASE_URL || "").trim().replace(/\/$/, "");
  const key = String(process.env.NEXOFFICE_INTERNAL_KEY || "").trim();
  if (!baseUrl || !key) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A gestão NexOffice ainda não foi ativada neste ambiente." });
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-nexoffice-key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  const payload = (await response.json().catch(() => ({}))) as NexOfficeResponse;
  if (!response.ok) {
    console.warn("[nexoffice] launch failed", response.status, payload?.error);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível abrir a gestão NexOffice agora. Tente novamente em instantes." });
  }
  return payload;
}

export const nexofficeRouter = router({
  status: protectedProcedure.query(() => ({
    configured: Boolean(process.env.NEXOFFICE_API_BASE_URL && process.env.NEXOFFICE_INTERNAL_KEY),
    pack: "compliance",
    sharesEmployeeData: false,
  })),

  launch: protectedProcedure
    .input(z.object({ businessName: z.string().trim().min(2).max(180).optional() }).optional())
    .mutation(async ({ ctx, input }) => {
      const email = ctx.user.email.trim().toLowerCase();
      const displayName = (ctx.user.name || email.split("@")[0] || "Consultoria").trim().slice(0, 160);
      const identity = {
        externalWorkspaceRef: `nr1check:consultant:${ctx.user.id}`,
        externalUserSubject: `nr1check:user:${ctx.user.id}`,
        email,
      };
      // No `vertical`: NexOffice applies the default pack for this source (compliance) and its starter kit.
      const provision = await callNexOffice("/v1/platform/provision", {
        sourceProduct: SOURCE_PRODUCT,
        externalWorkspaceRef: identity.externalWorkspaceRef,
        businessName: input?.businessName || `Consultoria ${displayName}`.slice(0, 180),
        ownerEmail: email,
        ownerName: displayName,
        memberRole: "owner",
        externalUserSubject: identity.externalUserSubject,
        entitlements: ["addon.nr1check"],
      });
      const handoff = await callNexOffice("/v1/platform/handoff", { sourceProduct: SOURCE_PRODUCT, ...identity });
      if (!handoff.url) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "O NexOffice não devolveu o endereço de acesso." });
      return { url: String(handoff.url), expiresAt: handoff.expiresAt ?? null, created: Boolean(provision.created), pack: provision.workspace?.vertical ?? null };
    }),
});
