import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createExpressApp } from "../server";
import { generateToken, setAuthDbPoolOverrideForTesting } from "../server/auth";
import { setDbPoolForTesting } from "../server/database";

class BootstrapMockPool {
  public productName = "تیزه طبرستان";

  public async query(sql: string, params: any[] = []) {
    const q = String(sql);
    if (q.includes("FROM app_users WHERE id = ?")) {
      return [[{
        id: "usr-admin", username: "admin", fullName: "ادمین ارشد", role: "SYSTEM_ADMIN",
        isEnabled: 1, tokenVersion: 0, mustChangePassword: 0
      }], []];
    }
    if (q.includes("FROM products")) {
      return [[{ id: "prod-1", name: this.productName, pricePerUnit: 100, unit: "کارتن", isEnabled: 1 }], []];
    }
    if (q.includes("FROM agents a")) return [[], []];
    if (q.includes("FROM shipping_companies")) return [[], []];
    if (q.includes("FROM permanent_drivers")) return [[], []];
    if (q.includes("FROM order_history")) return [[], []];
    if (q.includes("FROM orders")) return [[{
      id: "ord-1", orderNumber: "TCI-14050101-000001", status: "PENDING_APPROVAL",
      agentCode: "2334", productId: "prod-1", productName: this.productName, quantity: 1,
      createdAt: "2027-01-01T00:00:00.000Z", history: []
    }], []];
    if (q.includes("INSERT INTO user_activity_logs")) return [{ affectedRows: 1 }, []];
    return [[], []];
  }
  public async execute(sql: string, params: any[] = []) {
    return this.query(sql, params);
  }
  public async end() {
    return;
  }
}

const mockPool = new BootstrapMockPool();
const token = generateToken({ id: "usr-admin", username: "admin", role: "SYSTEM_ADMIN" });
let appServer: http.Server;
let baseUrl: string;

describe("Bootstrap conditional GET (ETag/304)", () => {
  before(async () => {
    setAuthDbPoolOverrideForTesting(mockPool as any);
    setDbPoolForTesting(mockPool as any);
    const expressApp = await createExpressApp({ skipDatabaseBootstrap: true });
    appServer = await new Promise<http.Server>(resolve => {
      const s = expressApp.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = appServer.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    setAuthDbPoolOverrideForTesting(null as any);
    setDbPoolForTesting(null as any);
    await new Promise<void>(resolve => appServer.close(() => resolve()));
  });

  it("returns stable ETag without volatile timestamp and 304 on unchanged data", async () => {
    const first = await fetch(`${baseUrl}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(first.status, 200);
    const body = await first.json();
    assert.equal(body.timestamp, undefined, "volatile timestamp must not defeat ETag revalidation");
    assert.ok(Array.isArray(body.products));
    const etag = first.headers.get("etag");
    assert.ok(etag, "bootstrap must expose an ETag");

    const second = await fetch(`${baseUrl}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${token}`, "If-None-Match": etag! }
    });
    assert.equal(second.status, 304, "unchanged bootstrap must return 304 with empty body");
    assert.equal((await second.text()).length, 0);
  });

  it("returns 200 with a new ETag when underlying data changes", async () => {
    const first = await fetch(`${baseUrl}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const etag = first.headers.get("etag");
    await first.text();

    mockPool.productName = "آجر نما نسوز";

    const changed = await fetch(`${baseUrl}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${token}`, "If-None-Match": etag! }
    });
    assert.equal(changed.status, 200);
    const body = await changed.json();
    assert.equal(body.products[0].name, "آجر نما نسوز");
    assert.notEqual(changed.headers.get("etag"), etag);
  });
});
