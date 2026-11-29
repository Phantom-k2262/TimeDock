import { Hono } from "hono";
import { authRoutes } from "./auth/routes";
import { archiveRoutes } from "./routes/archive";
import { adminRoutes } from "./routes/admin";
import { workspaceRoutes } from "./routes/workspaces";
import { tenantRoutes } from "./routes/tenants";
import { templateRoutes } from "./routes/templates";
import { attendanceRoutes } from "./routes/attendance";
import { expenseTemplateRoutes } from "./routes/expense-templates";
import { dashboardRoutes } from "./routes/dashboard";
import { AttendancePresenceDurableObject } from "./attendance/presence";
import { logRequestError, logRequestStage } from "./observability";
import { getSessionUser } from "./auth/guard";
import { getActiveMaintenance, publicMaintenance } from "./operations/maintenance";
import { operationsRoutes } from "./routes/operations";
import { onboardingRoutes } from "./routes/onboarding";

type Bindings = { DB: D1Database; FILES: R2Bucket; ASSETS: Fetcher; APP_ENV: string; MAX_UPLOAD_MIB: string; PRESENCE?: DurableObjectNamespace };
type Variables = { requestId: string };
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set("requestId", requestId);
  c.header("X-Request-ID", requestId);
  const stateChanging = ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method);
  if (stateChanging && c.req.path.startsWith("/api/")) {
    const origin = c.req.header("Origin");
    const requestOrigin = new URL(c.req.url).origin;
    const referer = c.req.header("Referer");
    const refererOrigin = referer ? (() => { try { return new URL(referer).origin; } catch { return null; } })() : null;
    if (origin !== requestOrigin && refererOrigin !== requestOrigin) return c.json({ error: { code: "FORBIDDEN", message: "許可されていないオリジンです" } }, 403);
  }
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (c.req.path.startsWith("/api/v1/") && c.req.path !== "/api/v1/health") c.header("Cache-Control", "no-store");
  if (c.req.url.startsWith("https://")) c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
});

app.use("/api/v1/auth/*", async (c, next) => {
  logRequestStage(c, "authentication.start");
  await next();
  logRequestStage(c, "authentication.complete");
});

app.use("/api/v1/attendance/*", async (c, next) => {
  logRequestStage(c, "attendance.start");
  await next();
  logRequestStage(c, "attendance.complete");
});

app.use("/api/v1/*", async (c, next) => {
  const path = c.req.path;
  if (path === "/api/v1/health" || path.startsWith("/api/v1/auth/") || path === "/api/v1/operations/status") return next();
  if (!c.env.DB) return next();
  const active = await getActiveMaintenance(c.env.DB);
  if (!active) return next();
  const user = await getSessionUser(c, true);
  if (user?.role === "system_admin" || user?.role === "system_operator") return next();
  if (user?.role === "member" || user?.role === "verifier") {
    c.header("Retry-After", String(Math.max(1, Math.ceil((new Date(active.ends_at).getTime() - Date.now()) / 1000))));
    return c.json({ error: { code: "MAINTENANCE_MODE", message: active.message || "現在メンテナンス中です", maintenance: publicMaintenance(active), requestId: c.get("requestId") } }, 503);
  }
  return next();
});

app.onError((error, c) => {
  const requestId = c.get("requestId") ?? crypto.randomUUID();
  c.header("X-Request-ID", requestId);
  logRequestError(c, error instanceof Error ? error : new Error(String(error)), requestId);
  return c.json({ error: { code: "INTERNAL_ERROR", message: "内部エラーが発生しました。サポートへRequest IDをお知らせください。", requestId } }, 500);
});

app.get("/health", (c) => c.json({ ok: true, service: "timesheet-portal-api", environment: c.env.APP_ENV ?? "unknown" }));
app.get("/api/v1/health", (c) => c.json({ ok: true, service: "timesheet-portal-api", environment: c.env.APP_ENV ?? "unknown" }));
app.route("/api/v1/auth", authRoutes);
app.route("/api/v1/admin/archive", archiveRoutes);
app.route("/api/v1/admin", adminRoutes);
app.route("/api/v1/workspaces", workspaceRoutes);
app.route("/api/v1/tenants", tenantRoutes);
app.route("/api/v1/admin/templates", templateRoutes);
app.route("/api/v1/attendance", attendanceRoutes);
app.route("/api/v1/attendance/expense-templates", expenseTemplateRoutes);
app.route("/api/v1/dashboard", dashboardRoutes);
app.route("/api/v1/operations", operationsRoutes);
app.route("/api/v1/onboarding", onboardingRoutes);
app.all("/api/*", (c) => c.json({ error: { code: "NOT_FOUND", message: "API endpoint not found" } }, 404));
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
export { AttendancePresenceDurableObject };
