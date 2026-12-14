import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  ORDERS_COLUMN_DEFS,
  buildOrdersCreateTableSql,
  bootstrapDatabase,
  setDbPoolForTesting,
  resetDatabaseStateForTesting
} from "../server/database";

// ============================================================================
// R-03: ORDERS_COLUMN_DEFS is the single source of truth for the orders table.
// The reference literals below are copied verbatim from commit e4aff7d
// (server/database.ts) and are intentionally NOT derived from ORDERS_COLUMN_DEFS,
// so these tests compare the new code against the previous behaviour.
// ============================================================================

/** e4aff7d: CREATE TABLE IF NOT EXISTS orders (...) column lines, in order. */
const E4AFF7D_CREATE_COLUMNS: ReadonlyArray<[string, string]> = [
  ["id", "VARCHAR(50) PRIMARY KEY"],
  ["orderNumber", "VARCHAR(50) NOT NULL UNIQUE"],
  ["customerName", "VARCHAR(150) NOT NULL"],
  ["agentCode", "VARCHAR(50) NOT NULL"],
  ["productId", "VARCHAR(50) NOT NULL"],
  ["productName", "VARCHAR(150) NOT NULL"],
  ["quantity", "INT NOT NULL"],
  ["unit", "VARCHAR(50) NOT NULL"],
  ["destinationCity", "VARCHAR(100) NOT NULL"],
  ["exactAddress", "TEXT"],
  ["phoneNumber", "VARCHAR(20) NOT NULL"],
  ["buyerName", "VARCHAR(255) NULL"],
  ["notes", "TEXT"],
  ["createdAt", "VARCHAR(50) NOT NULL"],
  ["sentToFactoryAt", "VARCHAR(50) NULL"],
  ["status", "VARCHAR(50) NOT NULL"],
  ["priorityIndex", "INT DEFAULT 0"],
  ["rejectionReason", "TEXT"],
  ["vehicleType", "VARCHAR(100) NULL"],
  ["driverName", "VARCHAR(100) NULL"],
  ["driverPhone", "VARCHAR(20) NULL"],
  ["licensePlate", "VARCHAR(50) NULL"],
  ["shippingAgency", "VARCHAR(150) NULL"],
  ["estimatedArrival", "VARCHAR(100) NULL"]
];

/** e4aff7d: ensureColumnExists(db, "orders", ...) calls, in order (lenient). */
const E4AFF7D_ENSURE_COLUMNS: ReadonlyArray<[string, string]> = [
  ["sentToFactoryAt", "VARCHAR(50) NULL"],
  ["priorityIndex", "INT DEFAULT 0"],
  ["rejectionReason", "TEXT"],
  ["vehicleType", "VARCHAR(100) NULL"],
  ["driverName", "VARCHAR(100) NULL"],
  ["driverPhone", "VARCHAR(20) NULL"],
  ["licensePlate", "VARCHAR(50) NULL"],
  ["shippingAgency", "VARCHAR(150) NULL"],
  ["estimatedArrival", "VARCHAR(100) NULL"],
  ["itemsJson", "TEXT NULL"],
  ["paymentTrackingCode", "VARCHAR(150) NULL"],
  ["paymentReceiptUrl", "LONGTEXT NULL"],
  ["paymentReceiptName", "VARCHAR(255) NULL"],
  ["buyerName", "VARCHAR(255) NULL"],
  ["billOfLadingNumber", "VARCHAR(100) NULL"],
  ["shippingCompanyId", "VARCHAR(150) NULL"],
  ["isExportOrder", "TINYINT(1) DEFAULT 0"],
  ["destinationCountry", "VARCHAR(100) NULL"],
  ["deliveryLocationUrl", "TEXT NULL"],
  ["hasPendingEdit", "TINYINT(1) DEFAULT 0"],
  ["pendingEditData", "TEXT NULL"],
  ["warehouseDetails", "LONGTEXT NULL"],
  ["securityGateDetails", "LONGTEXT NULL"],
  ["exitPermitNumber", "VARCHAR(100) NULL"],
  ["loadedPalletsCount", "INT NULL"],
  ["weighbridgeNet", "INT NULL"],
  ["securitySealNumber", "VARCHAR(100) NULL"]
];

/** e4aff7d: ensureSec011OrderColumnExists definitions (strict), in call order. */
const E4AFF7D_SEC011_COLUMNS: ReadonlyArray<[string, string]> = [
  ["packagingType", "VARCHAR(50) NULL"],
  ["warehouseDiscrepancy", "LONGTEXT NULL"],
  ["securityDetained", "LONGTEXT NULL"],
  ["recentlyEditedNotice", "TEXT NULL"]
];

/** e4aff7d: legacy MODIFY COLUMN block applied to orders after the ensure phase. */
const E4AFF7D_ORDERS_MODIFY: Readonly<Record<string, string>> = {
  itemsJson: "LONGTEXT NULL",
  pendingEditData: "LONGTEXT NULL",
  exactAddress: "LONGTEXT NULL",
  notes: "LONGTEXT NULL"
};

/** The only intended definition changes vs e4aff7d: pre-applying the legacy MODIFY result. */
const INTENDED_DEFINITION_CHANGES: Readonly<Record<string, string>> = { ...E4AFF7D_ORDERS_MODIFY };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();

/**
 * Final orders schema produced by e4aff7d on a fresh install:
 * CREATE columns, then every ensure column that was missing (in call order),
 * then the four MODIFY COLUMN overrides.
 */
function e4aff7dFinalSchema(): Array<[string, string]> {
  const cols = new Map<string, string>();
  for (const [n, d] of E4AFF7D_CREATE_COLUMNS) cols.set(n, d);
  for (const [n, d] of [...E4AFF7D_ENSURE_COLUMNS, ...E4AFF7D_SEC011_COLUMNS]) {
    if (!cols.has(n)) cols.set(n, d);
  }
  for (const [n, d] of Object.entries(E4AFF7D_ORDERS_MODIFY)) cols.set(n, d);
  return [...cols.entries()];
}

// ---------------------------------------------------------------------------
// Minimal DDL-aware fake pool (orders-focused). No network, no real database.
// ---------------------------------------------------------------------------
function createDdlFakePool(opts: { failAddColumn?: string; preexistingOrders?: ReadonlyArray<[string, string]> } = {}) {
  const tables = new Map<string, Array<[string, string]>>();
  const queries: string[] = [];
  if (opts.preexistingOrders) tables.set("orders", opts.preexistingOrders.map(([n, d]) => [n, d]));

  const parseColumns = (body: string): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim().replace(/,$/, "");
      if (!line || /^(PRIMARY\s+KEY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN\s+KEY)\b/i.test(line)) continue;
      const m = line.match(/^`?([A-Za-z_][A-Za-z0-9_]*)`?\s+(.+)$/);
      if (m) out.push([m[1], m[2]]);
    }
    return out;
  };

  const run = async (sql: string, params: any[] = []): Promise<any> => {
    const s = sql.trim();
    queries.push(s);
    if (/^SELECT\s+1$/i.test(s)) return [[{ 1: 1 }], []];

    const create = s.match(/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)\s*\(([\s\S]+)\)\s*ENGINE=[\s\S]*$/i);
    if (create) {
      if (!tables.has(create[1])) tables.set(create[1], parseColumns(create[2]));
      return [{ affectedRows: 0 }, []];
    }

    const show = s.match(/^SHOW\s+COLUMNS\s+FROM\s+(\w+)\s+LIKE\s+\?$/i);
    if (show) {
      const t = tables.get(show[1]);
      if (!t) {
        const err: any = new Error(`Table '${show[1]}' doesn't exist`);
        err.code = "ER_NO_SUCH_TABLE";
        throw err;
      }
      return [t.some(([n]) => n === String(params[0])) ? [{ Field: params[0] }] : [], []];
    }

    const add = s.match(/^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\s+([\s\S]+)$/i);
    if (add) {
      if (add[1] === "orders" && opts.failAddColumn === add[2]) {
        const err: any = new Error(`Simulated ADD COLUMN failure for ${add[2]}`);
        err.code = "ER_LOCK_WAIT_TIMEOUT";
        throw err;
      }
      const t = tables.get(add[1]);
      if (t && !t.some(([n]) => n === add[2])) t.push([add[2], add[3]]);
      return [{ affectedRows: 0 }, []];
    }

    const modify = s.match(/^ALTER\s+TABLE\s+(\w+)\s+MODIFY\s+COLUMN\s+(\w+)\s+([\s\S]+)$/i);
    if (modify) {
      const t = tables.get(modify[1]);
      const entry = t?.find(([n]) => n === modify[2]);
      if (!entry) {
        const err: any = new Error(`Unknown column '${modify[2]}'`);
        err.code = "ER_BAD_FIELD_ERROR";
        throw err;
      }
      entry[1] = modify[3];
      return [{ affectedRows: 0 }, []];
    }

    if (/^SHOW\s+INDEX/i.test(s)) return [[], []];
    if (/^SELECT\s+COUNT\(\*\)/i.test(s)) return [[{ count: 0 }], []];
    return [[], []];
  };

  const connection = {
    query: (sql: string, params?: any[]) => run(sql, params),
    execute: (sql: string, params?: any[]) => run(sql, params),
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  };

  return {
    pool: {
      query: (sql: string, params?: any[]) => run(sql, params),
      execute: (sql: string, params?: any[]) => run(sql, params),
      getConnection: async () => connection,
      end: async () => {}
    },
    tables,
    queries
  };
}

const ordersAddColumnQueries = (queries: string[]) =>
  queries.filter((q) => /^ALTER\s+TABLE\s+orders\s+ADD\s+COLUMN\s+/i.test(q));

const ordersStatements = (queries: string[]) =>
  queries.filter((q) => /\borders\b/i.test(q) && !/order_history/i.test(q.split("(")[0]));

// ---------------------------------------------------------------------------
// 1. Static contract of ORDERS_COLUMN_DEFS
// ---------------------------------------------------------------------------
describe("R-03: ORDERS_COLUMN_DEFS static contract", () => {
  it("has 45 unique column names", () => {
    const names = ORDERS_COLUMN_DEFS.map((c) => c.name);
    assert.equal(names.length, 45);
    assert.equal(new Set(names).size, 45, "column names must be unique");
  });

  it("matches the physical column order of an e4aff7d fresh install", () => {
    assert.deepEqual(
      ORDERS_COLUMN_DEFS.map((c) => c.name),
      e4aff7dFinalSchema().map(([n]) => n)
    );
  });

  it("final definitions equal the e4aff7d final schema (after legacy MODIFY)", () => {
    const expected = new Map(e4aff7dFinalSchema());
    for (const col of ORDERS_COLUMN_DEFS) {
      assert.equal(norm(col.definition), norm(expected.get(col.name)!), `definition mismatch for ${col.name}`);
    }
  });

  it("differs from e4aff7d declared definitions only by pre-applying the legacy MODIFY", () => {
    const declared = new Map<string, string>();
    for (const [n, d] of [...E4AFF7D_CREATE_COLUMNS, ...E4AFF7D_ENSURE_COLUMNS, ...E4AFF7D_SEC011_COLUMNS]) {
      if (!declared.has(n)) declared.set(n, d);
    }
    const changed = ORDERS_COLUMN_DEFS
      .filter((c) => norm(c.definition) !== norm(declared.get(c.name)!))
      .map((c) => c.name)
      .sort();
    assert.deepEqual(changed, Object.keys(INTENDED_DEFINITION_CHANGES).sort());
  });

  it("e4aff7d create and ensure declarations agreed on every shared column", () => {
    const create = new Map(E4AFF7D_CREATE_COLUMNS);
    for (const [n, d] of E4AFF7D_ENSURE_COLUMNS) {
      if (create.has(n)) assert.equal(norm(create.get(n)!), norm(d), `historical conflict on ${n}`);
    }
  });

  it("core set is exactly the 14 CREATE-only columns of e4aff7d", () => {
    const ensured = new Set([...E4AFF7D_ENSURE_COLUMNS, ...E4AFF7D_SEC011_COLUMNS].map(([n]) => n));
    const expectedCore = E4AFF7D_CREATE_COLUMNS.map(([n]) => n).filter((n) => !ensured.has(n));
    assert.equal(expectedCore.length, 14);
    assert.deepEqual(ORDERS_COLUMN_DEFS.filter((c) => c.core).map((c) => c.name), expectedCore);
    assert.equal(ORDERS_COLUMN_DEFS.filter((c) => !c.core).length, 31);
  });

  it("keeps PRIMARY KEY on id and UNIQUE on orderNumber", () => {
    const byName = new Map(ORDERS_COLUMN_DEFS.map((c) => [c.name, c]));
    assert.match(byName.get("id")!.definition, /\bPRIMARY\s+KEY\b/i);
    assert.match(byName.get("orderNumber")!.definition, /\bNOT\s+NULL\s+UNIQUE\b/i);
    const pkCols = ORDERS_COLUMN_DEFS.filter((c) => /PRIMARY\s+KEY/i.test(c.definition));
    assert.equal(pkCols.length, 1);
  });

  it("no non-core column is NOT NULL without a DEFAULT (safe to ADD on populated tables)", () => {
    for (const col of ORDERS_COLUMN_DEFS.filter((c) => !c.core)) {
      const notNull = /\bNOT\s+NULL\b/i.test(col.definition);
      const hasDefault = /\bDEFAULT\b/i.test(col.definition);
      assert.ok(!notNull || hasDefault, `${col.name} would fail ADD COLUMN on a non-empty table`);
      assert.doesNotMatch(col.definition, /PRIMARY\s+KEY|UNIQUE|AUTO_INCREMENT/i, `${col.name} must not carry keys`);
    }
  });

  it("strictMigration marks exactly the four SEC-011 columns, which match e4aff7d definitions and are last", () => {
    const strict = ORDERS_COLUMN_DEFS.filter((c) => c.strictMigration === true);
    assert.deepEqual(strict.map((c) => [c.name, norm(c.definition)]), E4AFF7D_SEC011_COLUMNS.map(([n, d]) => [n, norm(d)]));
    assert.deepEqual(ORDERS_COLUMN_DEFS.slice(-4).map((c) => c.name), E4AFF7D_SEC011_COLUMNS.map(([n]) => n));
    assert.ok(strict.every((c) => !c.core));
  });

  it("buildOrdersCreateTableSql emits every definition once, in order, with engine and charset", () => {
    const sql = buildOrdersCreateTableSql();
    assert.match(sql.trim(), /^CREATE TABLE IF NOT EXISTS orders \(/);
    assert.match(sql, /\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;/);
    const body = sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(") ENGINE"));
    const lines = body.split("\n").map((l) => l.trim().replace(/,$/, "")).filter(Boolean);
    assert.deepEqual(lines, ORDERS_COLUMN_DEFS.map((c) => `${c.name} ${c.definition}`));
    assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE)\b/i);
  });
});

// ---------------------------------------------------------------------------
// 2. bootstrapDatabase() behaviour against a DDL-aware fake pool
// ---------------------------------------------------------------------------
describe("R-03: bootstrapDatabase orders schema behaviour (fake pool)", () => {
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    resetDatabaseStateForTesting();
    process.env.NODE_ENV = "development";
  });

  afterEach(() => {
    resetDatabaseStateForTesting();
    process.env.NODE_ENV = originalEnv;
  });

  it("fresh install: 45 columns via CREATE, zero ADD COLUMN on orders, final schema = e4aff7d", async () => {
    const fake = createDdlFakePool();
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });

    assert.equal(ordersAddColumnQueries(fake.queries).length, 0);
    const final = fake.tables.get("orders")!;
    assert.deepEqual(final.map(([n]) => n), e4aff7dFinalSchema().map(([n]) => n));
    assert.deepEqual(final.map(([, d]) => norm(d)), e4aff7dFinalSchema().map(([, d]) => norm(d)));
  });

  it("upgrade of the e4aff7d 24-column table adds the 21 missing columns in order, final schema = fresh install", async () => {
    const fake = createDdlFakePool({ preexistingOrders: E4AFF7D_CREATE_COLUMNS });
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });

    const added = ordersAddColumnQueries(fake.queries).map((q) => q.match(/ADD\s+COLUMN\s+(\w+)/i)![1]);
    const createNames = new Set(E4AFF7D_CREATE_COLUMNS.map(([n]) => n));
    assert.deepEqual(added, ORDERS_COLUMN_DEFS.map((c) => c.name).filter((n) => !createNames.has(n)));
    assert.equal(added.length, 21);

    const final = fake.tables.get("orders")!;
    assert.deepEqual(final.map(([n]) => n), e4aff7dFinalSchema().map(([n]) => n));
    assert.deepEqual(final.map(([, d]) => norm(d)), e4aff7dFinalSchema().map(([, d]) => norm(d)));
  });

  it("re-running bootstrap is idempotent: zero ADD COLUMN on orders, schema unchanged", async () => {
    const fake = createDdlFakePool({ preexistingOrders: E4AFF7D_CREATE_COLUMNS });
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });
    const snapshot = JSON.stringify(fake.tables.get("orders"));

    fake.queries.length = 0;
    resetDatabaseStateForTesting();
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });

    assert.equal(ordersAddColumnQueries(fake.queries).length, 0);
    assert.equal(JSON.stringify(fake.tables.get("orders")), snapshot);
  });

  it("emits no destructive statement against orders", async () => {
    const fake = createDdlFakePool({ preexistingOrders: E4AFF7D_CREATE_COLUMNS });
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });

    for (const q of ordersStatements(fake.queries)) {
      assert.doesNotMatch(q, /\b(DROP|TRUNCATE|RENAME|DELETE\s+FROM)\b/i, `destructive SQL: ${q.slice(0, 80)}`);
      if (/^ALTER\s+TABLE\s+orders\s+MODIFY/i.test(q)) {
        const col = q.match(/MODIFY\s+COLUMN\s+(\w+)/i)![1];
        assert.ok(col in E4AFF7D_ORDERS_MODIFY, `unexpected MODIFY on orders.${col}`);
      }
    }
  });

  it("legacy column ADD failure stays lenient (bootstrap continues, remaining columns still added)", async () => {
    const fake = createDdlFakePool({ preexistingOrders: E4AFF7D_CREATE_COLUMNS, failAddColumn: "paymentTrackingCode" });
    setDbPoolForTesting(fake.pool);
    await bootstrapDatabase({ skipSeed: true });

    const names = fake.tables.get("orders")!.map(([n]) => n);
    assert.equal(names.includes("paymentTrackingCode"), false);
    assert.ok(names.includes("securitySealNumber"));
    assert.ok(names.includes("recentlyEditedNotice"));
  });

  it("SEC-011 column ADD failure stays strict (bootstrap rejects with the SQL error)", async () => {
    const fake = createDdlFakePool({ preexistingOrders: E4AFF7D_CREATE_COLUMNS, failAddColumn: "packagingType" });
    setDbPoolForTesting(fake.pool);
    await assert.rejects(() => bootstrapDatabase({ skipSeed: true }), (err: any) => err.code === "ER_LOCK_WAIT_TIMEOUT");
  });
});
