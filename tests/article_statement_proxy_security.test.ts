import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createExpressApp } from "../server";
import { generateToken, setAuthDbPoolOverrideForTesting } from "../server/auth";
import { setDbPoolForTesting } from "../server/database";

const TEST_ARTICLE_TOKEN = "article-proxy-test-token-not-a-real-secret";
const SETTINGS_FILE = path.join(process.cwd(), "data", "system_settings.json");

const USERS: Record<string, any> = {
  "usr-admin": { id: "usr-admin", username: "admin", fullName: "ادمین ارشد", role: "SYSTEM_ADMIN", isEnabled: 1, tokenVersion: 0, mustChangePassword: 0 },
  "usr-mgr": { id: "usr-mgr", username: "manager", fullName: "مدیر بازرگانی", role: "SALES_MANAGER", isEnabled: 1, tokenVersion: 0, mustChangePassword: 0 },
  "usr-rep": { id: "usr-rep", username: "rep1", fullName: "نماینده فعال", role: "REPRESENTATIVE", agentCode: "AG-9081", isEnabled: 1, tokenVersion: 0, mustChangePassword: 0 },
  "usr-rep-inactive": { id: "usr-rep-inactive", username: "rep2", fullName: "نماینده غیرفعال", role: "REPRESENTATIVE", agentCode: "AG-6055", isEnabled: 0, tokenVersion: 0, mustChangePassword: 0 },
  "usr-factory": { id: "usr-factory", username: "factory", fullName: "فروش", role: "FACTORY_TRANSPORT", isEnabled: 1, tokenVersion: 0, mustChangePassword: 0 }
};

const AGENTS = [
  { agentCode: "AG-9081", fullName: "محمد کاشانی", alias: "کاشانی", agentEnabled: 1, userRole: "REPRESENTATIVE", userEnabled: 1 },
  { agentCode: "AG-6055", fullName: "نماینده اصفهان", alias: "اصفهان", agentEnabled: 1, userRole: "REPRESENTATIVE", userEnabled: 0 },
  { agentCode: "AG-7023", fullName: "نماینده بدون حساب", alias: "بدون حساب", agentEnabled: 1, userRole: null, userEnabled: null },
  { agentCode: "AG-2019", fullName: "نماینده غیرفعال", alias: "غیرفعال", agentEnabled: 0, userRole: "REPRESENTATIVE", userEnabled: 1 }
];

class ArticleProxyMockPool {
  public lastQuery: string = "";
  public lastParams: any[] = [];

  public async query(sql: string, params: any[] = []) {
    this.lastQuery = String(sql);
    this.lastParams = Array.isArray(params) ? params : [];
    const q = this.lastQuery;

    if (q.includes("FROM app_users WHERE id = ?")) {
      const user = USERS[String(this.lastParams[0])];
      return [user ? [user] : [], []];
    }
    if (q.includes("FROM agents a")) {
      const requestedCode = this.lastParams[0] ? String(this.lastParams[0]) : null;
      const rows = requestedCode
        ? AGENTS.filter(a => a.agentCode === requestedCode)
        : AGENTS;
      return [rows, []];
    }
    if (q.includes("INSERT INTO user_activity_logs") || q.includes("user_activity_logs")) {
      return [{ affectedRows: 1 }, []];
    }
    return [[], []];
  }
  public async execute(sql: string, params: any[] = []) {
    return this.query(sql, params);
  }
  public async end() {
    return;
  }
}

const mockPool = new ArticleProxyMockPool();
let upstream: http.Server;
let appServer: http.Server;
let baseUrl: string;
let upstreamRequests: Array<{ url: string; auth: string; accept: string }> = [];
let upstreamToken = TEST_ARTICLE_TOKEN;
let originalArticleToken: string | undefined;
let originalArticleBase: string | undefined;
let settingsExistedBefore = false;
let originalSettingsContent: string | null = null;

const tokens = {
  admin: generateToken({ id: "usr-admin", username: "admin", role: "SYSTEM_ADMIN" }),
  manager: generateToken({ id: "usr-mgr", username: "manager", role: "SALES_MANAGER" }),
  rep: generateToken({ id: "usr-rep", username: "rep1", role: "REPRESENTATIVE" }),
  repInactive: generateToken({ id: "usr-rep-inactive", username: "rep2", role: "REPRESENTATIVE" }),
  factory: generateToken({ id: "usr-factory", username: "factory", role: "FACTORY_TRANSPORT" })
};

async function apiGet(endpoint: string, token?: string) {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${endpoint}`, { headers });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("application/json")
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, data };
}

async function apiPost(endpoint: string, token: string, body: any) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
  return { status: res.status, data: await res.json() };
}

describe("Article read-only statement proxy security", () => {
  before(async () => {
    originalArticleToken = process.env.ARTICLE_API_TOKEN;
    originalArticleBase = process.env.ARTICLE_API_BASE;
    settingsExistedBefore = fs.existsSync(SETTINGS_FILE);
    originalSettingsContent = settingsExistedBefore ? fs.readFileSync(SETTINGS_FILE, "utf-8") : null;

    upstream = http.createServer((req, res) => {
      const auth = String(req.headers.authorization || "");
      upstreamRequests.push({ url: req.url || "", auth, accept: String(req.headers.accept || "") });
      if (auth !== `Bearer ${upstreamToken}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
        return;
      }
      if ((req.url || "").split("?")[0].endsWith("/pdf")) {
        res.writeHead(200, { "Content-Type": "application/pdf" });
        res.end(Buffer.from("%PDF-1.4\n%ARTICLE-TEST\n%%EOF\n", "utf-8"));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        source: { name: "article-1405.sqlite3", year: "1405", built_at: "2026-12-28T10:12:39" },
        party: { code: "AG-9081", name: "محمد کاشانی" },
        statement_summary: { opening: 0, debit: 120000, credit: 20000, closing: 100000, rows: 2 },
        invoices: [{ no: "1001", date: "14050101", total: 120000, final_total: 120000, tax: 0, paid: 20000, lines: 2, descr: "" }],
        payments: [],
        goods: [],
        purchases: [{ no: "BUY-9999", date: "14050102", type: 1, total: 999999, final_total: 999999, tax: 0, paid: 0, lines: 1, descr: "should not be exposed" }],
        purchase_summary: { n: 1, total: 999999 },
        ledger: [],
        note: "Read-only snapshot from ARTICLE accounting data."
      }));
    });
    await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (upstream.address() as any).port;
    process.env.ARTICLE_API_BASE = `http://127.0.0.1:${upstreamPort}`;
    process.env.ARTICLE_API_TOKEN = TEST_ARTICLE_TOKEN;

    setDbPoolForTesting(mockPool as any);
    setAuthDbPoolOverrideForTesting(mockPool as any);
    const app = await createExpressApp({ skipDatabaseBootstrap: true });
    await new Promise<void>(resolve => {
      appServer = app.listen(0, "127.0.0.1", () => {
        const addr = appServer.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (appServer) await new Promise<void>(resolve => appServer.close(() => resolve()));
    if (upstream) await new Promise<void>(resolve => upstream.close(() => resolve()));
    setDbPoolForTesting(null);
    setAuthDbPoolOverrideForTesting(null);
    if (originalArticleToken === undefined) delete process.env.ARTICLE_API_TOKEN;
    else process.env.ARTICLE_API_TOKEN = originalArticleToken;
    if (originalArticleBase === undefined) delete process.env.ARTICLE_API_BASE;
    else process.env.ARTICLE_API_BASE = originalArticleBase;
    if (settingsExistedBefore && originalSettingsContent !== null) {
      fs.writeFileSync(SETTINGS_FILE, originalSettingsContent, "utf-8");
    } else if (fs.existsSync(SETTINGS_FILE)) {
      fs.unlinkSync(SETTINGS_FILE);
    }
  });

  it("rejects unauthenticated access to all Article routes with 401", async () => {
    for (const endpoint of ["/api/article/config", "/api/article/agents", "/api/article/statement/AG-9081", "/api/article/statement/AG-9081/pdf"]) {
      const r = await apiGet(endpoint);
      assert.equal(r.status, 401, `expected 401 for ${endpoint}`);
    }
    assert.equal(upstreamRequests.length, 0);
  });

  it("fails closed when the senior-admin toggle is absent (default off)", async () => {
    const cfg = await apiGet("/api/article/config", tokens.admin);
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.enabled, false);
    assert.equal(cfg.data.allowed, false);

    for (const endpoint of ["/api/article/agents", "/api/article/statement/AG-9081", "/api/article/statement/AG-9081/pdf"]) {
      const r = await apiGet(endpoint, tokens.admin);
      assert.equal(r.status, 403, `expected 403 for ${endpoint}`);
    }
    assert.equal(upstreamRequests.length, 0);
  });

  it("allows only SYSTEM_ADMIN to toggle articleStatementEnabled", async () => {
    const denied = await apiPost("/api/system-settings", tokens.manager, { articleStatementEnabled: true });
    assert.equal(denied.status, 403);

    const allowed = await apiPost("/api/system-settings", tokens.admin, { articleStatementEnabled: true });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.data.settings.articleStatementEnabled, true);
    assert.equal(allowed.data.settings.warehouseBypassEnabled, false);
  });

  it("serves statements for SYSTEM_ADMIN and SALES_MANAGER with server-side Bearer token only", async () => {
    const before = upstreamRequests.length;
    const r = await apiGet("/api/article/statement/AG-9081?from=14050101&to=14051229&order=asc&limit=10&orient=landscape&evil=drop", tokens.manager);
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.party.code, "AG-9081");
    assert.equal(upstreamRequests.length, before + 1);
    assert.equal(upstreamRequests[before].auth, `Bearer ${TEST_ARTICLE_TOKEN}`);
    assert.ok(upstreamRequests[before].url.includes("from=14050101"));
    assert.ok(upstreamRequests[before].url.includes("order=asc"));
    assert.ok(!upstreamRequests[before].url.includes("evil"));
    assert.ok(!JSON.stringify(r.data).includes(TEST_ARTICLE_TOKEN));
    assert.ok(!JSON.stringify(r.headers).includes(TEST_ARTICLE_TOKEN));
    assert.equal("purchases" in r.data, false, "purchase section must be omitted (no accounting data)");
    assert.equal("purchase_summary" in r.data, false);
    assert.ok(!JSON.stringify(r.data).includes("BUY-9999"));

    const admin = await apiGet("/api/article/statement/AG-6055", tokens.admin);
    assert.equal(admin.status, 403, "inactive representative account must be rejected even for admin");
  });

  it("restricts REPRESENTATIVE to their own active account and code", async () => {
    const own = await apiGet("/api/article/statement/AG-9081", tokens.rep);
    assert.equal(own.status, 200);
    assert.equal(own.data.party.code, "AG-9081");

    const foreign = await apiGet("/api/article/statement/AG-7023", tokens.rep);
    assert.equal(foreign.status, 403);

    const agents = await apiGet("/api/article/agents", tokens.rep);
    assert.equal(agents.status, 200);
    assert.equal(agents.data.count, 1);
    assert.equal(agents.data.items[0].agentCode, "AG-9081");

    const inactiveRep = await apiGet("/api/article/statement/AG-6055", tokens.repInactive);
    assert.equal(inactiveRep.status, 403);
  });

  it("rejects non-authorized roles and malformed representative codes", async () => {
    const cfg = await apiGet("/api/article/config", tokens.factory);
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.allowed, false);
    assert.equal((await apiGet("/api/article/agents", tokens.factory)).status, 403);
    assert.equal((await apiGet("/api/article/statement/AG-9081", tokens.factory)).status, 403);
    assert.equal((await apiGet("/api/article/statement/..%2F..%2Fetc", tokens.admin)).status, 400);
    assert.equal((await apiGet("/api/article/statement/", tokens.admin)).status, 404);
  });

  it("proxies PDF as attachment with no token leakage", async () => {
    const before = upstreamRequests.length;
    const r = await apiGet("/api/article/statement/AG-9081/pdf?orient=landscape", tokens.rep);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/pdf");
    assert.ok(String(r.headers.get("content-disposition")).includes("statement-AG-9081.pdf"));
    assert.ok(Buffer.isBuffer(r.data) && r.data.subarray(0, 8).toString().startsWith("%PDF-1.4"));
    assert.equal(upstreamRequests[before].auth, `Bearer ${TEST_ARTICLE_TOKEN}`);
    assert.ok(!JSON.stringify(r.headers).includes(TEST_ARTICLE_TOKEN));

    const denied = await apiGet("/api/article/statement/AG-6055/pdf", tokens.rep);
    assert.equal(denied.status, 403);
  });

  it("maps missing/invalid upstream token to 502 and missing environment token to 503", async () => {
    upstreamToken = "wrong-token";
    const badUpstream = await apiGet("/api/article/statement/AG-9081", tokens.admin);
    assert.equal(badUpstream.status, 502);
    upstreamToken = TEST_ARTICLE_TOKEN;

    delete process.env.ARTICLE_API_TOKEN;
    const missingEnv = await apiGet("/api/article/statement/AG-9081", tokens.admin);
    assert.equal(missingEnv.status, 503);
    process.env.ARTICLE_API_TOKEN = TEST_ARTICLE_TOKEN;
  });

  it("immediately closes access again when the toggle is turned off", async () => {
    const off = await apiPost("/api/system-settings", tokens.admin, { articleStatementEnabled: false });
    assert.equal(off.status, 200);
    assert.equal(off.data.settings.articleStatementEnabled, false);
    const cfg = await apiGet("/api/article/config", tokens.admin);
    assert.equal(cfg.data.enabled, false);
    assert.equal(cfg.data.allowed, false);
    assert.equal((await apiGet("/api/article/statement/AG-9081", tokens.admin)).status, 403);
  });
});
