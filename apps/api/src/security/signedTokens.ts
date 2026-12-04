import { createHmac, timingSafeEqual } from "crypto";

/**
 * Tokens assinados (HMAC-SHA256) para o lado do funcionário, que não usa Clerk.
 *
 * - "invite": link individual de resposta da avaliação psicossocial (ciclo + funcionário).
 * - "employee": sessão do portal do funcionário após validar o código do WhatsApp.
 *
 * O segredo vem de EMPLOYEE_TOKEN_SECRET. Se não estiver configurado, usamos
 * CLERK_SECRET_KEY como fallback para não derrubar o deploy atual.
 */

type InvitePayload = { k: "invite"; c: number; e: number; exp: number };
type EmployeePayload = { k: "employee"; e: number; co: number; exp: number };
type Payload = InvitePayload | EmployeePayload;

const INVITE_TTL_MS = 120 * 24 * 60 * 60 * 1000; // 120 dias
const EMPLOYEE_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

function getSecret(): string {
  const secret = process.env.EMPLOYEE_TOKEN_SECRET || process.env.CLERK_SECRET_KEY;
  if (!secret) {
    throw new Error("EMPLOYEE_TOKEN_SECRET não configurada");
  }
  return secret;
}

function sign(data: string): string {
  return createHmac("sha256", getSecret()).update(data).digest("base64url");
}

function encode(payload: Payload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

function decode(token: string | undefined | null): Payload | null {
  if (!token || typeof token !== "string" || token.length > 2048) return null;
  const [data, signature] = token.split(".");
  if (!data || !signature) return null;

  let expected: string;
  try {
    expected = sign(data);
  } catch {
    return null;
  }

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as Payload;
    if (typeof payload.exp !== "number" || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createInviteToken(cycleId: number, employeeId: number): string {
  return encode({ k: "invite", c: cycleId, e: employeeId, exp: Date.now() + INVITE_TTL_MS });
}

export function verifyInviteToken(token: string | undefined | null) {
  const payload = decode(token);
  if (!payload || payload.k !== "invite") return null;
  return { cycleId: payload.c, employeeId: payload.e };
}

export function createEmployeeSessionToken(employeeId: number, companyId: number): string {
  return encode({ k: "employee", e: employeeId, co: companyId, exp: Date.now() + EMPLOYEE_SESSION_TTL_MS });
}

export function verifyEmployeeSessionToken(token: string | undefined | null) {
  const payload = decode(token);
  if (!payload || payload.k !== "employee") return null;
  return { employeeId: payload.e, companyId: payload.co };
}

// ─── Limite de tentativas (memória do processo) ────────────────────────────────
// Suficiente para uma instância no Render. Se escalar horizontalmente, mover para o banco/Redis.

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export function hitRateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || now > bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }

  bucket.count += 1;
  return bucket.count > max;
}

export function clearRateLimit(key: string) {
  buckets.delete(key);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (now > bucket.resetAt) buckets.delete(key);
  }
}, 10 * 60 * 1000).unref();
