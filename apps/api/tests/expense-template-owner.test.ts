import { describe, expect, it, vi } from "vitest";

const sessionUser = vi.hoisted(() => ({ id: "user-a", suspendedAt: null }));
vi.mock("../src/auth/guard", () => ({ getSessionUser: async () => sessionUser }));
import { expenseTemplateRoutes } from "../src/routes/expense-templates";

type Row = { id: string; owner_user_id: string; name: string; draft_json: string; created_at: string; updated_at: string };

function database(rows: Row[]) {
  return {
    prepare(sql: string) {
      return { bind: (...args: unknown[]) => ({
        async all<T>() {
          if (sql.startsWith("SELECT") && sql.includes("WHERE owner_user_id")) {
            const [owner, query] = args as [string, string];
            return { results: rows.filter((row) => row.owner_user_id === owner && (!query || row.name.includes(query))) as T[] };
          }
          throw new Error(`unexpected all: ${sql}`);
        },
        async first<T>() {
          const [id, owner] = args as [string, string];
          return rows.find((row) => row.id === id && row.owner_user_id === owner) as T | undefined;
        },
        async run() {
          if (sql.startsWith("INSERT")) { const [id, owner, name, draft, now] = args as string[]; rows.push({ id, owner_user_id: owner, name, draft_json: draft, created_at: now, updated_at: now }); return { meta: { changes: 1 } }; }
          if (sql.startsWith("UPDATE")) { const [name, draft, now, id, owner] = args as string[]; const row = rows.find((item) => item.id === id && item.owner_user_id === owner); if (!row) return { meta: { changes: 0 } }; Object.assign(row, { name, draft_json: draft, updated_at: now }); return { meta: { changes: 1 } }; }
          if (sql.startsWith("DELETE")) { const [id, owner] = args as string[]; const before = rows.length; rows.splice(0, rows.length, ...rows.filter((row) => row.id !== id || row.owner_user_id !== owner)); return { meta: { changes: before - rows.length } }; }
          throw new Error(`unexpected run: ${sql}`);
        },
      }) };
    },
  } as unknown as D1Database;
}

const draft = { category: "交通費", receipt: "", businessName: "訪問", reason: "", usageInstitution: "JR", origin: "金沢", destination: "東京", unitPrice: "1200", quantity: "1", billingCompany: "" };

describe("expense template account isolation", () => {
  it("lists and searches only the authenticated owner's templates", async () => {
    const rows: Row[] = [{ id: "a-template", owner_user_id: "user-a", name: "A専用", draft_json: JSON.stringify(draft), created_at: "2026-11-01", updated_at: "2026-11-01" }, { id: "b-template", owner_user_id: "user-b", name: "B専用", draft_json: JSON.stringify(draft), created_at: "2026-11-01", updated_at: "2026-11-01" }];
    const response = await expenseTemplateRoutes.request("/", undefined, { DB: database(rows) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ templates: [{ id: "a-template", name: "A専用" }] });
    const hidden = await expenseTemplateRoutes.request("/?q=B", undefined, { DB: database(rows) });
    expect(await hidden.json()).toEqual({ templates: [] });
  });

  it("returns not found for another owner's direct read, update, and delete", async () => {
    const rows: Row[] = [{ id: "b-template", owner_user_id: "user-b", name: "B専用", draft_json: JSON.stringify(draft), created_at: "2026-11-01", updated_at: "2026-11-01" }];
    const db = database(rows);
    expect((await expenseTemplateRoutes.request("/b-template", undefined, { DB: db })).status).toBe(404);
    expect((await expenseTemplateRoutes.request("/b-template", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "乗っ取り", draft }) }, { DB: db })).status).toBe(404);
    expect((await expenseTemplateRoutes.request("/b-template", { method: "DELETE" }, { DB: db })).status).toBe(404);
    expect(rows[0]?.name).toBe("B専用");
  });

  it("ignores a spoofed owner field and permits the same name for different owners", async () => {
    const rows: Row[] = [{ id: "b-template", owner_user_id: "user-b", name: "同名", draft_json: JSON.stringify(draft), created_at: "2026-11-01", updated_at: "2026-11-01" }];
    const response = await expenseTemplateRoutes.request("/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ownerId: "user-b", name: "同名", draft }) }, { DB: database(rows) });
    expect(response.status).toBe(201);
    expect(rows.at(-1)?.owner_user_id).toBe("user-a");
    expect(rows.at(-1)?.name).toBe("同名");
  });
});
