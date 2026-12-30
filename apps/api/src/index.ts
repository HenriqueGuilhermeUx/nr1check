import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { verifyToken } from "@clerk/backend";
import { db } from "@nr1check/db";
import { companies, users } from "@nr1check/db/schema";
import { eq } from "drizzle-orm";
import { appRouter } from "./routers";
import { createContext } from "./context";
import { registerStripeWebhook } from "./webhooks/stripe";
import { registerWooviWebhook } from "./webhooks/woovi";
import { registerClerkWebhook } from "./webhooks/clerk";
import { ensureCommercialSchema } from "./commercial/partners";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available port starting from ${startPort}`);
}

function getAllowedOrigins() {
  const configured = process.env.APP_BASE_URL?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];

  return [
    ...configured,
    "http://localhost:5173",
    "http://localhost:3000",
    "https://nr1check.netlify.app",
    "https://mindcompliance.org",
    "https://www.mindcompliance.org",
    "capacitor://localhost",
    "https://localhost",
  ];
}

async function startServer() {
  const app = express();
  const server = createServer(app);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }

        const allowed = getAllowedOrigins();

        if (allowed.includes(origin)) {
          callback(null, true);
          return;
        }

        callback(new Error("Origin não permitida pelo CORS"));
      },
      credentials: true,
      allowedHeaders: ["content-type", "authorization", "x-trpc-source", "x-employee-session"],
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  // Webhooks ANTES do express.json() global.
  registerStripeWebhook(app);
  registerWooviWebhook(app);
  registerClerkWebhook(app);

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Validador de sessão para o gateway Staff (fonte `mindcompliance`).
  // Contrato: o gateway envia o token Clerk do usuário em Authorization
  // Bearer e espera { valid: true, userId } quando a sessão é válida.
  // Fail-closed: qualquer falha responde { valid: false }, sem criar usuário,
  // sem sincronizar nada e sem vazar o motivo. Não expõe dado operacional.
  app.get("/api/staff/session", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) return res.json({ valid: false });

      const secretKey = process.env.CLERK_SECRET_KEY;
      if (!secretKey) return res.json({ valid: false });

      const payload = await verifyToken(authHeader.slice(7), { secretKey });
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.clerkUserId, payload.sub))
        .limit(1);
      if (!user) return res.json({ valid: false });

      const [company] = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.ownerId, user.id))
        .limit(1);

      return res.json({
        valid: true,
        userId: String(user.id),
        companyId: company ? String(company.id) : null,
      });
    } catch {
      return res.json({ valid: false });
    }
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  const preferredPort = parseInt(process.env.PORT || "3000", 10);
  const port = await findAvailablePort(preferredPort);

  server.listen(port, () => {
    console.log(`🚀 NR1Check API rodando em http://localhost:${port}`);
    console.log(`📡 tRPC endpoint: http://localhost:${port}/api/trpc`);
    console.log(`💠 Woovi webhook: http://localhost:${port}/webhooks/woovi`);

    // Não bloqueia o health check nem o zero-downtime deploy.
    // Endpoints comerciais aguardam a mesma Promise antes de acessar suas tabelas.
    void ensureCommercialSchema()
      .then(() => console.log("🤝 Camada comercial NR1Check pronta"))
      .catch((error) => console.error("⚠️ Falha ao preparar camada comercial NR1Check:", error));
  });
}

startServer().catch((err) => {
  console.error("❌ Erro ao iniciar API:", err);
  process.exit(1);
});
