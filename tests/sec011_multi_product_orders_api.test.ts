import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { setDbPoolForTesting, resetDatabaseStateForTesting } from "../server/database";
import { generateToken, setAuthDbPoolOverrideForTesting } from "../server/auth";
import { createExpressApp } from "../server";

// ============================================================================
// SEC-011 Multi-Product Orders — Comprehensive Isolated Server/API Test Suite
// - Covers all 19 mandatory test scenarios against real Express routes
// - Uses an isolated in-memory transactional DB pool (no live DB, no DROP/TRUNCATE)
// ============================================================================

interface OrderRecord {
  id: string;
  orderNumber: string;
  customerName: string;
  agentCode: string;
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  destinationCity: string;
  exactAddress: string | null;
  phoneNumber: string;
  buyerName: string | null;
  notes: string | null;
  createdAt: string;
  sentToFactoryAt: string | null;
  status: string;
  priorityIndex: number;
  rejectionReason: string | null;
  vehicleType: string | null;
  driverName: string | null;
  driverPhone: string | null;
  licensePlate: string | null;
  shippingAgency: string | null;
  estimatedArrival: string | null;
  packagingType: string | null;
  warehouseDiscrepancy: string | null;
  securityDetained: string | null;
  recentlyEditedNotice: string | null;
  itemsJson: string | null;
  paymentTrackingCode: string | null;
  paymentReceiptUrl: string | null;
  paymentReceiptName: string | null;
  billOfLadingNumber: string | null;
  shippingCompanyId: string | null;
  isExportOrder: number;
  destinationCountry: string | null;
  deliveryLocationUrl: string | null;
  hasPendingEdit: number;
  pendingEditData: string | null;
  warehouseDetails: string | null;
  securityGateDetails: string | null;
  exitPermitNumber: string | null;
  loadedPalletsCount: number | null;
  weighbridgeNet: number | null;
  securitySealNumber: string | null;
}

interface OrderHistoryRecord {
  id: number;
  orderId: string;
  status: string;
  updatedAt: string;
  comment: string | null;
}

function countPlaceholders(sql: string): number {
  let count = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : "";
    if (ch === "'" && !inDouble && prev !== "\\") inSingle = !inSingle;
    else if (ch === '"' && !inSingle && prev !== "\\") inDouble = !inDouble;
    else if (ch === "?" && !inSingle && !inDouble) count++;
  }
  return count;
}

function splitTopLevelCommas(input: string): string[] {
  const result: string[] = [];
  let current = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const prev = i > 0 ? input[i - 1] : "";
    if (ch === "'" && !inDouble && prev !== "\\") inSingle = !inSingle;
    else if (ch === '"' && !inSingle && prev !== "\\") inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "(") depth++;
      else if (ch === ")" && depth > 0) depth--;
      else if (ch === "," && depth === 0) {
        result.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim().length > 0) result.push(current.trim());
  return result;
}

class IsolatedOrderDbPool {
  public users: any[] = [];
  public products: any[] = [];
  public orders: OrderRecord[] = [];
  public orderHistory: OrderHistoryRecord[] = [];
  public nextHistoryId = 1;
  public txStats = { begins: 0, commits: 0, rollbacks: 0, releases: 0 };
  public executedQueries: Array<{ sql: string; params: any[]; inTx: boolean }> = [];
  public failOnQueryPattern: ((sql: string) => Error | null) | null = null;

  constructor() {
    this.products = [
      { id: "p-1", name: "تایل گچی ساده ۶۰×۶۰", category: "تایل", pricePerUnit: 125000, unit: "متر مربع", isEnabled: 1 },
      { id: "p-2", name: "تایل گچی آکوستیک", category: "تایل", pricePerUnit: 165000.75, unit: "متر مربع", isEnabled: 1 },
      { id: "p-3", name: "سازه سپری کلیک T24", category: "سازه", pricePerUnit: 45000, unit: "شاخه", isEnabled: 1 },
      { id: "p-off", name: "محصول غیرفعال تست", category: "تایل", pricePerUnit: 99000, unit: "عدد", isEnabled: 0 }
    ];

    this.users = [
      {
        id: "u-rep-101",
        username: "rep_101",
        fullName: "نماینده اول",
        phoneNumber: "09120000101",
        role: "REPRESENTATIVE",
        agentCode: "AG-101",
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000001"
      },
      {
        id: "u-rep-202",
        username: "rep_202",
        fullName: "نماینده دوم",
        phoneNumber: "09120000202",
        role: "REPRESENTATIVE",
        agentCode: "AG-202",
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000002"
      },
      {
        id: "u-mgr",
        username: "mgr_sales",
        fullName: "مدیر فروش",
        phoneNumber: "09120000001",
        role: "SALES_MANAGER",
        agentCode: null,
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000003"
      },
      {
        id: "u-admin",
        username: "sys_admin",
        fullName: "مدیر سیستم",
        phoneNumber: "09120000009",
        role: "SYSTEM_ADMIN",
        agentCode: null,
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000004"
      },
      {
        id: "u-wh",
        username: "warehouse_user",
        fullName: "مسئول انبار",
        phoneNumber: "09120000005",
        role: "PRODUCT_WAREHOUSE",
        agentCode: null,
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000005"
      },
      {
        id: "u-trans",
        username: "factory_trans",
        fullName: "مسئول ترابری",
        phoneNumber: "09120000006",
        role: "FACTORY_TRANSPORT",
        agentCode: null,
        shippingCompanyId: null,
        isEnabled: 1,
        tokenVersion: 0,
        mustChangePassword: 0,
        password: "$2b$10$Sec011MultiProdTestHash00000000000000000000000006"
      }
    ];
  }

  public buildOrderRow(
    partial: Partial<OrderRecord> &
      Pick<OrderRecord, "id" | "orderNumber" | "customerName" | "agentCode" | "productId" | "productName" | "quantity" | "unit" | "destinationCity" | "phoneNumber" | "createdAt" | "status">
  ): OrderRecord {
    return {
      exactAddress: null,
      buyerName: null,
      notes: null,
      sentToFactoryAt: null,
      priorityIndex: 0,
      rejectionReason: null,
      vehicleType: null,
      driverName: null,
      driverPhone: null,
      licensePlate: null,
      shippingAgency: null,
      estimatedArrival: null,
      packagingType: null,
      warehouseDiscrepancy: null,
      securityDetained: null,
      recentlyEditedNotice: null,
      itemsJson: null,
      paymentTrackingCode: null,
      paymentReceiptUrl: null,
      paymentReceiptName: null,
      billOfLadingNumber: null,
      shippingCompanyId: null,
      isExportOrder: 0,
      destinationCountry: null,
      deliveryLocationUrl: null,
      hasPendingEdit: 0,
      pendingEditData: null,
      warehouseDetails: null,
      securityGateDetails: null,
      exitPermitNumber: null,
      loadedPalletsCount: null,
      weighbridgeNet: null,
      securitySealNumber: null,
      ...partial
    };
  }

  private snapshot() {
    return {
      orders: structuredClone(this.orders),
      orderHistory: structuredClone(this.orderHistory),
      nextHistoryId: this.nextHistoryId
    };
  }

  private restore(snap: { orders: OrderRecord[]; orderHistory: OrderHistoryRecord[]; nextHistoryId: number }) {
    this.orders = snap.orders;
    this.orderHistory = snap.orderHistory;
    this.nextHistoryId = snap.nextHistoryId;
  }

  private validateOrderConstraints(row: OrderRecord) {
    const requiredStrings: Array<[keyof OrderRecord, number]> = [
      ["id", 50],
      ["orderNumber", 50],
      ["customerName", 150],
      ["agentCode", 50],
      ["productId", 50],
      ["productName", 150],
      ["unit", 50],
      ["destinationCity", 100],
      ["phoneNumber", 20],
      ["createdAt", 50],
      ["status", 50]
    ];
    for (const [col, maxLen] of requiredStrings) {
      const val = row[col];
      if (val === null || val === undefined) {
        const err: any = new Error(`Column '${String(col)}' cannot be null`);
        err.code = "ER_BAD_NULL_ERROR";
        err.errno = 1048;
        throw err;
      }
      if (String(val).length > maxLen) {
        const err: any = new Error(`Data too long for column '${String(col)}'`);
        err.code = "ER_DATA_TOO_LONG";
        err.errno = 1406;
        throw err;
      }
    }
    if (!Number.isSafeInteger(row.quantity) || row.quantity < 1) {
      const err: any = new Error(`Invalid quantity '${row.quantity}'`);
      err.code = "ER_DATA_OUT_OF_RANGE";
      throw err;
    }
  }

  public async executeSql(sql: string, params: any[] = [], inTx: boolean = false): Promise<any> {
    this.executedQueries.push({ sql, params: [...params], inTx });

    if (this.failOnQueryPattern) {
      const injected = this.failOnQueryPattern(sql);
      if (injected) throw injected;
    }

    const expected = countPlaceholders(sql);
    if (expected !== params.length) {
      throw new Error(`SQL placeholder count mismatch: expected ${expected}, got ${params.length}. SQL: ${sql}`);
    }

    const q = sql.replace(/\s+/g, " ").trim();
    const upper = q.toUpperCase();

    if (upper === "SELECT 1" || upper === "SELECT 1 AS HEALTH_CHECK") {
      return [[{ 1: 1 }], []];
    }

    if (/^SELECT \* FROM app_users WHERE id = \?$/i.test(q)) {
      return [this.users.filter((u) => u.id === params[0]), []];
    }

    if (/^SELECT id, name(?:, pricePerUnit)?(?:, isEnabled)? FROM products WHERE id = \?(?: FOR UPDATE)?$/i.test(q)) {
      return [this.products.filter((p) => p.id === params[0]).map((p) => ({ id: p.id, name: p.name, pricePerUnit: p.pricePerUnit, isEnabled: p.isEnabled })), []];
    }
    if (/^SELECT id, name(?:, pricePerUnit)?(?:, isEnabled)? FROM products WHERE name = \?(?: FOR UPDATE)?$/i.test(q)) {
      return [this.products.filter((p) => p.name === params[0]).map((p) => ({ id: p.id, name: p.name, pricePerUnit: p.pricePerUnit, isEnabled: p.isEnabled })), []];
    }
    if (/^SELECT id, name(?:, pricePerUnit)?(?:, isEnabled)? FROM products WHERE id IN \(\?\)(?: FOR UPDATE)?$/i.test(q)) {
      const idSet = new Set(Array.isArray(params[0]) ? params[0] : [params[0]]);
      return [this.products.filter((p) => idSet.has(p.id)).map((p) => ({ id: p.id, name: p.name, pricePerUnit: p.pricePerUnit, isEnabled: p.isEnabled })), []];
    }
    if (/^SELECT \* FROM products$/i.test(q)) {
      return [this.products, []];
    }

    if (
      /^SELECT \* FROM orders WHERE id = \?(?: FOR UPDATE)?$/i.test(q) ||
      /^SELECT id, status, agentCode, shippingCompanyId(?:, hasPendingEdit)?(?:, securityDetained)? FROM orders WHERE id = \?(?: FOR UPDATE)?$/i.test(q) ||
      /^SELECT status, agentCode, shippingCompanyId FROM orders WHERE id = \?(?: FOR UPDATE)?$/i.test(q)
    ) {
      return [this.orders.filter((o) => o.id === params[0]).map((o) => ({ ...o })), []];
    }

    const selectOrderByStatusMatch = q.match(/^SELECT id FROM orders WHERE status = ('([^']+)'|\?)$/i);
    if (selectOrderByStatusMatch) {
      const expectedStatus = selectOrderByStatusMatch[1] === "?"
        ? params[0]
        : selectOrderByStatusMatch[2];
      return [this.orders
        .filter((o) => o.status === expectedStatus)
        .map((o) => ({ id: o.id })), []];
    }
    if (/^SELECT \* FROM orders ORDER BY priorityIndex ASC, createdAt DESC$/i.test(q)) {
      return [this.orders.map((o) => ({ ...o })), []];
    }
    if (/^SELECT \* FROM orders WHERE agentCode = \? ORDER BY priorityIndex ASC, createdAt DESC$/i.test(q)) {
      return [this.orders.filter((o) => o.agentCode === params[0]).map((o) => ({ ...o })), []];
    }
    if (/^SELECT \* FROM orders WHERE status IN \(([^)]+)\) ORDER BY priorityIndex ASC, createdAt DESC$/i.test(q)) {
      const m = q.match(/^SELECT \* FROM orders WHERE status IN \(([^)]+)\)/i)!;
      const statuses = m[1].split(",").map((s) => s.trim().replace(/^'|'$/g, ""));
      return [this.orders.filter((o) => statuses.includes(o.status)).map((o) => ({ ...o })), []];
    }

    if (/^SELECT \* FROM order_history WHERE orderId IN \(\?\) ORDER BY updatedAt ASC$/i.test(q)) {
      const ids = new Set(Array.isArray(params[0]) ? params[0] : [params[0]]);
      return [this.orderHistory.filter((h) => ids.has(h.orderId)), []];
    }
    if (/^SELECT \* FROM order_history ORDER BY updatedAt ASC$/i.test(q)) {
      return [this.orderHistory, []];
    }

    const insertOrderMatch = q.match(/^INSERT INTO orders\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]+)\)$/i);
    if (insertOrderMatch) {
      const cols = splitTopLevelCommas(insertOrderMatch[1]);
      const valueTokens = splitTopLevelCommas(insertOrderMatch[2]);
      let pIdx = 0;
      const rawObj: any = {};
      for (let i = 0; i < cols.length; i++) {
        const tok = valueTokens[i];
        if (tok === "?") rawObj[cols[i]] = params[pIdx++];
        else if (/^\d+$/.test(tok)) rawObj[cols[i]] = Number(tok);
        else if (/^null$/i.test(tok)) rawObj[cols[i]] = null;
        else rawObj[cols[i]] = tok.replace(/^'|'$/g, "");
      }
      const newOrder = this.buildOrderRow(rawObj);
      this.validateOrderConstraints(newOrder);
      this.orders.push(newOrder);
      return [{ affectedRows: 1 }, []];
    }

    const updateOrderMatch = q.match(
      /^UPDATE orders SET ([\s\S]+) WHERE id = \?((?: AND status = (?:\?|\'[^\']+\'))?)$/i
    );
    if (updateOrderMatch) {
      const setClause = updateOrderMatch[1];
      const whereClause = updateOrderMatch[2];
      const setParamCount = countPlaceholders(setClause);
      const orderId = params[setParamCount];
      const target = this.orders.find((o) => o.id === orderId);

      if (!target) return [{ affectedRows: 0, changedRows: 0 }, []];

      const statusMatch = whereClause.match(/AND status = ('([^']+)'|\?)/i);
      if (statusMatch) {
        const expectedStatus = statusMatch[1] === "?"
          ? params[setParamCount + 1]
          : statusMatch[2];

        if (target.status !== expectedStatus) {
          return [{ affectedRows: 0, changedRows: 0 }, []];
        }
      }

      const assignments = splitTopLevelCommas(setClause);
      let pIdx = 0;
      const updatedCopy: any = { ...target };

      for (const assign of assignments) {
        const eqIdx = assign.indexOf("=");
        const col = assign.slice(0, eqIdx).trim();
        const rhs = assign.slice(eqIdx + 1).trim();

        if (rhs === "?") updatedCopy[col] = params[pIdx++];
        else if (/^NULL$/i.test(rhs)) updatedCopy[col] = null;
        else if (/^\d+$/.test(rhs)) updatedCopy[col] = Number(rhs);
        else updatedCopy[col] = rhs.replace(/^'|'$/g, "");
      }

      this.validateOrderConstraints(updatedCopy);

      const changed = Object.keys(updatedCopy).some(
        (key) => updatedCopy[key] !== (target as any)[key]
      );

      Object.assign(target, updatedCopy);
      return [{ affectedRows: 1, changedRows: changed ? 1 : 0 }, []];
    }
    const insertHistoryValuesMatch = q.match(
      /^INSERT INTO order_history\s*\(\s*orderId\s*,\s*status\s*,\s*updatedAt\s*,\s*comment\s*\)\s*VALUES\s*\(([\s\S]+)\)$/i
    );
    if (insertHistoryValuesMatch) {
      const valueTokens = splitTopLevelCommas(insertHistoryValuesMatch[1]);
      let pIdx = 0;
      const vals = valueTokens.map((tok) => (tok === "?" ? params[pIdx++] : tok.replace(/^'|'$/g, "")));
      const [orderId, status, updatedAt, comment] = vals;
      if (!this.orders.some((o) => o.id === orderId)) {
        const err: any = new Error(`FK violation on orderId='${orderId}'`);
        err.code = "ER_NO_REFERENCED_ROW_2";
        throw err;
      }
      this.orderHistory.push({
        id: this.nextHistoryId++,
        orderId: String(orderId),
        status: String(status),
        updatedAt: String(updatedAt),
        comment: comment !== undefined && comment !== null ? String(comment) : null
      });
      return [{ affectedRows: 1 }, []];
    }

    throw new Error(`Unhandled SQL in IsolatedOrderDbPool: ${q}`);
  }

  public async query(sql: string, params: any[] = []) {
    return this.executeSql(sql, params, false);
  }
  public async execute(sql: string, params: any[] = []) {
    return this.executeSql(sql, params, false);
  }
  public async getConnection() {
    let txSnap: ReturnType<IsolatedOrderDbPool["snapshot"]> | null = null;
    let inTx = false;
    return {
      beginTransaction: async () => {
        this.txStats.begins++;
        inTx = true;
        txSnap = this.snapshot();
      },
      query: async (sql: string, params: any[] = []) => this.executeSql(sql, params, inTx),
      execute: async (sql: string, params: any[] = []) => this.executeSql(sql, params, inTx),
      commit: async () => {
        this.txStats.commits++;
        inTx = false;
        txSnap = null;
      },
      rollback: async () => {
        this.txStats.rollbacks++;
        if (txSnap) {
          this.restore(txSnap);
          txSnap = null;
        }
        inTx = false;
      },
      release: () => {
        this.txStats.releases++;
      }
    };
  }
  public async end() {
    return;
  }
}

async function startIsolatedServer(pool: IsolatedOrderDbPool): Promise<{ server: http.Server; baseUrl: string }> {
  setDbPoolForTesting(pool as any);
  setAuthDbPoolOverrideForTesting(pool as any);
  const app: express.Express = await createExpressApp({ skipDatabaseBootstrap: true });
  return await new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address() as any;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function apiRequest(
  baseUrl: string,
  method: string,
  path: string,
  token?: string,
  body?: any,
  rawBodyOverride?: string
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: rawBodyOverride !== undefined ? rawBodyOverride : body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

describe("SEC-011 Multi-Product Orders API — Complete 19-Scenario Hardening Suite", () => {
  let pool: IsolatedOrderDbPool;
  let server: http.Server;
  let baseUrl: string;
  let rep101Token: string;
  let rep202Token: string;
  let mgrToken: string;
  let adminToken: string;
  let warehouseToken: string;
  let transportToken: string;

  beforeEach(async () => {
    resetDatabaseStateForTesting();
    pool = new IsolatedOrderDbPool();
    const started = await startIsolatedServer(pool);
    server = started.server;
    baseUrl = started.baseUrl;

    rep101Token = generateToken({ id: "u-rep-101", username: "rep_101", role: "REPRESENTATIVE", tokenVersion: 0 });
    rep202Token = generateToken({ id: "u-rep-202", username: "rep_202", role: "REPRESENTATIVE", tokenVersion: 0 });
    mgrToken = generateToken({ id: "u-mgr", username: "mgr_sales", role: "SALES_MANAGER", tokenVersion: 0 });
    adminToken = generateToken({ id: "u-admin", username: "sys_admin", role: "SYSTEM_ADMIN", tokenVersion: 0 });
    warehouseToken = generateToken({ id: "u-wh", username: "warehouse_user", role: "PRODUCT_WAREHOUSE", tokenVersion: 0 });
    transportToken = generateToken({ id: "u-trans", username: "factory_trans", role: "FACTORY_TRANSPORT", tokenVersion: 0 });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setAuthDbPoolOverrideForTesting(null);
    resetDatabaseStateForTesting();
  });

  const baseOrderMeta = {
    customerName: "پروژه ساختمانی طبرستان",
    phoneNumber: "09123456789",
    destinationCity: "ساری",
    unit: "متر مربع"
  };

  it("Scenario 1 & 2: creates a valid multi-product order with positive integer quantities and stores compacted items", async () => {
    const res = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-1",
      productName: "تایل گچی ساده ۶۰×۶۰ (120) + سازه سپری کلیک T24 (80)",
      quantity: 200,
      itemsJson: JSON.stringify([
        { productId: "p-1", quantity: 120, pricePerUnit: 125000 },
        { productId: "p-3", quantity: 80, pricePerUnit: 45000 }
      ])
    });

    assert.equal(res.status, 201);
    assert.equal(pool.orders.length, 1);
    assert.equal(pool.orders[0].productId, "p-1");
    assert.equal(pool.orders[0].productName, "تایل گچی ساده ۶۰×۶۰ (120) + سازه سپری کلیک T24 (80)");
    assert.equal(pool.orders[0].unit, "متر مربع");
    assert.equal(pool.orders[0].quantity, 200);
    assert.equal(
      pool.orders[0].itemsJson,
      JSON.stringify([
        { id: "p-1", q: 120, p: 125000 },
        { id: "p-3", q: 80, p: 45000 }
      ])
    );
    assert.equal(pool.orderHistory.length, 1);
  });

  it("rejects non-boolean export flags on create and accepts boolean true", async () => {
    for (const invalidFlag of ["true", 1, null]) {
      const invalid = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
        ...baseOrderMeta,
        productId: "p-1",
        productName: "Export flag test order",
        quantity: 10,
        isExportOrder: invalidFlag
      });
      assert.equal(invalid.status, 400);
    }
    assert.equal(pool.orders.length, 0);

    const valid = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-1",
      productName: "Export flag test order",
      quantity: 10,
      isExportOrder: true
    });
    assert.equal(valid.status, 201);
    assert.equal(pool.orders.length, 1);
    assert.equal(pool.orders[0].isExportOrder, 1);
  });

  it("Scenario 3: rejects fractional quantities in itemsJson or top-level quantity with HTTP 400", async () => {
    for (const payload of [
      { ...baseOrderMeta, quantity: 10.5, itemsJson: [{ id: "p-1", q: 10 }] },
      { ...baseOrderMeta, quantity: 15, itemsJson: [{ id: "p-1", q: 10 }, { id: "p-2", q: 5.25 }] },
      { ...baseOrderMeta, itemsJson: [{ id: "p-1", q: "۱۲.۵" }] },
      { ...baseOrderMeta, productId: "p-1", productName: "تایل گچی ساده ۶۰×۶۰", quantity: 12.75 }
    ]) {
      const res = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, payload);
      assert.equal(res.status, 400);
    }
    assert.equal(pool.orders.length, 0);
  });

  it("Scenario 4: rejects zero and negative quantities in itemsJson and legacy single-product orders", async () => {
    for (const badQty of [0, -1, -50, "0", "-5"]) {
      const resMulti = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
        ...baseOrderMeta,
        itemsJson: [{ id: "p-1", q: 10 }, { id: "p-2", q: badQty }]
      });
      assert.equal(resMulti.status, 400);

      const resSingle = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
        ...baseOrderMeta,
        productId: "p-1",
        productName: "تایل گچی ساده ۶۰×۶۰",
        quantity: badQty
      });
      assert.equal(resSingle.status, 400);
    }
    assert.equal(pool.orders.length, 0);
  });

  it("Scenario 5: rejects quantities outside Safe Integer range and overflowing multi-item sums", async () => {
    for (const payload of [
      { ...baseOrderMeta, productId: "p-1", productName: "تایل گچی ساده ۶۰×۶۰", quantity: Number.MAX_SAFE_INTEGER + 1 },
      { ...baseOrderMeta, itemsJson: [{ id: "p-1", q: 9007199254740992 }] },
      { ...baseOrderMeta, itemsJson: [{ id: "p-1", q: "1e20" }] },
      { ...baseOrderMeta, itemsJson: [{ id: "p-1", q: Number.MAX_SAFE_INTEGER - 10 }, { id: "p-2", q: 25 }] }
    ]) {
      const res = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, payload);
      assert.equal(res.status, 400);
    }
    assert.equal(pool.orders.length, 0);
  });

  it("Scenario 6: auto-calculates total quantity when top-level quantity is omitted or null with itemsJson", async () => {
    const resOmitted = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-1", q: 40, p: 125000 },
        { id: "p-2", q: 60, p: 165000 }
      ]
    });
    assert.equal(resOmitted.status, 201);
    assert.equal(pool.orders[0].quantity, 100);
    assert.equal(pool.orders[0].productId, "p-1");

    const resNull = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      quantity: null,
      itemsJson: [
        { id: "p-2", q: 25, p: 165000 },
        { id: "p-3", q: 15, p: 45000 }
      ]
    });
    assert.equal(resNull.status, 201);
    assert.equal(pool.orders[1].quantity, 40);
    assert.equal(pool.orders[1].productId, "p-2");
  });

  it("Scenario 7: rejects mismatched top-level quantity vs itemsJson sum with HTTP 400", async () => {
    const res = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      quantity: 150,
      itemsJson: [
        { id: "p-1", q: 40 },
        { id: "p-2", q: 60 }
      ]
    });
    assert.equal(res.status, 400);
    assert.equal(pool.orders.length, 0);
  });

  it("Scenario 8 & 9: rejects nonexistent and disabled products in 1st, 2nd, or subsequent items", async () => {
    const missingFirstRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-missing-first", q: 10 },
        { id: "p-2", q: 20 }
      ]
    });
    assert.equal(missingFirstRes.status, 400);

    const disabledFirstRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-off", q: 10 },
        { id: "p-1", q: 20 }
      ]
    });
    assert.equal(disabledFirstRes.status, 400);

    const missingRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-1", q: 10 },
        { id: "p-does-not-exist", q: 20 }
      ]
    });
    assert.equal(missingRes.status, 400);

    const disabledRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-1", q: 10 },
        { id: "p-2", q: 15 },
        { id: "p-off", q: 5 }
      ]
    });
    assert.equal(disabledRes.status, 400);
    assert.equal(pool.orders.length, 0);
  });

  it("Scenario 10 & 11: accepts decimal item prices and rejects negative/NaN/Infinity/invalid prices", async () => {
    const okDecimal = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [
        { id: "p-1", q: 10, p: 125000.75 },
        { id: "p-2", q: 20, p: 1 }
      ]
    });
    assert.equal(okDecimal.status, 201);
    const saved = JSON.parse(pool.orders[0].itemsJson || "[]");
    assert.equal(saved[0].p, 125000);
    assert.equal(saved[1].p, 165000.75);

    for (const badPrice of [0, -0.01, -500, "NaN", "Infinity", "abc", true]) {
      const failRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
        ...baseOrderMeta,
        itemsJson: [{ id: "p-1", q: 10, p: badPrice }]
      });
      assert.equal(failRes.status, 400);
    }
    assert.equal(pool.orders.length, 1);
  });

  it("Scenario 12: preserves legacy single-product order creation when itemsJson is omitted", async () => {
    const res = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-1",
      productName: "تایل گچی ساده ۶۰×۶۰",
      quantity: 75
    });
    assert.equal(res.status, 201);
    assert.equal(pool.orders.length, 1);
    assert.equal(pool.orders[0].productId, "p-1");
    assert.equal(pool.orders[0].quantity, 75);
    assert.equal(pool.orders[0].itemsJson, JSON.stringify([{ id: "p-1", q: 75, p: 125000 }]));
  });

  it("Scenario 13, 14, 15 & 16: validates multi-product PATCH /edit (accepts valid, rejects fractional/mismatch/missing/disabled)", async () => {
    pool.orders.push(
      pool.buildOrderRow({
        id: "ord-edit-1",
        orderNumber: "TCI-14040210-100001",
        customerName: "مشتری تست ویرایش",
        agentCode: "AG-101",
        productId: "p-1",
        productName: "تایل گچی ساده ۶۰×۶۰",
        quantity: 50,
        unit: "متر مربع",
        destinationCity: "ساری",
        phoneNumber: "09123456789",
        createdAt: "2026-02-10T08:00:00.000Z",
        status: "APPROVED_BY_SALES",
        itemsJson: JSON.stringify([{ id: "p-1", q: 50, p: 125000 }])
      })
    );

    // Scenario 14: fractional quantity
    const fracEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [{ id: "p-1", q: 12.5 }]
    });
    assert.equal(fracEdit.status, 400);

    // Scenario 15: mismatched total quantity sum
    const sumMismatchEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      quantity: 99,
      itemsJson: [
        { id: "p-1", q: 30 },
        { id: "p-2", q: 40 }
      ]
    });
    assert.equal(sumMismatchEdit.status, 400);

    // Scenario 15b: overflowing sum on edit
    const overflowEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [
        { id: "p-1", q: Number.MAX_SAFE_INTEGER - 5 },
        { id: "p-2", q: 20 }
      ]
    });
    assert.equal(overflowEdit.status, 400);

    // Scenario 16: nonexistent or disabled product in 1st or 2nd item on edit
    const missingFirstEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [{ id: "p-unknown", q: 20 }, { id: "p-1", q: 30 }]
    });
    assert.equal(missingFirstEdit.status, 400);

    const disabledFirstEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [{ id: "p-off", q: 20 }, { id: "p-1", q: 30 }]
    });
    assert.equal(disabledFirstEdit.status, 400);

    const missingProdEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [
        { id: "p-1", q: 20 },
        { id: "p-unknown", q: 30 }
      ]
    });
    assert.equal(missingProdEdit.status, 400);

    const disabledProdEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      itemsJson: [
        { id: "p-1", q: 20 },
        { id: "p-off", q: 30 }
      ]
    });
    assert.equal(disabledProdEdit.status, 400);

    for (const invalidFlag of ["true", 1, null]) {
      const invalidFlagEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
        isExportOrder: invalidFlag
      });
      assert.equal(invalidFlagEdit.status, 400);
    }

    assert.equal(pool.orders[0].hasPendingEdit, 0);
    assert.equal(pool.orders[0].pendingEditData, null);
    assert.equal(pool.orderHistory.length, 0);

    // Scenario 13: valid multi-product edit with quantity: null auto-calculation & approval
    const validEdit = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/edit", rep101Token, {
      productId: "p-2",
      productName: "تایل گچی آکوستیک + سازه سپری کلیک T24",
      quantity: null,
      unit: "شاخه",
      isExportOrder: true,
      itemsJson: [
        { id: "p-2", q: 65, p: 165000.5 },
        { id: "p-3", q: 35, p: 45000 }
      ]
    });
    assert.equal(validEdit.status, 200);
    assert.equal(pool.orders[0].hasPendingEdit, 1);

    const approve = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-edit-1/approve-edit", mgrToken);
    assert.equal(approve.status, 200);
    assert.equal(pool.orders[0].productId, "p-2");
    assert.equal(pool.orders[0].unit, "شاخه");
    assert.equal(pool.orders[0].quantity, 100);
    assert.equal(pool.orders[0].isExportOrder, 1);
    assert.equal(pool.orders[0].hasPendingEdit, 0);
  });

  it("Scenario 17 & 18: re-validates on manager approval, rejects tampered/disabled data, and guarantees zero mutation + full rollback on error", async () => {
    const originalItems = JSON.stringify([{ id: "p-1", q: 50, p: 125000 }]);
    pool.orders.push(
      pool.buildOrderRow({
        id: "ord-rollback-1",
        orderNumber: "TCI-14040210-100002",
        customerName: "مشتری تست تراکنش",
        buyerName: "خریدار اصلی",
        agentCode: "AG-101",
        productId: "p-1",
        productName: "تایل گچی ساده ۶۰×۶۰",
        quantity: 50,
        unit: "متر مربع",
        destinationCity: "بابل",
        phoneNumber: "09123456789",
        createdAt: "2026-02-10T09:00:00.000Z",
        status: "APPROVED_BY_SALES",
        itemsJson: originalItems
      })
    );

    // Rep submits valid edit while p-2 is enabled
    const editRes = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-rollback-1/edit", rep101Token, {
      buyerName: "خریدار ویرایش شده",
      productId: "p-1",
      quantity: 80,
      itemsJson: [
        { id: "p-1", q: 50, p: 125000 },
        { id: "p-2", q: 30, p: 165000 }
      ]
    });
    assert.equal(editRes.status, 200);
    const historyAfterEdit = pool.orderHistory.length;

    // Product p-2 becomes disabled before Sales Manager approves -> approve-edit must reject & roll back
    pool.products.find((p) => p.id === "p-2").isEnabled = 0;
    const approveDisabled = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-rollback-1/approve-edit", mgrToken);
    assert.equal(approveDisabled.status, 400);
    assert.equal(pool.orders[0].buyerName, "خریدار اصلی");
    assert.equal(pool.orders[0].quantity, 50);
    assert.equal(pool.orders[0].itemsJson, originalItems);
    assert.equal(pool.orders[0].hasPendingEdit, 1);
    assert.equal(pool.orderHistory.length, historyAfterEdit);
    assert.equal(pool.txStats.rollbacks, 1);

    // Tampered pendingEditData in DB (mismatched quantity sum) -> approve-edit must independently reject & roll back
    pool.products.find((p) => p.id === "p-2").isEnabled = 1;
    pool.orders[0].pendingEditData = JSON.stringify({
      buyerName: "خریدار دستکاری شده",
      productId: "p-1",
      quantity: 999,
      itemsJson: JSON.stringify([{ id: "p-1", q: 50 }, { id: "p-2", q: 30 }])
    });
    const approveTampered = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-rollback-1/approve-edit", mgrToken);
    assert.equal(approveTampered.status, 400);
    assert.equal(pool.orders[0].buyerName, "خریدار اصلی");
    assert.equal(pool.orders[0].quantity, 50);
    assert.equal(pool.orderHistory.length, historyAfterEdit);
    assert.equal(pool.txStats.rollbacks, 2);

    // Tampered pendingEditData with a non-boolean export flag -> approval must reject & roll back
    pool.orders[0].pendingEditData = JSON.stringify({
      buyerName: "Tampered buyer",
      productId: "p-1",
      quantity: 50,
      itemsJson: JSON.stringify([{ id: "p-1", q: 50 }]),
      isExportOrder: "true"
    });
    const approveInvalidExportFlag = await apiRequest(baseUrl, "PATCH", "/api/orders/ord-rollback-1/approve-edit", mgrToken);
    assert.equal(approveInvalidExportFlag.status, 400);
    assert.equal(pool.orders[0].buyerName, "خریدار اصلی");
    assert.equal(pool.orders[0].quantity, 50);
    assert.equal(pool.orders[0].hasPendingEdit, 1);
    assert.equal(pool.orderHistory.length, historyAfterEdit);
    assert.equal(pool.txStats.rollbacks, 3);

    // Mid-transaction SQL failure on INSERT INTO order_history during POST /api/orders -> rolls back INSERT INTO orders
    const ordersBeforeFail = pool.orders.length;
    pool.failOnQueryPattern = (sql) =>
      /INSERT INTO order_history/i.test(sql) ? new Error("Simulated mid-tx order_history error") : null;
    const postFail = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [{ id: "p-1", q: 10 }]
    });
    assert.equal(postFail.status, 500);
    assert.equal(pool.orders.length, ordersBeforeFail);
    assert.equal(pool.txStats.rollbacks, 4);
  });

  it("Scenario 19 & Input Hardening: enforces RBAC, agentCode anti-spoofing, ownership isolation, price-stripping, and 400 on malformed JSON", async () => {
    // 1. Unauthenticated access rejected with 401
    const unauth = await apiRequest(baseUrl, "POST", "/api/orders", undefined, { ...baseOrderMeta, quantity: 10, productId: "p-1" });
    assert.equal(unauth.status, 401);

    // 2. Malformed JSON syntax & non-object payload return controlled HTTP 400 (never 500)
    const malformedJson = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, undefined, '{"customerName": bad');
    assert.equal(malformedJson.status, 400);

    const arrayBody = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, [{ id: "p-1", q: 10 }]);
    assert.equal(arrayBody.status, 400);

    // 3. Representative anti-spoofing: rep101 attempts to forge agentCode "AG-202" -> forced to "AG-101"
    const createRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      agentCode: "AG-202",
      itemsJson: [
        { id: "p-1", q: 30, p: 125000 },
        { id: "p-2", q: 20, p: 165000.75 }
      ]
    });
    assert.equal(createRes.status, 201);
    assert.equal(pool.orders[0].agentCode, "AG-101");
    const ordId = pool.orders[0].id;
    pool.orders[0].status = "VEHICLE_ASSIGNED";

    // 4. Cross-representative ownership check: rep202 cannot read or edit rep101's order -> 403
    const crossRead = await apiRequest(baseUrl, "GET", `/api/orders/${ordId}`, rep202Token);
    assert.equal(crossRead.status, 403);
    const crossEdit = await apiRequest(baseUrl, "PATCH", `/api/orders/${ordId}/edit`, rep202Token, { notes: "unauthorized" });
    assert.equal(crossEdit.status, 403);

    // 5. Representative cannot approve their own edit -> 403
    const repApprove = await apiRequest(baseUrl, "PATCH", `/api/orders/${ordId}/approve-edit`, rep101Token);
    assert.equal(repApprove.status, 403);

    // 6. Operational roles (PRODUCT_WAREHOUSE / FACTORY_TRANSPORT) cannot mutate orders (403) and see stripped prices on read
    const whCreate = await apiRequest(baseUrl, "POST", "/api/orders", warehouseToken, {
      ...baseOrderMeta,
      itemsJson: [{ id: "p-1", q: 10 }]
    });
    assert.equal(whCreate.status, 403);
    const trApprove = await apiRequest(baseUrl, "PATCH", `/api/orders/${ordId}/approve-edit`, transportToken);
    assert.equal(trApprove.status, 403);

    const whOrders = await apiRequest(baseUrl, "GET", `/api/orders/${ordId}`, warehouseToken);
    assert.equal(whOrders.status, 200);
    const strippedItems = JSON.parse(whOrders.data.itemsJson || "[]");
    assert.equal(strippedItems.length, 2);
    assert.equal(strippedItems[0].p, undefined);
    assert.equal(strippedItems[1].p, undefined);

    // 7. System admin retains visibility with prices preserved
    const adminRead = await apiRequest(baseUrl, "GET", `/api/orders/${ordId}`, adminToken);
    assert.equal(adminRead.status, 200);
    const fullItems = JSON.parse(adminRead.data.itemsJson || "[]");
    assert.equal(fullItems[1].p, 165000.75);
  });
  it("SEC-011 Bulk Approve: changes only eligible unique orders and records accurate history", async () => {
    const makeOrder = (id: string, status: string) => pool.buildOrderRow({
      id,
      orderNumber: `NO-${id}`,
      customerName: "Bulk test customer",
      agentCode: "AG-101",
      productId: "p-1",
      productName: "Bulk test product",
      quantity: 10,
      unit: "عدد",
      destinationCity: "ساری",
      phoneNumber: "09123456789",
      createdAt: new Date().toISOString(),
      status
    });

    pool.orders.push(
      makeOrder("ord-bulk-pending", "PENDING_APPROVAL"),
      makeOrder("ord-bulk-already-approved", "APPROVED_BY_SALES")
    );

    const response = await apiRequest(
      baseUrl,
      "POST",
      "/api/orders/bulk-approve",
      mgrToken,
      {
        orderIds: [
          "ord-bulk-pending",
          "ord-bulk-already-approved",
          "ord-bulk-pending"
        ]
      }
    );

    assert.equal(response.status, 200);
    assert.equal(response.data.count, 1);
    assert.equal(
      pool.orders.find((o) => o.id === "ord-bulk-pending")?.status,
      "APPROVED_BY_SALES"
    );
    assert.equal(
      pool.orders.find((o) => o.id === "ord-bulk-already-approved")?.status,
      "APPROVED_BY_SALES"
    );
    assert.equal(pool.orderHistory.length, 1);
    assert.equal(pool.orderHistory[0].orderId, "ord-bulk-pending");
    assert.equal(pool.orderHistory[0].status, "APPROVED_BY_SALES");
  });

  it("SEC-011 Bulk Dispatch: dispatches only approved orders and records matching history", async () => {
    const makeOrder = (id: string, status: string) => pool.buildOrderRow({
      id,
      orderNumber: `NO-${id}`,
      customerName: "Bulk dispatch customer",
      agentCode: "AG-101",
      productId: "p-1",
      productName: "Bulk test product",
      quantity: 10,
      unit: "عدد",
      destinationCity: "ساری",
      phoneNumber: "09123456789",
      createdAt: new Date().toISOString(),
      status
    });

    pool.orders.push(
      makeOrder("ord-dispatch-approved", "APPROVED_BY_SALES"),
      makeOrder("ord-dispatch-pending", "PENDING_APPROVAL")
    );

    const response = await apiRequest(
      baseUrl,
      "POST",
      "/api/orders/bulk-dispatch",
      mgrToken
    );

    assert.equal(response.status, 200);
    assert.equal(response.data.count, 1);
    assert.equal(
      pool.orders.find((o) => o.id === "ord-dispatch-approved")?.status,
      "SENT_TO_FACTORY"
    );
    assert.equal(
      pool.orders.find((o) => o.id === "ord-dispatch-pending")?.status,
      "PENDING_APPROVAL"
    );
    assert.equal(pool.orderHistory.length, 1);
    assert.equal(pool.orderHistory[0].orderId, "ord-dispatch-approved");
    assert.equal(pool.orderHistory[0].status, "SENT_TO_FACTORY");
  });

  it("SEC-011 Bulk Dispatch: stamps one identical batch time on every order in the batch", async () => {
    const makeOrder = (id: string, createdAt: string) => pool.buildOrderRow({
      id,
      orderNumber: `NO-${id}`,
      customerName: "Batch time customer",
      agentCode: "AG-101",
      productId: "p-1",
      productName: "Batch time product",
      quantity: 10,
      unit: "عدد",
      destinationCity: "ساری",
      phoneNumber: "09123456789",
      createdAt,
      status: "APPROVED_BY_SALES"
    });

    pool.orders.push(
      makeOrder("ord-batch-first", "2026-01-01T00:00:00.000Z"),
      makeOrder("ord-batch-second", "2026-01-02T00:00:00.000Z"),
      makeOrder("ord-batch-third", "2026-01-03T00:00:00.000Z")
    );

    const response = await apiRequest(baseUrl, "POST", "/api/orders/bulk-dispatch", mgrToken);

    assert.equal(response.status, 200);
    assert.equal(response.data.count, 3);

    const stamps = ["ord-batch-first", "ord-batch-second", "ord-batch-third"].map(
      (id) => pool.orders.find((o) => o.id === id)?.sentToFactoryAt
    );

    for (const stamp of stamps) {
      assert.ok(stamp, "each dispatched order must receive sentToFactoryAt");
    }

    assert.equal(
      new Set(stamps).size,
      1,
      "all orders of one batch must share the exact same sentToFactoryAt"
    );

    const batchMs = new Date(stamps[0] as string).getTime();
    assert.ok(batchMs <= Date.now(), "batch timestamp must not be in the future");
  });

  it("SEC-011 Bulk Dispatch: rolls back every order and history entry after a mid-transaction failure", async () => {
    const makeOrder = (id: string) => pool.buildOrderRow({
      id,
      orderNumber: `NO-${id}`,
      customerName: "Bulk rollback customer",
      agentCode: "AG-101",
      productId: "p-1",
      productName: "Bulk test product",
      quantity: 10,
      unit: "عدد",
      destinationCity: "ساری",
      phoneNumber: "09123456789",
      createdAt: new Date().toISOString(),
      status: "APPROVED_BY_SALES"
    });

    pool.orders.push(
      makeOrder("ord-dispatch-rollback-1"),
      makeOrder("ord-dispatch-rollback-2")
    );

    let historyInsertAttempts = 0;
    pool.failOnQueryPattern = (sql) => {
      if (/INSERT INTO order_history/i.test(sql)) {
        historyInsertAttempts++;
        if (historyInsertAttempts === 2) {
          return new Error("Simulated bulk-dispatch history failure");
        }
      }
      return null;
    };

    const response = await apiRequest(
      baseUrl,
      "POST",
      "/api/orders/bulk-dispatch",
      mgrToken
    );

    assert.equal(response.status, 500);
    assert.equal(
      pool.orders.every((o) => o.status === "APPROVED_BY_SALES"),
      true
    );
    assert.equal(pool.orderHistory.length, 0);
    assert.equal(pool.txStats.rollbacks, 1);
    assert.equal(pool.txStats.commits, 0);
  });
  it("SEC-011 Bulk Approve: rolls back all orders and history after a mid-transaction failure", async () => {
    const makeOrder = (id: string) => pool.buildOrderRow({
      id,
      orderNumber: `NO-${id}`,
      customerName: "Bulk approval rollback customer",
      agentCode: "AG-101",
      productId: "p-1",
      productName: "Bulk test product",
      quantity: 10,
      unit: "عدد",
      destinationCity: "ساری",
      phoneNumber: "09123456789",
      createdAt: new Date().toISOString(),
      status: "PENDING_APPROVAL"
    });

    pool.orders.push(
      makeOrder("ord-approve-rollback-1"),
      makeOrder("ord-approve-rollback-2")
    );

    let historyInsertAttempts = 0;
    pool.failOnQueryPattern = (sql) => {
      if (/INSERT INTO order_history/i.test(sql)) {
        historyInsertAttempts++;
        if (historyInsertAttempts === 2) {
          return new Error("Simulated bulk-approve history failure");
        }
      }
      return null;
    };

    const response = await apiRequest(
      baseUrl,
      "POST",
      "/api/orders/bulk-approve",
      mgrToken,
      {
        orderIds: [
          "ord-approve-rollback-1",
          "ord-approve-rollback-2"
        ]
      }
    );

    assert.equal(response.status, 500);
    assert.equal(
      pool.orders.every((o) => o.status === "PENDING_APPROVAL"),
      true
    );
    assert.equal(pool.orderHistory.length, 0);
    assert.equal(pool.txStats.rollbacks, 1);
    assert.equal(pool.txStats.commits, 0);
  });

  it("Scenario 20: STRICT_SUSPEND blocks workflow progress while a pending edit awaits manager review", async () => {
    const createRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-1",
      productName: "تایل گچی ساده ۶۰×۶۰",
      quantity: 100
    });
    assert.equal(createRes.status, 201);
    const orderId = pool.orders[0].id;

    const approveRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/approve`, mgrToken);
    assert.equal(approveRes.status, 200);
    assert.equal(pool.orders[0].status, "APPROVED_BY_SALES");

    const noPendingApprove = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/approve-edit`, mgrToken);
    assert.equal(noPendingApprove.status, 400);
    const noPendingReject = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/reject-edit`, mgrToken);
    assert.equal(noPendingReject.status, 400);

    const editRes1 = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/edit`, rep101Token, {
      productId: "p-1",
      quantity: 80,
      itemsJson: [{ id: "p-1", q: 80 }]
    });
    assert.equal(editRes1.status, 200);
    assert.equal(pool.orders[0].hasPendingEdit, 1);

    const blockedDispatchFactory = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/dispatch-factory`, mgrToken, {});
    assert.equal(blockedDispatchFactory.status, 403);
    assert.equal(pool.orders[0].status, "APPROVED_BY_SALES");

    const blockedBulkDispatch = await apiRequest(baseUrl, "POST", "/api/orders/bulk-dispatch", mgrToken, {});
    assert.equal(blockedBulkDispatch.status, 200);
    assert.equal(blockedBulkDispatch.data.count, 0);
    assert.equal(pool.orders[0].status, "APPROVED_BY_SALES");

    const rejectEditRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/reject-edit`, mgrToken);
    assert.equal(rejectEditRes.status, 200);
    assert.equal(pool.orders[0].hasPendingEdit, 0);
    assert.equal(pool.orders[0].status, "APPROVED_BY_SALES");

    const editRes2 = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/edit`, rep101Token, {
      productId: "p-1",
      quantity: 70,
      itemsJson: [{ id: "p-1", q: 70 }]
    });
    assert.equal(editRes2.status, 200);
    assert.equal(pool.orders[0].hasPendingEdit, 1);

    const approveEditRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/approve-edit`, mgrToken);
    assert.equal(approveEditRes.status, 200);
    assert.equal(pool.orders[0].hasPendingEdit, 0);
    assert.equal(pool.orders[0].quantity, 70);

    const dispatchFactoryRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/dispatch-factory`, mgrToken, {});
    assert.equal(dispatchFactoryRes.status, 200);
    assert.equal(pool.orders[0].status, "SENT_TO_FACTORY");
  });

  it("Scenario 21 (O-10): rejects zero catalog price and zero client item price", async () => {
    pool.products.push({ id: "p-zero", name: "محصول با قیمت صفر", category: "تست", pricePerUnit: 0, unit: "عدد", isEnabled: 1 });

    const zeroCatalog = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-zero",
      productName: "محصول با قیمت صفر",
      quantity: 10
    });
    assert.equal(zeroCatalog.status, 400);
    assert.equal(pool.orders.length, 0);

    const zeroClientPrice = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [{ id: "p-1", q: 10, p: 0 }]
    });
    assert.equal(zeroClientPrice.status, 400);
    assert.equal(pool.orders.length, 0);

    const valid = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      itemsJson: [{ id: "p-1", q: 10, p: 1 }]
    });
    assert.equal(valid.status, 201);
    assert.equal(JSON.parse(pool.orders[0].itemsJson || "[]")[0].p, 125000);
  });

  it("Scenario 22: SALES_MANAGER applies order-specific discount (PERCENT/AMOUNT/FINAL) with audit history and guards", async () => {
    const createRes = await apiRequest(baseUrl, "POST", "/api/orders", rep101Token, {
      ...baseOrderMeta,
      productId: "p-1",
      productName: "تایل گچی ساده ۶۰×۶۰",
      quantity: 10
    });
    assert.equal(createRes.status, 201);
    const orderId = pool.orders[0].id;
    const approveRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/approve`, mgrToken);
    assert.equal(approveRes.status, 200);

    const repAttempt = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, rep101Token, {
      reason: "دسترسی غیرمجاز",
      items: [{ discountType: "PERCENT", discountValue: 10 }]
    });
    assert.equal(repAttempt.status, 403);

    const invalidPayloads = [
      { reason: "   ", items: [{ discountType: "PERCENT", discountValue: 10 }] },
      { reason: "تست", items: [{ discountType: "BOGUS", discountValue: 10 }] },
      { reason: "تست", items: [{ discountType: "PERCENT", discountValue: 100 }] },
      { reason: "تست", items: [{ discountType: "AMOUNT", discountValue: 125000 }] },
      { reason: "تست", items: [{ discountType: "FINAL", discountValue: 0 }] },
      { reason: "تست", items: [] }
    ];
    for (const payload of invalidPayloads) {
      const res = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, payload);
      assert.equal(res.status, 400, JSON.stringify(payload));
    }
    assert.equal(JSON.parse(pool.orders[0].itemsJson || "[]")[0].p, 125000);

    const percentRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "تخفیف قرارداد سالانه",
      items: [{ discountType: "PERCENT", discountValue: 10 }]
    });
    assert.equal(percentRes.status, 200);
    const afterPercent = JSON.parse(pool.orders[0].itemsJson || "[]");
    assert.equal(afterPercent[0].bp, 125000);
    assert.equal(afterPercent[0].p, 112500);
    assert.equal(afterPercent[0].dt, "PERCENT");
    assert.equal(afterPercent[0].dv, 10);
    assert.equal(pool.orders[0].status, "APPROVED_BY_SALES");
    assert.ok((pool.orderHistory[pool.orderHistory.length - 1].comment || "").includes("تخفیف قرارداد سالانه"));

    const amountRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "تخفیف حمل",
      items: [{ discountType: "AMOUNT", discountValue: 25000 }]
    });
    assert.equal(amountRes.status, 200);
    assert.equal(JSON.parse(pool.orders[0].itemsJson || "[]")[0].p, 100000);

    const finalRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "قیمت ویژه",
      items: [{ discountType: "FINAL", discountValue: 95000.5 }]
    });
    assert.equal(finalRes.status, 200);
    assert.equal(JSON.parse(pool.orders[0].itemsJson || "[]")[0].p, 95000.5);

    const noneRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "لغو تخفیف موردی",
      items: [{ discountType: "NONE" }]
    });
    assert.equal(noneRes.status, 200);
    const afterNone = JSON.parse(pool.orders[0].itemsJson || "[]");
    assert.equal(afterNone[0].bp, 125000);
    assert.equal(afterNone[0].p, 125000);
    assert.equal(afterNone[0].dt, undefined);

    const editRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/edit`, rep101Token, {
      productId: "p-1",
      quantity: 8,
      itemsJson: [{ id: "p-1", q: 8 }]
    });
    assert.equal(editRes.status, 200);
    const blockedByPending = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "تست",
      items: [{ discountType: "NONE" }]
    });
    assert.equal(blockedByPending.status, 409);
    const rejectEditRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/reject-edit`, mgrToken);
    assert.equal(rejectEditRes.status, 200);

    const dispatchFactoryRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/dispatch-factory`, mgrToken, {});
    assert.equal(dispatchFactoryRes.status, 200);
    assert.equal(pool.orders[0].status, "SENT_TO_FACTORY");
    const lateDiscountRes = await apiRequest(baseUrl, "PATCH", `/api/orders/${orderId}/discount`, mgrToken, {
      reason: "تخفیف پس از ارسال به کارخانه",
      items: [{ discountType: "PERCENT", discountValue: 5 }]
    });
    assert.equal(lateDiscountRes.status, 403);
  });
});

