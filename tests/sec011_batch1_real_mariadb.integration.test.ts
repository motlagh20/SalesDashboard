import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import mysql from "mysql2/promise";
import {
  bootstrapDatabase,
  isFallbackModeActive,
  markDatabaseHealthy,
  setDbPoolForTesting,
  resetDatabaseStateForTesting
} from "../server/database";
import { generateToken, setAuthDbPoolOverrideForTesting } from "../server/auth";
import { createExpressApp } from "../server";

// ============================================================================
// SEC-011 Batch 1 – Real MariaDB Integration Test (R4)
// Strictly targets an isolated MariaDB 10.6.x instance on 127.0.0.1:3307.
// Uses ONLY exported public DB APIs (bootstrapDatabase, setDbPoolForTesting).
// Never imports internal ensureColumnExists or falls back to MockPool/3306/prod.
// ============================================================================

const REQUIRED_HOST = "127.0.0.1";
const REQUIRED_PORT = 3307;
const REQUIRED_DB_NAME = "salesdashboard_sec011_batch1_test_r4";
const REQUIRED_DB_USER = "sec011_test_runner_r4";

const FORBIDDEN_DB_NAMES = new Set([
  "salesdashboard",
  "sales_dashboard",
  "salesdashboard_sec010_test",
  "mysql",
  "information_schema",
  "performance_schema",
  "sys"
]);

const FORBIDDEN_USERS = new Set([
  "root",
  "mysql.sys",
  "mysql.session",
  "mariadb.sys",
  ""
]);

export interface Sec011RealDbConfigInput {
  host?: string;
  port?: string | number;
  database?: string;
  user?: string;
  password?: string;
  nodeEnv?: string;
  appEnv?: string;
}

export interface ValidatedSec011RealDbConfig {
  host: typeof REQUIRED_HOST;
  port: typeof REQUIRED_PORT;
  database: typeof REQUIRED_DB_NAME;
  user: typeof REQUIRED_DB_USER;
  password: string;
}

/**
 * Validates SEC011_REAL_DB_* connection parameters strictly before creating any pool.
 * Rejects localhost aliases, remote hosts, sockets, alternate ports (including 3306),
 * root/privileged users, production DB names, and missing credentials.
 * Never logs or exposes the password in errors or return diagnostics.
 */
export function assertSafeSec011RealMariaDbConfig(
  input: Sec011RealDbConfigInput
): ValidatedSec011RealDbConfig {
  const nodeEnv = String(input.nodeEnv || "").trim().toLowerCase();
  const appEnv = String(input.appEnv || "").trim().toLowerCase();
  if (nodeEnv === "production" || appEnv === "production") {
    throw new Error(
      "Aborting SEC-011 Real MariaDB integration test: NODE_ENV/APP_ENV is set to 'production'."
    );
  }

  const host = typeof input.host === "string" ? input.host.trim() : "";
  if (host !== REQUIRED_HOST) {
    throw new Error(
      `Unsafe SEC011_REAL_DB_HOST '${host || "<empty>"}': must be exact loopback IP '${REQUIRED_HOST}' (localhost aliases, hostnames, sockets, IPv6, and remote hosts are forbidden).`
    );
  }

  const rawPort = input.port;
  let parsedPort = NaN;
  if (typeof rawPort === "number") {
    parsedPort = rawPort;
  } else if (typeof rawPort === "string") {
    const trimmedPort = rawPort.trim();
    if (/^\d+$/.test(trimmedPort)) {
      parsedPort = Number(trimmedPort);
    }
  }
  if (!Number.isSafeInteger(parsedPort) || parsedPort !== REQUIRED_PORT) {
    throw new Error(
      `Unsafe SEC011_REAL_DB_PORT '${String(rawPort ?? "<empty>")}': must be strictly ${REQUIRED_PORT} (port 3306 MySQL 8.0 and all other ports are forbidden).`
    );
  }

  const database = typeof input.database === "string" ? input.database.trim() : "";
  if (FORBIDDEN_DB_NAMES.has(database.toLowerCase()) || database !== REQUIRED_DB_NAME) {
    throw new Error(
      `Unsafe SEC011_REAL_DB_NAME '${database || "<empty>"}': must be strictly '${REQUIRED_DB_NAME}'.`
    );
  }

  const user = typeof input.user === "string" ? input.user.trim() : "";
  if (FORBIDDEN_USERS.has(user.toLowerCase()) || user !== REQUIRED_DB_USER) {
    throw new Error(
      `Unsafe SEC011_REAL_DB_USER '${user || "<empty>"}': must be strictly '${REQUIRED_DB_USER}'.`
    );
  }

  const password = typeof input.password === "string" ? input.password : "";
  if (password.length === 0) {
    throw new Error(
      "Missing SEC011_REAL_DB_PASSWORD: password is required and must be supplied via local environment variable."
    );
  }

  return {
    host: REQUIRED_HOST,
    port: REQUIRED_PORT,
    database: REQUIRED_DB_NAME,
    user: REQUIRED_DB_USER,
    password
  };
}

function readRealDbConfigFromEnv(): ValidatedSec011RealDbConfig {
  return assertSafeSec011RealMariaDbConfig({
    host: process.env.SEC011_REAL_DB_HOST,
    port: process.env.SEC011_REAL_DB_PORT,
    database: process.env.SEC011_REAL_DB_NAME,
    user: process.env.SEC011_REAL_DB_USER,
    password: process.env.SEC011_REAL_DB_PASSWORD,
    nodeEnv: process.env.NODE_ENV,
    appEnv: process.env.APP_ENV
  });
}

async function httpJson(
  baseUrl: string,
  method: string,
  reqPath: string,
  token: string,
  body?: any
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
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

const SEC011_ORDER_COLUMNS: ReadonlyArray<{
  name: string;
  definition: string;
  expectedDataType: string;
  expectedMaxLen?: number;
}> = [
  { name: "packagingType", definition: "VARCHAR(50) NULL", expectedDataType: "varchar", expectedMaxLen: 50 },
  { name: "warehouseDiscrepancy", definition: "LONGTEXT NULL", expectedDataType: "longtext" },
  { name: "securityDetained", definition: "LONGTEXT NULL", expectedDataType: "longtext" },
  { name: "recentlyEditedNotice", definition: "TEXT NULL", expectedDataType: "text" }
];

function normalizeOrderColumnValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) {
    return { __type: "Date", iso: value.toISOString() };
  }
  if (Buffer.isBuffer(value)) {
    return { __type: "Buffer", hex: value.toString("hex") };
  }
  if (typeof value === "bigint") {
    return { __type: "BigInt", value: value.toString() };
  }
  return value;
}

/**
 * Dynamically snapshots ALL columns of an `orders` row returned by `SELECT *`.
 * Normalizes non-JSON primitives (Date, Buffer, BigInt) without masking meaningful
 * scalar differences (e.g., null vs 0, null vs "", or undefined vs null).
 * When `expectedColumns` (from information_schema.COLUMNS) is supplied, enforces
 * 100% schema coverage so no column can be omitted silently.
 */
export function snapshotOrderComparable(
  row: Record<string, any> | null | undefined,
  expectedColumns?: ReadonlyArray<string>
): Record<string, unknown> {
  assert.ok(row && typeof row === "object", "Expected order row to exist");
  const rowKeys = Object.keys(row);
  assert.ok(rowKeys.length > 0, "Expected SELECT * order row to contain at least one column");

  if (expectedColumns && expectedColumns.length > 0) {
    const rowKeySet = new Set(rowKeys);
    for (const col of expectedColumns) {
      assert.ok(
        rowKeySet.has(col),
        `snapshotOrderComparable expected column '${col}' from SELECT * result`
      );
    }
    assert.equal(
      rowKeys.length,
      expectedColumns.length,
      `Expected SELECT * column count (${rowKeys.length}) to match orders schema column count (${expectedColumns.length})`
    );
  }

  const snapshot: Record<string, unknown> = {};
  for (const key of [...rowKeys].sort()) {
    snapshot[key] = normalizeOrderColumnValue(row[key]);
  }
  return snapshot;
}

async function fetchOrdersSchemaColumns(pool: mysql.Pool): Promise<string[]> {
  const [rows]: any = await pool.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'orders'
     ORDER BY ORDINAL_POSITION ASC`,
    [REQUIRED_DB_NAME]
  );
  return (rows as any[]).map((r) => String(r.COLUMN_NAME));
}

// ============================================================================
// 0. Pre-Connection Safety Guardrails (Pure Local Validation; NO DB Connection)
// ============================================================================
describe("0. Pre-Connection Safety Guardrails (local validator only; NO DB connection)", () => {
  const baseValid: Sec011RealDbConfigInput = {
    host: "127.0.0.1",
    port: "3307",
    database: "salesdashboard_sec011_batch1_test_r4",
    user: "sec011_test_runner_r4",
    password: "local-test-password-placeholder",
    nodeEnv: "test",
    appEnv: "test"
  };

  it("accepts exact isolated MariaDB configuration and preserves non-prod safety", () => {
    const validated = assertSafeSec011RealMariaDbConfig(baseValid);
    assert.equal(validated.host, "127.0.0.1");
    assert.equal(validated.port, 3307);
    assert.equal(validated.database, "salesdashboard_sec011_batch1_test_r4");
    assert.equal(validated.user, "sec011_test_runner_r4");
    assert.equal(validated.password, "local-test-password-placeholder");
  });

  it("rejects localhost aliases, remote hosts, sockets, port 3306, production DBs, root, and missing password without leaking password", () => {
    const sentinelPassword = "SUPER_SECRET_SENTINEL_NEVER_LOG_ME";
    const invalidCases: Array<{ label: string; override: Partial<Sec011RealDbConfigInput> }> = [
      { label: "localhost alias", override: { host: "localhost" } },
      { label: "IPv6 loopback", override: { host: "::1" } },
      { label: "wildcard host", override: { host: "0.0.0.0" } },
      { label: "remote IP", override: { host: "192.168.1.50" } },
      { label: "unix socket", override: { host: "/var/run/mysqld/mysqld.sock" } },
      { label: "host with port", override: { host: "127.0.0.1:3307" } },
      { label: "MySQL 8.0 port 3306", override: { port: "3306" } },
      { label: "missing port", override: { port: "" } },
      { label: "non-numeric port", override: { port: "abc" } },
      { label: "prod db salesdashboard", override: { database: "salesdashboard" } },
      { label: "legacy db sales_dashboard", override: { database: "sales_dashboard" } },
      { label: "sec010 db", override: { database: "salesdashboard_sec010_test" } },
      { label: "root user", override: { user: "root" } },
      { label: "mariadb.sys user", override: { user: "mariadb.sys" } },
      { label: "empty password", override: { password: "" } },
      { label: "production NODE_ENV", override: { nodeEnv: "production" } }
    ];

    for (const tc of invalidCases) {
      assert.throws(
        () =>
          assertSafeSec011RealMariaDbConfig({
            ...baseValid,
            password: tc.override.password !== undefined ? tc.override.password : sentinelPassword,
            ...tc.override
          }),
        (err: any) => {
          assert.ok(err instanceof Error);
          assert.equal(
            err.message.includes(sentinelPassword),
            false,
            `Password leaked in validation error for case: ${tc.label}`
          );
          return true;
        },
        `Expected safety guard to reject ${tc.label}`
      );
    }
  });

  it("snapshotOrderComparable covers every column dynamically and preserves meaningful differences without masking", () => {
    const schemaCols = [
      "id",
      "orderNumber",
      "priorityIndex",
      "sentToFactoryAt",
      "warehouseDetails",
      "loadedPalletsCount",
      "weighbridgeNet",
      "securitySealNumber",
      "packagingType",
      "warehouseDiscrepancy",
      "securityDetained",
      "recentlyEditedNotice"
    ];
    const baseRow: Record<string, any> = {
      id: "ord-1",
      orderNumber: "TCI-1",
      priorityIndex: null,
      sentToFactoryAt: "2026-11-24T10:00:00.000Z",
      warehouseDetails: JSON.stringify({ bay: "A1" }),
      loadedPalletsCount: 12,
      weighbridgeNet: 18450,
      securitySealNumber: "SEAL-991",
      packagingType: null,
      warehouseDiscrepancy: null,
      securityDetained: null,
      recentlyEditedNotice: null
    };

    const snapBase = snapshotOrderComparable(baseRow, schemaCols);
    assert.equal(Object.keys(snapBase).length, schemaCols.length);
    assert.equal(snapBase.securitySealNumber, "SEAL-991");
    assert.equal(snapBase.weighbridgeNet, 18450);

    // Meaningful scalar differences (null vs 0, null vs "", non-core column change) MUST be detected
    assert.notDeepEqual(
      snapshotOrderComparable({ ...baseRow, priorityIndex: 0 }, schemaCols),
      snapBase
    );
    assert.notDeepEqual(
      snapshotOrderComparable({ ...baseRow, packagingType: "" }, schemaCols),
      snapBase
    );
    assert.notDeepEqual(
      snapshotOrderComparable({ ...baseRow, securitySealNumber: "SEAL-CHANGED" }, schemaCols),
      snapBase
    );

    // Omitted schema column MUST be rejected when expectedColumns is supplied
    const { securitySealNumber: _omitted, ...incompleteRow } = baseRow;
    assert.throws(
      () => snapshotOrderComparable(incompleteRow, schemaCols),
      /expected column 'securitySealNumber'/
    );
  });
});

// ============================================================================
// Real MariaDB Integration Harness (Connects ONLY after strict config guard)
// Binds strictly validated SEC011_REAL_DB_* pool via setDbPoolForTesting and
// setAuthDbPoolOverrideForTesting. Sets up legacy 41-column `orders` table
// WITHOUT the 4 SEC-011-001 columns and runs the public bootstrapDatabase()
// migration entry point inside Suite 1 to prove real ADD COLUMN migration.
// ============================================================================
describe("SEC-011 Batch 1 – Real MariaDB 10.6.23 Integration Verification", () => {
  const runTag = `sec011r1_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const createdOrderIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdUserIds: string[] = [];

  let realPool: mysql.Pool;
  let httpServer: http.Server;
  let baseUrl = "";
  let repToken = "";
  let mgrToken = "";

  let prod1Id = "";
  let prod2Id = "";
  let prod3Id = "";
  let repUserId = "";
  let mgrUserId = "";
  let agentCode = "";

  let preExistingOrdersTableCols: string[] = [];
  let preMigrationSchemaCols: string[] = [];
  let preExistingSec011Cols: string[] = [];
  let preMigrationOrderId = "";
  let preMigrationOrderRow: Record<string, any> | null = null;
  let preMigrationOrderSnapshot: Record<string, unknown> | null = null;

  // Optional per-test hook so realPool.getConnection() can exercise a genuine
  // MariaDB FK error during order_history INSERT inside real Express routes.
  let forceHistoryFkFailureOnce = false;

  before(async () => {
    resetDatabaseStateForTesting();
    const cfg = readRealDbConfigFromEnv();

    realPool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 20,
      connectTimeout: 5000,
      multipleStatements: false
    });

    // Wrap getConnection transparently to support targeted real-MariaDB FK failure injection
    // in SEC-011-002 rollback verification while executing all SQL on real MariaDB.
    const origGetConnection = realPool.getConnection.bind(realPool);
    (realPool as any).getConnection = async () => {
      const realConn = await origGetConnection();
      if (!forceHistoryFkFailureOnce) {
        return realConn;
      }
      const origQuery = realConn.query.bind(realConn);
      return new Proxy(realConn, {
        get(target, prop, receiver) {
          if (prop === "query") {
            return async (sql: any, params?: any) => {
              if (
                forceHistoryFkFailureOnce &&
                typeof sql === "string" &&
                /INSERT\s+INTO\s+order_history/i.test(sql)
              ) {
                forceHistoryFkFailureOnce = false;
                // Execute a real SQL INSERT against MariaDB with a nonexistent FK orderId
                // so MariaDB itself raises ER_NO_REFERENCED_ROW_2 (1452) inside the open transaction.
                return await origQuery(
                  "INSERT INTO order_history (orderId, status, updatedAt, comment) VALUES (?, ?, ?, ?)",
                  [`nonexistent-fk-${runTag}`, "PENDING_APPROVAL", new Date().toISOString(), "sec011-fk-rollback-probe"]
                );
              }
              return await origQuery(sql, params);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      });
    };

    // Prove real server identity before any DDL or DML
    const [[verRow]]: any = await realPool.query("SELECT VERSION() AS version");
    const [[dbRow]]: any = await realPool.query("SELECT DATABASE() AS dbName");
    const [[userRow]]: any = await realPool.query("SELECT CURRENT_USER() AS currentUser");
    const [[hostRow]]: any = await realPool.query("SELECT @@hostname AS hostname, @@port AS port");

    const version = String(verRow?.version || "");
    const dbName = String(dbRow?.dbName || "");
    const currentUser = String(userRow?.currentUser || "");
    const serverHost = String(hostRow?.hostname || "");
    const serverPort = Number(hostRow?.port || 0);

    assert.match(version, /mariadb/i, `Expected MariaDB server, got VERSION()='${version}'`);
    assert.match(version, /^10\.6\./, `Expected MariaDB 10.6.x, got VERSION()='${version}'`);
    assert.equal(dbName, REQUIRED_DB_NAME, `Expected DATABASE()='${REQUIRED_DB_NAME}', got '${dbName}'`);
    assert.ok(
      currentUser.startsWith(`${REQUIRED_DB_USER}@`),
      `Expected CURRENT_USER() to start with '${REQUIRED_DB_USER}@', got '${currentUser}'`
    );
    assert.ok(serverHost.length > 0, "Expected non-empty @@hostname");
    assert.equal(serverPort, REQUIRED_PORT, `Expected @@port=${REQUIRED_PORT}, got ${serverPort}`);

    // Inspect actual SHOW GRANTS output before writing schema/data
    const [grantRows]: any = await realPool.query("SHOW GRANTS FOR CURRENT_USER()");
    const grantsText = (grantRows as any[])
      .map((r) => String(Object.values(r)[0] || ""))
      .join("\n");

    assert.ok(grantsText.length > 0, "SHOW GRANTS returned empty output");
    assert.equal(/SUPER|GRANT OPTION|SHUTDOWN|FILE/i.test(grantsText), false, `Forbidden global privilege in grants: ${grantsText}`);
    assert.equal(/ALL PRIVILEGES ON \*\.\*/i.test(grantsText), false, `Global ALL PRIVILEGES forbidden: ${grantsText}`);
    assert.equal(/\bDROP\b/i.test(grantsText), false, `DROP privilege should not be granted to ${REQUIRED_DB_USER}`);
    assert.match(
      grantsText,
      /`salesdashboard(?:\\)?_sec011(?:\\)?_batch1(?:\\)?_test(?:\\)?_r4`\.\*/i,
      `Expected database-scoped grant on ${REQUIRED_DB_NAME}`
    );

    // Record whether `orders` already existed prior to our initial setup
    preExistingOrdersTableCols = await fetchOrdersSchemaColumns(realPool);

    // Create initial isolated tables (no DROP, no TRUNCATE).
    // Intentionally create `orders` with the LEGACY 41-column schema WITHOUT the
    // 4 SEC-011-001 columns (packagingType, warehouseDiscrepancy, securityDetained,
    // recentlyEditedNotice) so Suite 1 proves real migration via bootstrapDatabase().
    await realPool.query(`
      CREATE TABLE IF NOT EXISTS products (
        id VARCHAR(50) PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        category VARCHAR(100) NOT NULL,
        pricePerUnit DECIMAL(15, 2) NOT NULL,
        unit VARCHAR(50) NOT NULL,
        description LONGTEXT,
        weight VARCHAR(50),
        dimensions VARCHAR(50),
        coverageInfo VARCHAR(150),
        isEnabled TINYINT(1) DEFAULT 1,
        imageUrl LONGTEXT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await realPool.query(`
      CREATE TABLE IF NOT EXISTS app_users (
        id VARCHAR(50) PRIMARY KEY,
        username VARCHAR(100) NOT NULL UNIQUE,
        fullName VARCHAR(150) NOT NULL,
        phoneNumber VARCHAR(20) NOT NULL UNIQUE,
        role VARCHAR(50) NOT NULL,
        agentCode VARCHAR(50) NULL,
        shippingCompanyId VARCHAR(100) NULL,
        isEnabled TINYINT(1) DEFAULT 1,
        email VARCHAR(150) NULL,
        emailVerified TINYINT(1) NOT NULL DEFAULT 0,
        emailVerifiedAt VARCHAR(50) NULL,
        tokenVersion INT NOT NULL DEFAULT 0,
        password VARCHAR(255) NOT NULL,
        mustChangePassword TINYINT(1) DEFAULT 0,
        lastSeenAt VARCHAR(50) NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await realPool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id VARCHAR(50) PRIMARY KEY,
        orderNumber VARCHAR(50) NOT NULL UNIQUE,
        customerName VARCHAR(150) NOT NULL,
        agentCode VARCHAR(50) NOT NULL,
        productId VARCHAR(50) NOT NULL,
        productName VARCHAR(150) NOT NULL,
        quantity INT NOT NULL,
        unit VARCHAR(50) NOT NULL,
        destinationCity VARCHAR(100) NOT NULL,
        exactAddress LONGTEXT NULL,
        phoneNumber VARCHAR(20) NOT NULL,
        buyerName VARCHAR(255) NULL,
        notes LONGTEXT NULL,
        createdAt VARCHAR(50) NOT NULL,
        sentToFactoryAt VARCHAR(50) NULL,
        status VARCHAR(50) NOT NULL,
        priorityIndex INT DEFAULT 0,
        rejectionReason TEXT,
        vehicleType VARCHAR(100) NULL,
        driverName VARCHAR(100) NULL,
        driverPhone VARCHAR(20) NULL,
        licensePlate VARCHAR(50) NULL,
        shippingAgency VARCHAR(150) NULL,
        estimatedArrival VARCHAR(100) NULL,
        itemsJson LONGTEXT NULL,
        paymentTrackingCode VARCHAR(150) NULL,
        paymentReceiptUrl LONGTEXT NULL,
        paymentReceiptName VARCHAR(255) NULL,
        billOfLadingNumber VARCHAR(100) NULL,
        shippingCompanyId VARCHAR(150) NULL,
        isExportOrder TINYINT(1) DEFAULT 0,
        destinationCountry VARCHAR(100) NULL,
        deliveryLocationUrl TEXT NULL,
        hasPendingEdit TINYINT(1) DEFAULT 0,
        pendingEditData LONGTEXT NULL,
        warehouseDetails LONGTEXT NULL,
        securityGateDetails LONGTEXT NULL,
        exitPermitNumber VARCHAR(100) NULL,
        loadedPalletsCount INT NULL,
        weighbridgeNet INT NULL,
        securitySealNumber VARCHAR(100) NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await realPool.query(`
      CREATE TABLE IF NOT EXISTS order_history (
        id INT AUTO_INCREMENT PRIMARY KEY,
        orderId VARCHAR(50) NOT NULL,
        status VARCHAR(50) NOT NULL,
        updatedAt VARCHAR(50) NOT NULL,
        comment TEXT,
        FOREIGN KEY (orderId) REFERENCES orders(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // Capture exact pre-migration schema of `orders` BEFORE migrating the 4 SEC-011-001 columns
    preMigrationSchemaCols = await fetchOrdersSchemaColumns(realPool);
    const preSchemaSet = new Set(preMigrationSchemaCols);
    preExistingSec011Cols = SEC011_ORDER_COLUMNS.map((c) => c.name).filter((col) => preSchemaSet.has(col));

    // Insert unique run-scoped products and users for real HTTP + SQL E2E tests
    prod1Id = `p1_${runTag}`;
    prod2Id = `p2_${runTag}`;
    prod3Id = `p3_${runTag}`;
    createdProductIds.push(prod1Id, prod2Id, prod3Id);

    const uniqueProducts: Array<[string, string, string, number, string]> = [
      [prod1Id, `تایل گچی ساده (${runTag})`, "تایل", 125000, "متر مربع"],
      [prod2Id, `تایل گچی آکوستیک (${runTag})`, "تایل", 165000, "متر مربع"],
      [prod3Id, `سازه سپری کلیک T24 (${runTag})`, "سازه", 45000, "شاخه"]
    ];
    for (const p of uniqueProducts) {
      await realPool.query(
        "INSERT INTO products (id, name, category, pricePerUnit, unit, isEnabled) VALUES (?, ?, ?, ?, ?, 1)",
        p
      );
    }

    const suffix = crypto.randomBytes(3).toString("hex");
    agentCode = `AG-${suffix}`;
    repUserId = `urep_${runTag}`;
    mgrUserId = `umgr_${runTag}`;
    createdUserIds.push(repUserId, mgrUserId);

    await realPool.query(
      "INSERT INTO app_users (id, username, fullName, phoneNumber, role, agentCode, shippingCompanyId, isEnabled, tokenVersion, password, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0, ?, 0)",
      [
        mgrUserId,
        `mgr_${runTag}`,
        "مدیر فروش تست واقعی",
        `0991${suffix}`,
        "SALES_MANAGER",
        null,
        "$2b$10$Sec011RealTestNonDefaultHash0000000000000000000000001"
      ]
    );
    await realPool.query(
      "INSERT INTO app_users (id, username, fullName, phoneNumber, role, agentCode, shippingCompanyId, isEnabled, tokenVersion, password, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0, ?, 0)",
      [
        repUserId,
        `rep_${runTag}`,
        "نماینده تست واقعی",
        `0992${suffix}`,
        "REPRESENTATIVE",
        agentCode,
        "$2b$10$Sec011RealTestNonDefaultHash0000000000000000000000002"
      ]
    );

    // Insert a valid pre-migration order record across pre-existing columns BEFORE running
    // SEC-011-001 bootstrapDatabase() migration, then snapshot all pre-migration columns.
    preMigrationOrderId = `ord-premig-${runTag}`;
    createdOrderIds.push(preMigrationOrderId);
    const createdIso = new Date().toISOString();
    await realPool.query(
      `INSERT INTO orders (
        id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
        destinationCity, exactAddress, phoneNumber, buyerName, notes, createdAt, sentToFactoryAt,
        status, priorityIndex, rejectionReason, vehicleType, driverName, driverPhone,
        licensePlate, shippingAgency, estimatedArrival, itemsJson, paymentTrackingCode,
        paymentReceiptName, billOfLadingNumber, isExportOrder, destinationCountry,
        deliveryLocationUrl, hasPendingEdit, warehouseDetails, securityGateDetails,
        exitPermitNumber, loadedPalletsCount, weighbridgeNet, securitySealNumber
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        preMigrationOrderId,
        `TCI-PREMIG-${runTag}`,
        "مشتری پیش از مهاجرت واقعی",
        agentCode,
        prod1Id,
        `تایل گچی ساده (${runTag})`,
        84,
        "متر مربع",
        "ساری",
        "بلوار طبرستان، کوچه ۱۲",
        "09120001111",
        "خریدار پیش از مهاجرت",
        "یادداشت معتبر پیش از افزودن ۴ ستون SEC-011",
        createdIso,
        createdIso,
        "APPROVED_BY_SALES",
        3,
        null,
        "تریلی کفی",
        "راننده نمونه",
        "09112223344",
        "12ع345-62",
        "باربری نمونه",
        "1405/09/10",
        JSON.stringify([{ id: prod1Id, q: 84, p: 125000 }]),
        "TRK-PREMIG-001",
        "premig-receipt.png",
        "BOL-PREMIG-77",
        0,
        "ایران",
        "https://maps.google.com/?q=36.5659,53.0586",
        0,
        JSON.stringify({ bay: "B2", checked: true }),
        JSON.stringify({ gate: "North", cleared: true }),
        "EXIT-PREMIG-10",
        7,
        14200,
        "SEAL-PREMIG-55"
      ]
    );

    const [[preRow]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [preMigrationOrderId]);
    preMigrationOrderRow = preRow;
    preMigrationOrderSnapshot = snapshotOrderComparable(preRow, preMigrationSchemaCols);

    // Bind real MariaDB pool into Express app (skipping bootstrapDatabase)
    setDbPoolForTesting(realPool);
    setAuthDbPoolOverrideForTesting(realPool);
    const app: express.Express = await createExpressApp({ skipDatabaseBootstrap: true });
    await new Promise<void>((resolve) => {
      httpServer = app.listen(0, "127.0.0.1", () => {
        const addr = httpServer.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    repToken = generateToken({ id: repUserId, username: `rep_${runTag}`, role: "REPRESENTATIVE", tokenVersion: 0 });
    mgrToken = generateToken({ id: mgrUserId, username: `mgr_${runTag}`, role: "SALES_MANAGER", tokenVersion: 0 });
  });

  after(async () => {
    try {
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      if (realPool) {
        // Delete ONLY records created by this specific runTag (never DROP/TRUNCATE or touch other rows)
        if (createdOrderIds.length > 0) {
          const placeholders = createdOrderIds.map(() => "?").join(", ");
          await realPool.query(`DELETE FROM order_history WHERE orderId IN (${placeholders})`, createdOrderIds);
          await realPool.query(`DELETE FROM orders WHERE id IN (${placeholders})`, createdOrderIds);
        }
        if (createdProductIds.length > 0) {
          const placeholders = createdProductIds.map(() => "?").join(", ");
          await realPool.query(`DELETE FROM products WHERE id IN (${placeholders})`, createdProductIds);
        }
        if (createdUserIds.length > 0) {
          const placeholders = createdUserIds.map(() => "?").join(", ");
          await realPool.query(`DELETE FROM app_users WHERE id IN (${placeholders})`, createdUserIds);
        }
      }
    } finally {
      setAuthDbPoolOverrideForTesting(null);
      resetDatabaseStateForTesting();
      if (realPool) {
        await realPool.end();
      }
    }
  });

  // --------------------------------------------------------------------------
  // 1. Server Identity, Grants & Genuine Legacy Orders Migration + Idempotency
  // --------------------------------------------------------------------------
  describe("1. SEC-011-001: Real MariaDB identity, SHOW GRANTS & genuine legacy orders migration", () => {
    it("confirms real MariaDB 10.6.x on 127.0.0.1:3307, isolated database, and least-privilege grants", async () => {
      const [[identity]]: any = await realPool.query(
        "SELECT VERSION() AS version, DATABASE() AS dbName, CURRENT_USER() AS currentUser, @@hostname AS hostname, @@port AS port"
      );
      assert.match(String(identity.version), /^10\.6\..*MariaDB/i);
      assert.equal(identity.dbName, REQUIRED_DB_NAME);
      assert.ok(String(identity.currentUser).startsWith(`${REQUIRED_DB_USER}@`));
      assert.equal(Number(identity.port), 3307);
      assert.ok(String(identity.hostname).length > 0);
    });

    it("executes real bootstrapDatabase() migration on legacy orders table missing the 4 SEC-011-001 columns, preserves all pre-migration row data, and proves idempotency", async () => {
      // Fail explicitly instead of producing a false-positive pass if `orders` already contained
      // any of the 4 SEC-011-001 columns prior to migration (e.g. from a prior run without DB reset).
      if (preExistingSec011Cols.length > 0) {
        // Align any partially missing columns for downstream suites via public bootstrapDatabase() before failing.
        try {
          setDbPoolForTesting(realPool);
          await bootstrapDatabase({ skipSeed: true });
        } catch {
          // Ignore alignment errors while reporting the primary re-run guard failure below.
        } finally {
          setDbPoolForTesting(realPool);
          markDatabaseHealthy();
        }
        assert.fail(
          `Real SEC-011-001 migration did NOT execute because 'orders' in '${REQUIRED_DB_NAME}' already contained [${preExistingSec011Cols.join(", ")}] before migration (pre-setup orders columns: ${preExistingOrdersTableCols.length}). Because '${REQUIRED_DB_USER}' intentionally has NO DROP privilege and destructive DROP/TRUNCATE is forbidden in test code, re-running against an already-migrated schema cannot exercise ALTER TABLE ... ADD COLUMN and will NOT report a false pass. To run a genuine legacy migration check, reset 'orders' outside this test (e.g., admin DROP TABLE order_history, orders; on '${REQUIRED_DB_NAME}').`
        );
      }

      assert.ok(preMigrationOrderRow, "Expected pre-migration test order record to be inserted before migration");
      assert.ok(preMigrationOrderSnapshot, "Expected pre-migration full-row snapshot to be captured");

      // Confirm pre-migration schema & pre-migration row do NOT have any of the 4 target columns
      for (const col of SEC011_ORDER_COLUMNS) {
        assert.equal(
          preMigrationSchemaCols.includes(col.name),
          false,
          `Expected legacy orders table NOT to have '${col.name}' prior to migration`
        );
        assert.equal(
          Object.prototype.hasOwnProperty.call(preMigrationOrderRow, col.name),
          false,
          `Expected pre-migration row NOT to contain '${col.name}' prior to migration`
        );
      }

      // Pass-through SQL observer wrapping realPool ONLY to prove real ALTER TABLE execution
      const executedQueries: Array<{ sql: string; params: any; rowCount: number }> = [];
      const observedPool = new Proxy(realPool, {
        get(target, prop, receiver) {
          if (prop === "query") {
            return async (sql: any, params?: any) => {
              const result: any = await target.query(sql, params);
              executedQueries.push({
                sql: String(sql),
                params,
                rowCount: Array.isArray(result?.[0]) ? result[0].length : 0
              });
              return result;
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      });

      // Pass 1: Execute real public bootstrapDatabase() migration against observed real MariaDB pool
      setDbPoolForTesting(observedPool);
      try {
        await bootstrapDatabase({ skipSeed: true });
      } finally {
        setDbPoolForTesting(realPool);
      }

      // Prove SHOW COLUMNS returned 0 and ALTER TABLE ADD COLUMN actually ran on MariaDB for each of the 4 columns
      const alterAddSqlsPass1 = executedQueries.filter((q) =>
        /^ALTER\s+TABLE\s+orders\s+ADD\s+COLUMN\s+/i.test(q.sql)
      );
      assert.equal(
        alterAddSqlsPass1.length,
        SEC011_ORDER_COLUMNS.length,
        `Expected ${SEC011_ORDER_COLUMNS.length} real ALTER TABLE orders ADD COLUMN queries, observed ${alterAddSqlsPass1.length}`
      );
      for (const col of SEC011_ORDER_COLUMNS) {
        assert.ok(
          executedQueries.some(
            (q) =>
              /SHOW\s+COLUMNS\s+FROM\s+orders\s+LIKE\s+\?/i.test(q.sql) &&
              Array.isArray(q.params) &&
              q.params[0] === col.name &&
              q.rowCount === 0
          ),
          `Expected pre-migration SHOW COLUMNS check for '${col.name}' to return 0 rows`
        );
        assert.ok(
          alterAddSqlsPass1.some((q) =>
            new RegExp(`^ALTER\\s+TABLE\\s+orders\\s+ADD\\s+COLUMN\\s+${col.name}\\b`, "i").test(q.sql)
          ),
          `Expected real ALTER TABLE orders ADD COLUMN ${col.name} to execute against MariaDB`
        );
      }

      // Prove all 4 new columns + product NOT NULL constraints via information_schema and SHOW COLUMNS
      const [infoCols]: any = await realPool.query(
        `SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, COLUMN_TYPE, IS_NULLABLE
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'orders'
           AND COLUMN_NAME IN ('packagingType', 'warehouseDiscrepancy', 'securityDetained', 'recentlyEditedNotice', 'productId', 'productName')`,
        [REQUIRED_DB_NAME]
      );
      const colMap = new Map<string, any>();
      for (const row of infoCols as any[]) {
        colMap.set(String(row.COLUMN_NAME), row);
      }

      for (const col of SEC011_ORDER_COLUMNS) {
        const meta = colMap.get(col.name);
        assert.ok(meta, `Expected column '${col.name}' in information_schema.COLUMNS after migration`);
        assert.equal(meta.DATA_TYPE, col.expectedDataType);
        assert.equal(meta.IS_NULLABLE, "YES");
        if (col.expectedMaxLen !== undefined) {
          assert.equal(Number(meta.CHARACTER_MAXIMUM_LENGTH), col.expectedMaxLen);
        }

        const [showColRows]: any = await realPool.query("SHOW COLUMNS FROM orders LIKE ?", [col.name]);
        assert.equal((showColRows as any[]).length, 1);
        assert.equal((showColRows as any[])[0].Field, col.name);
        assert.equal((showColRows as any[])[0].Null, "YES");
      }

      assert.equal(colMap.get("productId")?.DATA_TYPE, "varchar");
      assert.equal(Number(colMap.get("productId")?.CHARACTER_MAXIMUM_LENGTH), 50);
      assert.equal(colMap.get("productId")?.IS_NULLABLE, "NO");

      assert.equal(colMap.get("productName")?.DATA_TYPE, "varchar");
      assert.equal(Number(colMap.get("productName")?.CHARACTER_MAXIMUM_LENGTH), 150);
      assert.equal(colMap.get("productName")?.IS_NULLABLE, "NO");

      // Prove ALL pre-migration columns in the pre-existing order row remained completely unchanged
      const postMigrationSchemaCols = await fetchOrdersSchemaColumns(realPool);
      assert.equal(
        postMigrationSchemaCols.length,
        preMigrationSchemaCols.length + SEC011_ORDER_COLUMNS.length
      );

      const [[postMigrationRow]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [
        preMigrationOrderId
      ]);
      const postMigrationSnapshot = snapshotOrderComparable(postMigrationRow, postMigrationSchemaCols);

      for (const preCol of preMigrationSchemaCols) {
        assert.equal(
          Object.prototype.hasOwnProperty.call(postMigrationSnapshot, preCol),
          true,
          `Expected pre-migration column '${preCol}' to remain present after migration`
        );
        assert.deepEqual(
          postMigrationSnapshot[preCol],
          preMigrationOrderSnapshot[preCol],
          `Pre-migration column '${preCol}' changed unexpectedly during migration`
        );
      }
      for (const col of SEC011_ORDER_COLUMNS) {
        assert.equal(
          Object.prototype.hasOwnProperty.call(postMigrationSnapshot, col.name),
          true,
          `Expected migrated column '${col.name}' in SELECT * result`
        );
        assert.equal(
          postMigrationSnapshot[col.name],
          null,
          `Expected newly added nullable column '${col.name}' to default to NULL on pre-existing row`
        );
      }

      // Pass 2: Re-run public bootstrapDatabase() and prove strict idempotency
      // (0 ALTER TABLE ADD COLUMN statements, identical full row across all columns)
      executedQueries.length = 0;
      setDbPoolForTesting(observedPool);
      try {
        await bootstrapDatabase({ skipSeed: true });
      } finally {
        setDbPoolForTesting(realPool);
      }

      const alterAddSqlsPass2 = executedQueries.filter((q) =>
        /^ALTER\s+TABLE\s+orders\s+ADD\s+COLUMN\s+/i.test(q.sql)
      );
      assert.equal(
        alterAddSqlsPass2.length,
        0,
        `Expected 0 ALTER TABLE orders ADD COLUMN queries on idempotent re-run, observed ${alterAddSqlsPass2.length}`
      );
      for (const col of SEC011_ORDER_COLUMNS) {
        assert.ok(
          executedQueries.some(
            (q) =>
              /SHOW\s+COLUMNS\s+FROM\s+orders\s+LIKE\s+\?/i.test(q.sql) &&
              Array.isArray(q.params) &&
              q.params[0] === col.name &&
              q.rowCount === 1
          ),
          `Expected idempotent SHOW COLUMNS check for '${col.name}' to return 1 existing row`
        );
      }

      const [[postIdempotentRow]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [
        preMigrationOrderId
      ]);
      assert.deepEqual(
        snapshotOrderComparable(postIdempotentRow, postMigrationSchemaCols),
        postMigrationSnapshot
      );
    });

    it("propagates real MariaDB schema errors (ER_NO_SUCH_TABLE) in bootstrapDatabase() instead of masking or falling back to MockPool", async () => {
      const errorInjectingPool = new Proxy(realPool, {
        get(target, prop, receiver) {
          if (prop === "query") {
            return async (sql: any, params?: any) => {
              if (
                typeof sql === "string" &&
                /SHOW\s+COLUMNS\s+FROM\s+orders\s+LIKE\s+\?/i.test(sql) &&
                Array.isArray(params) &&
                params[0] === "packagingType"
              ) {
                // Execute a real SHOW COLUMNS query against a nonexistent table in MariaDB
                // so MariaDB itself raises ER_NO_SUCH_TABLE (1146) after SELECT 1 succeeded.
                return await target.query(`SHOW COLUMNS FROM nonexistent_tbl_${runTag} LIKE ?`, params);
              }
              return await target.query(sql, params);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      });

      setDbPoolForTesting(errorInjectingPool);
      try {
        await assert.rejects(
          () => bootstrapDatabase({ skipSeed: true }),
          (err: any) => {
            assert.equal(err?.code, "ER_NO_SUCH_TABLE");
            assert.equal(Number(err?.errno), 1146);
            return true;
          }
        );
        assert.equal(
          isFallbackModeActive(),
          false,
          "bootstrapDatabase() must not silently switch to MockPool on SQL/schema errors after connecting to MariaDB"
        );
      } finally {
        setDbPoolForTesting(realPool);
        markDatabaseHealthy();
      }
    });
  });

  // --------------------------------------------------------------------------
  // 2. SEC-011-002: order_history Integrity & Real Transaction Rollback
  // --------------------------------------------------------------------------
  describe("2. SEC-011-002: order_history integrity & real MariaDB rollback", () => {
    it("PATCH /api/orders/:id/location and /payment-receipt update orders and insert linked order_history rows in MariaDB", async () => {
      const orderId = `ord-hist-${runTag}`;
      createdOrderIds.push(orderId);

      await realPool.query(
        `INSERT INTO orders (
          id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
          destinationCity, phoneNumber, createdAt, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          `TCI-HIST-${runTag}`,
          "مشتری تاریخچه واقعی",
          agentCode,
          prod1Id,
          `تایل گچی ساده (${runTag})`,
          100,
          "متر مربع",
          "آمل",
          "09120002222",
          new Date().toISOString(),
          "SENT_TO_FACTORY"
        ]
      );

      const locRes = await httpJson(baseUrl, "PATCH", `/api/orders/${orderId}/location`, repToken, {
        deliveryLocationUrl: "https://maps.google.com/?q=36.5659,53.0586"
      });
      assert.equal(locRes.status, 200);
      assert.equal(locRes.data.success, true);

      const [[orderAfterLoc]]: any = await realPool.query(
        "SELECT id, status, deliveryLocationUrl FROM orders WHERE id = ?",
        [orderId]
      );
      assert.equal(orderAfterLoc.deliveryLocationUrl, "https://maps.google.com/?q=36.5659,53.0586");

      const [histAfterLoc]: any = await realPool.query(
        "SELECT orderId, status, updatedAt, comment FROM order_history WHERE orderId = ? ORDER BY id ASC",
        [orderId]
      );
      assert.equal(histAfterLoc.length, 1);
      assert.equal(histAfterLoc[0].orderId, orderId);
      assert.equal(histAfterLoc[0].status, "SENT_TO_FACTORY");
      assert.match(String(histAfterLoc[0].comment || ""), /موقعیت مکانی/);

      const rcptRes = await httpJson(baseUrl, "PATCH", `/api/orders/${orderId}/payment-receipt`, mgrToken, {
        paymentReceiptUrl: "https://cdn.example/sec011-receipt.png",
        paymentReceiptName: "sec011-receipt.png",
        paymentTrackingCode: "TRK-SEC011-1"
      });
      assert.equal(rcptRes.status, 200);
      assert.equal(rcptRes.data.success, true);

      const [[orderAfterRcpt]]: any = await realPool.query(
        "SELECT paymentReceiptUrl, paymentReceiptName, paymentTrackingCode FROM orders WHERE id = ?",
        [orderId]
      );
      assert.equal(orderAfterRcpt.paymentReceiptUrl, "https://cdn.example/sec011-receipt.png");
      assert.equal(orderAfterRcpt.paymentReceiptName, "sec011-receipt.png");
      assert.equal(orderAfterRcpt.paymentTrackingCode, "TRK-SEC011-1");

      const [histAfterRcpt]: any = await realPool.query(
        "SELECT orderId, status, updatedAt, comment FROM order_history WHERE orderId = ? ORDER BY id ASC",
        [orderId]
      );
      assert.equal(histAfterRcpt.length, 2);
      assert.equal(histAfterRcpt[1].orderId, orderId);
      assert.equal(histAfterRcpt[1].status, "SENT_TO_FACTORY");
      assert.match(String(histAfterRcpt[1].comment || ""), /sec011-receipt\.png/);
    });

    it("returns 404 for nonexistent order IDs and creates ZERO orphan order_history rows", async () => {
      const missingOrderId = `ord-missing-${runTag}`;
      const [beforeCountRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM order_history WHERE orderId = ?",
        [missingOrderId]
      );
      assert.equal(Number(beforeCountRow[0].cnt), 0);

      const locRes = await httpJson(baseUrl, "PATCH", `/api/orders/${missingOrderId}/location`, mgrToken, {
        deliveryLocationUrl: "https://maps.google.com/?q=1,1"
      });
      assert.equal(locRes.status, 404);

      const rcptRes = await httpJson(baseUrl, "PATCH", `/api/orders/${missingOrderId}/payment-receipt`, mgrToken, {
        paymentReceiptUrl: "https://cdn.example/x.png",
        paymentReceiptName: "x.png"
      });
      assert.equal(rcptRes.status, 404);

      const [afterCountRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM order_history WHERE orderId = ?",
        [missingOrderId]
      );
      assert.equal(Number(afterCountRow[0].cnt), 0);
    });

    it("rolls back UPDATE orders in real MariaDB when order_history INSERT fails with FK constraint error", async () => {
      const orderId = `ord-rb-hist-${runTag}`;
      createdOrderIds.push(orderId);

      await realPool.query(
        `INSERT INTO orders (
          id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
          destinationCity, phoneNumber, createdAt, status, deliveryLocationUrl, paymentReceiptUrl,
          paymentReceiptName, paymentTrackingCode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          `TCI-RBH-${runTag}`,
          "مشتری تست Rollback واقعی",
          agentCode,
          prod1Id,
          `تایل گچی ساده (${runTag})`,
          75,
          "متر مربع",
          "بابل",
          "09120003333",
          new Date().toISOString(),
          "APPROVED_BY_SALES",
          "https://maps.example/initial-location",
          "https://cdn.example/initial-receipt.png",
          "initial-receipt.png",
          "TRK-INIT"
        ]
      );

      const ordersSchemaCols = await fetchOrdersSchemaColumns(realPool);
      const [[beforeLoc]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [orderId]);
      const [histBeforeLoc]: any = await realPool.query("SELECT * FROM order_history WHERE orderId = ?", [orderId]);
      assert.equal(histBeforeLoc.length, 0);

      forceHistoryFkFailureOnce = true;
      const locFailRes = await httpJson(baseUrl, "PATCH", `/api/orders/${orderId}/location`, repToken, {
        deliveryLocationUrl: "https://maps.example/SHOULD-ROLLBACK"
      });
      assert.equal(forceHistoryFkFailureOnce, false);
      assert.equal(locFailRes.status, 500);

      const [[afterLocFail]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [orderId]);
      const [histAfterLocFail]: any = await realPool.query("SELECT * FROM order_history WHERE orderId = ?", [orderId]);
      assert.deepEqual(
        snapshotOrderComparable(afterLocFail, ordersSchemaCols),
        snapshotOrderComparable(beforeLoc, ordersSchemaCols)
      );
      assert.equal(histAfterLocFail.length, 0);

      forceHistoryFkFailureOnce = true;
      const rcptFailRes = await httpJson(baseUrl, "PATCH", `/api/orders/${orderId}/payment-receipt`, mgrToken, {
        paymentReceiptUrl: "https://cdn.example/SHOULD-ROLLBACK.png",
        paymentReceiptName: "SHOULD-ROLLBACK.png",
        paymentTrackingCode: "TRK-ROLLBACK"
      });
      assert.equal(forceHistoryFkFailureOnce, false);
      assert.equal(rcptFailRes.status, 500);

      const [[afterRcptFail]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [orderId]);
      const [histAfterRcptFail]: any = await realPool.query("SELECT * FROM order_history WHERE orderId = ?", [orderId]);
      assert.deepEqual(
        snapshotOrderComparable(afterRcptFail, ordersSchemaCols),
        snapshotOrderComparable(beforeLoc, ordersSchemaCols)
      );
      assert.equal(histAfterRcptFail.length, 0);
    });
  });

  // --------------------------------------------------------------------------
  // 3. SEC-011-003: Multi-item Product Integrity & Real Constraints
  // --------------------------------------------------------------------------
  describe("3. SEC-011-003: Multi-item product derivation, R2 approve-edit validation & FK/NOT NULL constraints", () => {
    it("POST /api/orders with omitted productId derives productId & productName from first valid itemsJson item in MariaDB", async () => {
      const [beforeCountRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM orders WHERE agentCode = ?",
        [agentCode]
      );
      const countBefore = Number(beforeCountRow[0].cnt);

      const res = await httpJson(baseUrl, "POST", "/api/orders", repToken, {
        customerName: `مشتری چندمحصولی (${runTag})`,
        phoneNumber: "09120004444",
        destinationCity: "ساری",
        quantity: 170,
        unit: "متر مربع",
        itemsJson: JSON.stringify([
          { productId: prod2Id, quantity: 120, pricePerUnit: 165000 },
          { productId: prod3Id, quantity: 50, pricePerUnit: 45000 }
        ])
      });

      assert.equal(res.status, 201);
      assert.ok(res.data.id);
      createdOrderIds.push(res.data.id);

      const [[dbOrder]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [res.data.id]);
      assert.equal(dbOrder.productId, prod2Id);
      assert.equal(dbOrder.productName, `تایل گچی آکوستیک (${runTag})`);
      const storedItems = JSON.parse(dbOrder.itemsJson);
      assert.equal(storedItems.length, 2);
      assert.equal(storedItems[0].id, prod2Id);
      assert.equal(storedItems[1].id, prod3Id);

      const [histRows]: any = await realPool.query("SELECT orderId, status FROM order_history WHERE orderId = ?", [res.data.id]);
      assert.equal(histRows.length, 1);
      assert.equal(histRows[0].orderId, res.data.id);
      assert.equal(histRows[0].status, "PENDING_APPROVAL");

      const [afterCountRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM orders WHERE agentCode = ?",
        [agentCode]
      );
      assert.equal(Number(afterCountRow[0].cnt), countBefore + 1);
    });

    it("POST /api/orders accepts matching productId and rejects mismatched or invalid itemsJson with zero partial records", async () => {
      const combinedName = `تایل گچی آکوستیک + سازه (${runTag})`;
      const okRes = await httpJson(baseUrl, "POST", "/api/orders", repToken, {
        customerName: `مشتری منطبق (${runTag})`,
        phoneNumber: "09120005555",
        destinationCity: "قائمشهر",
        productId: prod2Id,
        productName: combinedName,
        quantity: 200,
        unit: "متر مربع",
        itemsJson: [
          { id: prod2Id, q: 150, p: 165000 },
          { id: prod3Id, q: 50, p: 45000 }
        ]
      });
      assert.equal(okRes.status, 201);
      createdOrderIds.push(okRes.data.id);

      const [[okOrder]]: any = await realPool.query("SELECT productId, productName FROM orders WHERE id = ?", [okRes.data.id]);
      assert.equal(okOrder.productId, prod2Id);
      assert.equal(okOrder.productName, combinedName);

      const [countBeforeRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM orders WHERE agentCode = ?",
        [agentCode]
      );
      const countBefore = Number(countBeforeRow[0].cnt);

      const mismatchRes = await httpJson(baseUrl, "POST", "/api/orders", repToken, {
        customerName: `مشتری ناسازگار (${runTag})`,
        phoneNumber: "09120005556",
        destinationCity: "تهران",
        productId: prod1Id,
        productName: combinedName,
        quantity: 200,
        unit: "متر مربع",
        itemsJson: [
          { id: prod2Id, q: 150, p: 165000 },
          { id: prod3Id, q: 50, p: 45000 }
        ]
      });
      assert.equal(mismatchRes.status, 400);

      for (const badItems of ["[]", "not-json", [{ id: prod1Id, q: 0 }]]) {
        const badRes = await httpJson(baseUrl, "POST", "/api/orders", repToken, {
          customerName: `مشتری اقلام خراب (${runTag})`,
          phoneNumber: "09120005557",
          destinationCity: "تهران",
          productId: prod1Id,
          productName: `تایل گچی ساده (${runTag})`,
          quantity: 50,
          unit: "متر مربع",
          itemsJson: badItems
        });
        assert.equal(badRes.status, 400);
      }

      const [countAfterRow]: any = await realPool.query(
        "SELECT COUNT(*) AS cnt FROM orders WHERE agentCode = ?",
        [agentCode]
      );
      assert.equal(Number(countAfterRow[0].cnt), countBefore);
    });

    it("PATCH /api/orders/:id/approve-edit derives omitted productId and enforces strict R2 rejection with proved MariaDB rollback", async () => {
      // Case A: Omitted productId with valid itemsJson -> derives primary productId & catalog name
      const omittedOrderId = `ord-app-omit-${runTag}`;
      createdOrderIds.push(omittedOrderId);
      await realPool.query(
        `INSERT INTO orders (
          id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
          destinationCity, phoneNumber, createdAt, status, hasPendingEdit, pendingEditData
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          omittedOrderId,
          `TCI-OMIT-${runTag}`,
          "مشتری approve-edit بدون productId",
          agentCode,
          prod1Id,
          `تایل گچی ساده (${runTag})`,
          50,
          "متر مربع",
          "نوشهر",
          "09120006661",
          new Date().toISOString(),
          "APPROVED_BY_SALES",
          JSON.stringify({
            quantity: 130,
            itemsJson: JSON.stringify([
              { id: prod3Id, q: 80, p: 45000 },
              { id: prod2Id, q: 50, p: 165000 }
            ]),
            editedAt: new Date().toISOString()
          })
        ]
      );

      const omitRes = await httpJson(baseUrl, "PATCH", `/api/orders/${omittedOrderId}/approve-edit`, mgrToken);
      assert.equal(omitRes.status, 200);

      const [[afterOmit]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [omittedOrderId]);
      assert.equal(afterOmit.productId, prod3Id);
      assert.equal(afterOmit.productName, `سازه سپری کلیک T24 (${runTag})`);
      assert.equal(Number(afterOmit.quantity), 130);
      assert.equal(Number(afterOmit.hasPendingEdit), 0);
      assert.equal(afterOmit.pendingEditData, null);

      // Case B: Strict R2 rejection & real MariaDB rollback proof for invalid productId values
      const rejectOrderId = `ord-app-rej-${runTag}`;
      createdOrderIds.push(rejectOrderId);
      const initialItems = JSON.stringify([{ id: prod1Id, q: 60, p: 125000 }]);
      await realPool.query(
        `INSERT INTO orders (
          id, orderNumber, customerName, buyerName, agentCode, productId, productName, quantity, unit,
          destinationCity, phoneNumber, createdAt, status, itemsJson, hasPendingEdit, pendingEditData
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`,
        [
          rejectOrderId,
          `TCI-REJ-${runTag}`,
          "مشتری R2 واقعی",
          "خریدار ثابت",
          agentCode,
          prod1Id,
          `تایل گچی ساده (${runTag})`,
          60,
          "متر مربع",
          "چالوس",
          "09120006662",
          new Date().toISOString(),
          "APPROVED_BY_SALES",
          initialItems
        ]
      );

      const newItems = JSON.stringify([
        { id: prod2Id, q: 90, p: 165000 },
        { id: prod3Id, q: 30, p: 45000 }
      ]);

      const invalidCases: Array<{ label: string; productId: any }> = [
        { label: "mismatched", productId: prod1Id },
        { label: "null", productId: null },
        { label: "empty string", productId: "" },
        { label: "whitespace-only", productId: "   " },
        { label: "numeric", productId: 123 },
        { label: "array", productId: [prod2Id] },
        { label: "object", productId: { id: prod2Id } },
        { label: "boolean", productId: true }
      ];

      const ordersSchemaCols = await fetchOrdersSchemaColumns(realPool);
      for (const tc of invalidCases) {
        const pendingJson = JSON.stringify({
          buyerName: `تغییر ردشده (${tc.label})`,
          productId: tc.productId,
          productName: `تایل گچی آکوستیک (${runTag})`,
          quantity: 120,
          itemsJson: newItems,
          editedAt: new Date().toISOString()
        });
        await realPool.query(
          "UPDATE orders SET hasPendingEdit = 1, pendingEditData = ? WHERE id = ?",
          [pendingJson, rejectOrderId]
        );

        const [[beforeRow]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [rejectOrderId]);
        const [beforeHist]: any = await realPool.query(
          "SELECT * FROM order_history WHERE orderId = ? ORDER BY id ASC",
          [rejectOrderId]
        );

        const failRes = await httpJson(baseUrl, "PATCH", `/api/orders/${rejectOrderId}/approve-edit`, mgrToken);
        assert.equal(failRes.status, 400, `Expected HTTP 400 for ${tc.label}, got ${failRes.status}`);

        const [[afterRow]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [rejectOrderId]);
        const [afterHist]: any = await realPool.query(
          "SELECT * FROM order_history WHERE orderId = ? ORDER BY id ASC",
          [rejectOrderId]
        );

        assert.deepEqual(
          snapshotOrderComparable(afterRow, ordersSchemaCols),
          snapshotOrderComparable(beforeRow, ordersSchemaCols)
        );
        assert.deepEqual(afterHist, beforeHist);
        assert.equal(Number(afterRow.hasPendingEdit), 1);
        assert.equal(afterRow.pendingEditData, pendingJson);
      }

      // Pending edit remains reviewable and can be rejected cleanly via reject-edit
      const rejectRes = await httpJson(baseUrl, "PATCH", `/api/orders/${rejectOrderId}/reject-edit`, mgrToken);
      assert.equal(rejectRes.status, 200);
      const [[afterReject]]: any = await realPool.query("SELECT hasPendingEdit, pendingEditData FROM orders WHERE id = ?", [rejectOrderId]);
      assert.equal(Number(afterReject.hasPendingEdit), 0);
      assert.equal(afterReject.pendingEditData, null);

      // Case C: Explicit matching (trimmed) productId + combined productName in approve-edit succeeds in real MariaDB
      const combinedEditName = `آکوستیک + سپری T24 (${runTag})`;
      const matchingEditRes = await httpJson(baseUrl, "PATCH", `/api/orders/${rejectOrderId}/edit`, repToken, {
        productId: `  ${prod2Id}  `,
        productName: combinedEditName,
        quantity: 145,
        itemsJson: [
          { id: prod2Id, q: 100, p: 165000 },
          { id: prod3Id, q: 45, p: 45000 }
        ]
      });
      assert.equal(matchingEditRes.status, 200);

      const matchingApproveRes = await httpJson(baseUrl, "PATCH", `/api/orders/${rejectOrderId}/approve-edit`, mgrToken);
      assert.equal(matchingApproveRes.status, 200);
      const [[afterMatchedApprove]]: any = await realPool.query("SELECT * FROM orders WHERE id = ?", [rejectOrderId]);
      assert.equal(afterMatchedApprove.productId, prod2Id);
      assert.equal(afterMatchedApprove.productName, combinedEditName);
      assert.equal(Number(afterMatchedApprove.quantity), 145);
      assert.equal(Number(afterMatchedApprove.hasPendingEdit), 0);
      const matchedItems = JSON.parse(afterMatchedApprove.itemsJson);
      assert.equal(matchedItems.length, 2);
      assert.equal(matchedItems[0].id, prod2Id);
      assert.equal(matchedItems[1].id, prod3Id);
    });

    it("verifies real MariaDB NOT NULL constraints on orders.productId/productName and FK order_history->orders inside rolled-back transactions", async () => {
      const [fkRows]: any = await realPool.query(
        `SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
         FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'order_history' AND REFERENCED_TABLE_NAME IS NOT NULL`,
        [REQUIRED_DB_NAME]
      );
      assert.ok(
        (fkRows as any[]).some(
          (r) => r.COLUMN_NAME === "orderId" && r.REFERENCED_TABLE_NAME === "orders" && r.REFERENCED_COLUMN_NAME === "id"
        ),
        "Expected real FOREIGN KEY (orderId) REFERENCES orders(id) in information_schema"
      );

      const conn = await realPool.getConnection();
      try {
        await conn.beginTransaction();

        await assert.rejects(
          () =>
            conn.query(
              `INSERT INTO orders (
                id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
                destinationCity, phoneNumber, createdAt, status
              ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
              [
                `ord-nullpid-${runTag}`,
                `TCI-NPID-${runTag}`,
                "تست NOT NULL",
                agentCode,
                "نام محصول",
                10,
                "عدد",
                "ساری",
                "09120007771",
                new Date().toISOString(),
                "PENDING_APPROVAL"
              ]
            ),
          (err: any) => err?.code === "ER_BAD_NULL_ERROR" || Number(err?.errno) === 1048
        );

        await assert.rejects(
          () =>
            conn.query(
              `INSERT INTO orders (
                id, orderNumber, customerName, agentCode, productId, productName, quantity, unit,
                destinationCity, phoneNumber, createdAt, status
              ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
              [
                `ord-nullpname-${runTag}`,
                `TCI-NPNAME-${runTag}`,
                "تست NOT NULL",
                agentCode,
                prod1Id,
                10,
                "عدد",
                "ساری",
                "09120007772",
                new Date().toISOString(),
                "PENDING_APPROVAL"
              ]
            ),
          (err: any) => err?.code === "ER_BAD_NULL_ERROR" || Number(err?.errno) === 1048
        );

        await assert.rejects(
          () =>
            conn.query(
              "INSERT INTO order_history (orderId, status, updatedAt, comment) VALUES (?, ?, ?, ?)",
              [`ord-missing-fk-${runTag}`, "PENDING_APPROVAL", new Date().toISOString(), "fk-test"]
            ),
          (err: any) => err?.code === "ER_NO_REFERENCED_ROW_2" || Number(err?.errno) === 1452
        );

        await conn.rollback();
      } finally {
        conn.release();
      }
    });
  });
});
