import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createExpressApp } from "../server";
import { generateToken, setAuthDbPoolOverrideForTesting } from "../server/auth";
import { setDbPoolForTesting } from "../server/database";

interface AgentRow {
  id: string;
  fullName: string;
  alias: string;
  agentCode: string;
  phoneNumber: string;
  address: string | null;
  area: string | null;
  territories: string | null;
  isEnabled: number;
  isExportAgent: number;
  personType: string;
  companyName: string | null;
  registrationNumber: string | null;
  economicCode: string | null;
  nationalId: string | null;
  nationalCode: string | null;
}

const ADMIN_USER = { id: "usr-admin", username: "admin", fullName: "ادمین ارشد", role: "SYSTEM_ADMIN", isEnabled: 1, tokenVersion: 0, mustChangePassword: 0 };
const adminToken = generateToken({ id: ADMIN_USER.id, username: ADMIN_USER.username, role: ADMIN_USER.role });

let agents: AgentRow[];
let users: any[];
let orders: any[];
let queries: string[];

function makeAgent(id: string, code: string, fullName: string): AgentRow {
  return {
    id, fullName, alias: fullName, agentCode: code, phoneNumber: "09124186280",
    address: "بهشهر", area: "سراسر کشور", territories: "[]", isEnabled: 1,
    isExportAgent: 0, personType: "REAL", companyName: null,
    registrationNumber: null, economicCode: null, nationalId: null, nationalCode: null
  };
}

class AgentIntegrityMockConnection {
  public async query(sql: string, params: any[] = []) {
    return pool.query(sql, params);
  }
  public async beginTransaction() { queries.push("BEGIN"); }
  public async commit() { queries.push("COMMIT"); }
  public async rollback() { queries.push("ROLLBACK"); }
  public release() { queries.push("RELEASE"); }
}

const pool = {
  query: async (sql: string, params: any[] = []) => {
    queries.push(sql);
    const q = String(sql);
    if (q.includes("FROM app_users WHERE id = ?")) {
      return [String(params[0]) === ADMIN_USER.id ? [ADMIN_USER] : [], []];
    }
    if (q.includes("SELECT COUNT(*) AS orderCount FROM orders WHERE agentCode = ?")) {
      return [[{ orderCount: orders.filter(o => o.agentCode === String(params[0])).length }], []];
    }
    if (q.includes("SELECT agentCode FROM agents WHERE id = ?")) {
      return [agents.filter(a => a.id === String(params[0])).map(a => ({ agentCode: a.agentCode })), []];
    }
    if (q.includes("SELECT agentCode, alias FROM agents WHERE id = ?")) {
      return [agents.filter(a => a.id === String(params[0])).map(a => ({ agentCode: a.agentCode, alias: a.alias })), []];
    }
    if (q.includes("UPDATE agents SET")) {
      const a = agents.find(x => x.id === String(params[15]));
      if (a) {
        a.fullName = params[0]; a.alias = params[1]; a.agentCode = params[2]; a.phoneNumber = params[3];
        a.address = params[4]; a.area = params[5]; a.territories = params[6]; a.isExportAgent = params[7];
        a.isEnabled = params[8]; a.personType = params[9]; a.companyName = params[10];
        a.registrationNumber = params[11]; a.economicCode = params[12]; a.nationalId = params[13];
        a.nationalCode = params[14] ?? a.nationalCode;
      }
      return [{ affectedRows: a ? 1 : 0 }, []];
    }
    if (q.includes("UPDATE app_users SET")) {
      return [{ affectedRows: 1 }, []];
    }
    if (q.includes("DELETE FROM app_users WHERE agentCode = ?")) {
      const before = users.length;
      users = users.filter(u => u.agentCode !== String(params[0]));
      return [{ affectedRows: before - users.length }, []];
    }
    if (q.includes("DELETE FROM agents WHERE id = ?")) {
      const before = agents.length;
      agents = agents.filter(a => a.id !== String(params[0]));
      return [{ affectedRows: before - agents.length }, []];
    }
    if (q.includes("FROM agents")) {
      return [agents, []];
    }
    if (q.includes("user_activity_logs")) {
      return [{ affectedRows: 1 }, []];
    }
    return [[], []];
  },
  async getConnection() { return new AgentIntegrityMockConnection(); },
  async execute(sql: string, params: any[] = []) { return this.query(sql, params); },
  async end() { return; }
};

let appServer: http.Server;
let baseUrl: string;

async function api(method: string, endpoint: string, body?: any) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: { Authorization: `Bearer ${adminToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: res.status, data: await res.json() };
}

describe("Agent management integrity", () => {
  before(async () => {
    agents = [makeAgent("ag-1", "2334", "محمد کاشانی"), makeAgent("ag-2", "3005", "آرمن شهبازی")];
    users = [{ id: "usr-rep-1", username: "rep_2334", role: "REPRESENTATIVE", agentCode: "2334", isEnabled: 1 },
             { id: "usr-rep-2", username: "rep_3005", role: "REPRESENTATIVE", agentCode: "3005", isEnabled: 1 }];
    orders = [{ id: "ord-1", agentCode: "2334" }];
    queries = [];
    setDbPoolForTesting(pool as any);
    setAuthDbPoolOverrideForTesting(pool as any);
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
    await new Promise<void>(resolve => appServer.close(() => resolve()));
    setDbPoolForTesting(null as any);
    setAuthDbPoolOverrideForTesting(null as any);
  });

  it("refuses to delete an agency that still has orders (no destructive DELETE issued)", async () => {
    queries = [];
    const res = await api("DELETE", "/api/agents/ag-1");
    assert.equal(res.status, 409);
    assert.equal(agents.length, 2);
    assert.equal(users.length, 2);
    assert.ok(!queries.some(q => q.includes("DELETE FROM agents") || q.includes("DELETE FROM app_users")));
    assert.ok(queries.includes("ROLLBACK"));
  });

  it("accepts a multi-province area longer than 100 characters and persists it", async () => {
    const longArea = "کل استان چهارمحال و بختیاری؛ کل استان کهگیلویه و بویراحمد؛ کل استان هرمزگان؛ کل استان اصفهان؛ کل استان فارس؛ کل استان تهران";
    assert.ok(longArea.length > 100);
    const res = await api("PUT", "/api/agents/ag-1", {
      ...agents[0],
      isEnabled: true,
      isExportAgent: false,
      area: longArea,
      territories: [{ province: "چهارمحال و بختیاری", allCities: true }, { province: "فارس", allCities: true }]
    });
    assert.equal(res.status, 200);
    assert.equal(agents[0].area, longArea);
  });

  it("deletes a linked user and an order-free agency atomically", async () => {
    queries = [];
    const res = await api("DELETE", "/api/agents/ag-2");
    assert.equal(res.status, 200);
    assert.equal(agents.length, 1);
    assert.equal(users.length, 1);
    assert.ok(queries.includes("BEGIN"));
    assert.ok(queries.includes("COMMIT"));
    assert.ok(queries.includes("DELETE FROM app_users WHERE agentCode = ?"));
    assert.ok(queries.includes("DELETE FROM agents WHERE id = ?"));
  });
});
