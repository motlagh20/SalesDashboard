import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { generateToken, checkOrderOwnership } from "../server/auth";

const BASE_URL = process.env.TEST_API_URL || "http://127.0.0.1:3000";

async function apiRequest(endpoint: string, options: {
  method?: string;
  token?: string;
  body?: any;
  headers?: Record<string, string>;
} = {}): Promise<{ status: number; headers: Headers; data: any }> {
  const { method = "GET", token, body, headers = {} } = options;
  const reqHeaders: Record<string, string> = {
    "Accept": "application/json",
    ...headers
  };

  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
  }

  if (token) {
    reqHeaders["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  let data: any = null;
  const contentType = res.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  } else {
    data = await res.text();
  }

  return { status: res.status, headers: res.headers, data };
}

describe("Order Mutation Broken Object-Level Authorization (BOLA/IDOR) Security Tests", () => {
  // ==========================================
  // SECTION 1: UNIT TESTS FOR checkOrderOwnership
  // ==========================================
  describe("1. checkOrderOwnership Unit Authorization Logic", () => {
    it("rejects unauthenticated caller with 401", () => {
      const check = checkOrderOwnership({ agentCode: "AG-100", shippingCompanyId: "sc-1" }, undefined);
      assert.equal(check.allowed, false);
      assert.equal(check.status, 401);
    });

    it("returns 404 for non-existent order without disclosing details", () => {
      const user = { id: "usr-1", username: "rep1", role: "REPRESENTATIVE", agentCode: "AG-100" };
      const check = checkOrderOwnership(null, user);
      assert.equal(check.allowed, false);
      assert.equal(check.status, 404);
      assert.ok(check.message.includes("یافت نشد"));
    });

    it("allows SALES_MANAGER full access while restricting SYSTEM_ADMIN to read-only access", () => {
      const admin = { id: "usr-admin", username: "admin", role: "SYSTEM_ADMIN" };
      const manager = { id: "usr-mgr", username: "manager", role: "SALES_MANAGER" };
      const order = { agentCode: "AG-999", shippingCompanyId: "sc-999" };

      assert.equal(checkOrderOwnership(order, admin).allowed, true);
      assert.equal(checkOrderOwnership(order, admin).status, 200);
      assert.equal(checkOrderOwnership(order, admin, { mode: "read" }).allowed, true);
      assert.equal(checkOrderOwnership(order, admin, { mode: "read" }).status, 200);
      assert.equal(checkOrderOwnership(order, admin, { mode: "write" }).allowed, false);
      assert.equal(checkOrderOwnership(order, admin, { mode: "write" }).status, 403);

      assert.equal(checkOrderOwnership(order, manager).allowed, true);
      assert.equal(checkOrderOwnership(order, manager).status, 200);
      assert.equal(checkOrderOwnership(order, manager, { mode: "write" }).allowed, true);
      assert.equal(checkOrderOwnership(order, manager, { mode: "write" }).status, 200);
    });

    it("strictly isolates REPRESENTATIVE by agentCode (case-insensitive and trimmed)", () => {
      const rep = { id: "usr-rep", username: "rep_tehran", role: "REPRESENTATIVE", agentCode: "AG-9081" };
      const ownOrder = { agentCode: "ag-9081 ", shippingCompanyId: null };
      const foreignOrder = { agentCode: "AG-6055", shippingCompanyId: null };
      const unassignedOrder = { agentCode: null, shippingCompanyId: null };

      // Own order -> allowed
      assert.equal(checkOrderOwnership(ownOrder, rep).allowed, true);

      // Foreign order -> forbidden 403
      const foreignCheck = checkOrderOwnership(foreignOrder, rep);
      assert.equal(foreignCheck.allowed, false);
      assert.equal(foreignCheck.status, 403);
      assert.ok(!foreignCheck.message.includes("AG-6055")); // No sensitive data disclosure

      // Unassigned order -> forbidden 403
      assert.equal(checkOrderOwnership(unassignedOrder, rep).allowed, false);
      assert.equal(checkOrderOwnership(unassignedOrder, rep).status, 403);
    });

    it("strictly isolates SHIPPING_COMPANY by shippingCompanyId and operational stages", () => {
      const scUser = { id: "usr-sc", username: "sc1", role: "SHIPPING_COMPANY", shippingCompanyId: "sc-1" };
      const ownOrder = { agentCode: "AG-100", shippingCompanyId: "SC-1 ", status: "SENT_TO_FACTORY" };
      const outOfStageOrder = { agentCode: "AG-100", shippingCompanyId: "sc-1", status: "PENDING_APPROVAL" };
      const foreignOrder = { agentCode: "AG-100", shippingCompanyId: "sc-2", status: "SENT_TO_FACTORY" };
      const unassignedOrder = { agentCode: "AG-100", shippingCompanyId: null, status: "SENT_TO_FACTORY" };

      // Own order in operational stage -> allowed
      assert.equal(checkOrderOwnership(ownOrder, scUser).allowed, true);

      // Own order outside operational stage -> forbidden 403
      const stageCheck = checkOrderOwnership(outOfStageOrder, scUser);
      assert.equal(stageCheck.allowed, false);
      assert.equal(stageCheck.status, 403);

      // Foreign order -> forbidden 403
      const foreignCheck = checkOrderOwnership(foreignOrder, scUser);
      assert.equal(foreignCheck.allowed, false);
      assert.equal(foreignCheck.status, 403);
      assert.ok(!foreignCheck.message.includes("sc-2")); // No sensitive data disclosure

      // Unassigned order -> forbidden 403
      assert.equal(checkOrderOwnership(unassignedOrder, scUser).allowed, false);
      assert.equal(checkOrderOwnership(unassignedOrder, scUser).status, 403);
    });

    it("enforces workflow-stage scoping for plant operational roles (FACTORY_TRANSPORT, PRODUCT_WAREHOUSE, SECURITY_GATE) in checkOrderOwnership", () => {
      const allowedCases: Array<{ role: string; allowedStatus: string; deniedStatus: string }> = [
        { role: "FACTORY_TRANSPORT", allowedStatus: "SENT_TO_FACTORY", deniedStatus: "PENDING_APPROVAL" },
        { role: "PRODUCT_WAREHOUSE", allowedStatus: "VEHICLE_ASSIGNED", deniedStatus: "SENT_TO_FACTORY" },
        { role: "SECURITY_GATE", allowedStatus: "WAREHOUSE_LOADED", deniedStatus: "VEHICLE_ASSIGNED" }
      ];

      for (const tc of allowedCases) {
        const opUser = { id: `usr-${tc.role}`, username: `op_${tc.role}`, role: tc.role };
        const okCheck = checkOrderOwnership({ agentCode: "AG-100", shippingCompanyId: "sc-1", status: tc.allowedStatus }, opUser);
        assert.equal(okCheck.allowed, true, `${tc.role} should be allowed at ${tc.allowedStatus}`);
        assert.equal(okCheck.status, 200);

        const denyCheck = checkOrderOwnership({ agentCode: "AG-100", shippingCompanyId: "sc-1", status: tc.deniedStatus }, opUser);
        assert.equal(denyCheck.allowed, false, `${tc.role} MUST be denied at ${tc.deniedStatus}`);
        assert.equal(denyCheck.status, 403);

        const missingStatusCheck = checkOrderOwnership({ agentCode: "AG-100", shippingCompanyId: "sc-1" }, opUser);
        assert.equal(missingStatusCheck.allowed, false, `${tc.role} MUST fail-closed when status is missing`);
        assert.equal(missingStatusCheck.status, 403);
      }
    });
  });

  // ==========================================
  // SECTION 2: END-TO-END MUTATION ENDPOINT AUDIT
  // ==========================================
  describe("2. End-to-End API Mutation Authorization & BOLA Defenses", () => {
    // Representative 1: Tehran (AG-9081)
    const rep1Token = generateToken({ id: "usr-2", username: "rep_tehran", role: "REPRESENTATIVE" });
    // Representative 2: Esfahan (AG-6055)
    const rep2Token = generateToken({ id: "usr-3", username: "rep_esfahan", role: "REPRESENTATIVE" });

    // Shipping Company 1: Transit Tabarestan (sc-1)
    const sc1Token = generateToken({ id: "usr-7", username: "shipping_transit", role: "SHIPPING_COMPANY" });
    // Shipping Company 2: Zayandeh Rood (sc-2)
    const sc2Token = generateToken({ id: "usr-72", username: "shipping_zayandeh", role: "SHIPPING_COMPANY" });

    // Operational roles:
    const transportToken = generateToken({ id: "usr-6", username: "factory", role: "FACTORY_TRANSPORT" });
    const warehouseToken = generateToken({ id: "usr-8", username: "warehouse", role: "PRODUCT_WAREHOUSE" });
    const securityToken = generateToken({ id: "usr-9", username: "security_gate", role: "SECURITY_GATE" });

    // Management roles:
    const managerToken = generateToken({ id: "usr-1", username: "manager", role: "SALES_MANAGER" });
    const adminToken = generateToken({ id: "usr-0", username: "admin", role: "SYSTEM_ADMIN" });

    let rep1OrderId: string;
    let rep2OrderId: string;
    let sc1OrderId: string;

    before(async () => {
      // 1. Create Rep 1 Order (AG-9081)
      const res1 = await apiRequest("/api/orders", {
        method: "POST",
        token: rep1Token,
        body: {
          customerName: "فروشگاه کاشی و سرامیک شمال",
          phoneNumber: "09121112233",
          destinationCity: "تهران",
          exactAddress: "بزرگراه صدر، خیابان اختیاریه شمالی، پلاک ۱۲",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 200,
          unit: "متر مربع",
          paymentTrackingCode: "TRK-TEH-101",
          notes: "سفارش ثبت شده توسط نماینده تهران"
        }
      });
      assert.equal(res1.status, 201);
      rep1OrderId = res1.data.id;

      // 2. Create Rep 2 Order (AG-6055)
      const res2 = await apiRequest("/api/orders", {
        method: "POST",
        token: rep2Token,
        body: {
          customerName: "پروژه ساختمانی نقش جهان",
          phoneNumber: "09139998877",
          destinationCity: "اصفهان",
          exactAddress: "میدان نقش جهان، ابتدای خیابان حافظ",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 350,
          unit: "متر مربع",
          paymentTrackingCode: "TRK-ESF-202",
          notes: "سفارش ثبت شده توسط نماینده اصفهان"
        }
      });
      assert.equal(res2.status, 201);
      rep2OrderId = res2.data.id;

      // 3. Create Order assigned to Shipping Company 1 (sc-1)
      const res3 = await apiRequest("/api/orders", {
        method: "POST",
        token: managerToken,
        body: {
          customerName: "انبار مرکزی توزیع ترانزیت",
          phoneNumber: "09115554433",
          destinationCity: "ساری",
          exactAddress: "کیلومتر ۵ جاده فیروزکوه",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 600,
          unit: "متر مربع",
          agentCode: "AG-0000"
        }
      });
      assert.equal(res3.status, 201);
      sc1OrderId = res3.data.id;

      // Assign to SC 1
      const assignRes = await apiRequest(`/api/orders/${sc1OrderId}/assign-vehicle`, {
        method: "PATCH",
        token: managerToken,
        body: {
          vehicleType: "تریلی ۱۸ چرخ لبه‌دار",
          driverName: "علیرضا عباسی",
          driverPhone: "09112223344",
          licensePlate: "12ب345-ایران72",
          shippingAgency: "باربری ترانزیت طبرستان",
          shippingCompanyId: "sc-1"
        }
      });
      assert.equal(assignRes.status, 200);
    });

    // ------------------------------------------
    // Endpoint 1: PATCH /api/orders/:id/location
    // ------------------------------------------
    describe("PATCH /api/orders/:id/location", () => {
      it("allows authorized representative to update location of own order", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/location`, {
          method: "PATCH",
          token: rep1Token,
          body: { deliveryLocationUrl: "https://maps.google.com/?q=35.7890,51.4560" }
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-representative attempt to update location with 403 Forbidden", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/location`, {
          method: "PATCH",
          token: rep2Token, // Rep 2 attacking Rep 1's order
          body: { deliveryLocationUrl: "https://maps.google.com/?q=hacked_location" }
        });
        assert.equal(res.status, 403);
        assert.ok(!JSON.stringify(res.data).includes("فروشگاه کاشی")); // No order leakage
      });

      it("resists parameter tampering: spoofed agentCode in body is ignored", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/location`, {
          method: "PATCH",
          token: rep2Token,
          body: {
            deliveryLocationUrl: "https://maps.google.com/?q=spoofed",
            agentCode: "AG-9081" // Tampered body
          }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 Not Found for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-non-existent-99999/location", {
          method: "PATCH",
          token: rep1Token,
          body: { deliveryLocationUrl: "https://maps.google.com/?q=valid" }
        });
        assert.equal(res.status, 404);
      });

      it("allows SALES_MANAGER to update location", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/location`, {
          method: "PATCH",
          token: managerToken,
          body: { deliveryLocationUrl: "https://maps.google.com/?q=manager_updated" }
        });
        assert.equal(res.status, 200);
      });
    });

    // ------------------------------------------
    // Endpoint 2: PATCH /api/orders/:id/cancel
    // ------------------------------------------
    describe("PATCH /api/orders/:id/cancel", () => {
      it("rejects cross-representative attempt to cancel another rep's order with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/cancel`, {
          method: "PATCH",
          token: rep2Token // Rep 2 attacking Rep 1
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-fake-cancel-id/cancel", {
          method: "PATCH",
          token: rep1Token
        });
        assert.equal(res.status, 404);
      });

      it("allows authorized representative to cancel their own order", async () => {
        const res = await apiRequest(`/api/orders/${rep2OrderId}/cancel`, {
          method: "PATCH",
          token: rep2Token
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });
    });

    // ------------------------------------------
    // Endpoint 3: PATCH /api/orders/:id/payment-tracking
    // ------------------------------------------
    describe("PATCH /api/orders/:id/payment-tracking", () => {
      it("allows authorized representative to update payment tracking code on own order", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/payment-tracking`, {
          method: "PATCH",
          token: rep1Token,
          body: { paymentTrackingCode: "TRK-TEH-UPDATED-999" }
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-representative attempt to update payment tracking with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/payment-tracking`, {
          method: "PATCH",
          token: rep2Token,
          body: { paymentTrackingCode: "TRK-ATTACKER-CODE" }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-tracking/payment-tracking", {
          method: "PATCH",
          token: rep1Token,
          body: { paymentTrackingCode: "TRK-TEST" }
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------
    // Endpoint 4: PATCH /api/orders/:id/payment-receipt
    // ------------------------------------------
    describe("PATCH /api/orders/:id/payment-receipt", () => {
      it("allows authorized representative to attach payment receipt on own order", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/payment-receipt`, {
          method: "PATCH",
          token: rep1Token,
          body: {
            paymentReceiptUrl: "/uploads/receipt-rep1.jpg",
            paymentReceiptName: "receipt-rep1.jpg",
            paymentTrackingCode: "TRK-TEH-RECEIPT"
          }
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-representative attempt to attach payment receipt with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/payment-receipt`, {
          method: "PATCH",
          token: rep2Token,
          body: {
            paymentReceiptUrl: "/uploads/malicious-receipt.jpg",
            paymentReceiptName: "malicious.jpg"
          }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-receipt/payment-receipt", {
          method: "PATCH",
          token: rep1Token,
          body: {
            paymentReceiptUrl: "/uploads/test.jpg"
          }
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------
    // Endpoint 5: PATCH /api/orders/:id/edit
    // ------------------------------------------
    describe("PATCH /api/orders/:id/edit", () => {
      it("allows authorized representative to request edit on own order", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/edit`, {
          method: "PATCH",
          token: rep1Token,
          body: {
            customerName: "فروشگاه کاشی و سرامیک شمال (اصلاح نام)",
            destinationCity: "تهران",
            notes: "یادداشت اصلاحیه توسط نماینده تهران"
          }
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-representative attempt to submit edit with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/edit`, {
          method: "PATCH",
          token: rep2Token,
          body: {
            customerName: "تغییر مالکیت به نماینده اصفهان",
            notes: "تلاش غیرمجاز برای تغییر سفارش"
          }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-edit/edit", {
          method: "PATCH",
          token: rep1Token,
          body: { notes: "اصلاحیه" }
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------
    // Endpoint 6: PATCH /api/orders/:id/dismiss-edit-notice
    // ------------------------------------------
    describe("PATCH /api/orders/:id/dismiss-edit-notice", () => {
      it("allows authorized representative to dismiss edit notice on own order", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/dismiss-edit-notice`, {
          method: "PATCH",
          token: rep1Token
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-representative attempt to dismiss edit notice with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/dismiss-edit-notice`, {
          method: "PATCH",
          token: rep2Token
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-dismiss/dismiss-edit-notice", {
          method: "PATCH",
          token: rep1Token
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------
    // Endpoint 7: PATCH /api/orders/:id/update-vehicle & assign-vehicle
    // ------------------------------------------
    describe("PATCH /api/orders/:id/update-vehicle & assign-vehicle (Fleet Isolation)", () => {
      it("allows assigned shipping company (SC 1) to update vehicle details on own order", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: sc1Token,
          body: {
            vehicleType: "تریلی کفی ۱۸ چرخ",
            driverName: "محمد کریمی",
            driverPhone: "09117778899",
            licensePlate: "56ج789-ایران72",
            shippingAgency: "باربری ترانزیت طبرستان",
            billOfLadingNumber: "BL-TRANSIT-888"
          }
        });
        assert.equal(res.status, 200);
        assert.equal(res.data.success, true);
      });

      it("rejects cross-shipping-company attempt (SC 2 attacking SC 1 order) with 403 Forbidden", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: sc2Token, // SC 2 attacking SC 1 order
          body: {
            vehicleType: "خاور مسقف",
            driverName: "راننده نفوذی",
            driverPhone: "09130001122",
            licensePlate: "99الف111-ایران13"
          }
        });
        assert.equal(res.status, 403);
      });

      it("resists parameter tampering: SC 2 sending shippingCompanyId: 'sc-1' is still rejected with 403", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: sc2Token,
          body: {
            vehicleType: "کامیون تک ۱۰ تن",
            driverName: "تست جعل هویت",
            driverPhone: "09139990000",
            licensePlate: "33ب444-ایران13",
            shippingCompanyId: "sc-1" // Tampered identifier
          }
        });
        assert.equal(res.status, 403);
      });

      it("rejects representative role from updating vehicle (unauthorized role) with 403", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: rep1Token,
          body: {
            vehicleType: "نیسان وانت",
            driverName: "تست",
            driverPhone: "09121110000",
            licensePlate: "11د222-ایران11"
          }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID in update-vehicle", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-vehicle/update-vehicle", {
          method: "PATCH",
          token: sc1Token,
          body: {
            vehicleType: "تریلی",
            driverName: "راننده تست",
            driverPhone: "09110000000",
            licensePlate: "11ب111-ایران72"
          }
        });
        assert.equal(res.status, 404);
      });

      it("allows FACTORY_TRANSPORT and SALES_MANAGER to update vehicle on any order", async () => {
        const transportRes = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: transportToken,
          body: {
            vehicleType: "تریلی ۱۸ چرخ چادری",
            driverName: "امیرحسین رضایی",
            driverPhone: "09113334455",
            licensePlate: "88ط999-ایران72"
          }
        });
        assert.equal(transportRes.status, 200);

        const managerRes = await apiRequest(`/api/orders/${sc1OrderId}/update-vehicle`, {
          method: "PATCH",
          token: managerToken,
          body: {
            vehicleType: "تریلی ۱۸ چرخ لبه‌دار",
            driverName: "حسین حسینی",
            driverPhone: "09114445566",
            licensePlate: "77ص888-ایران72"
          }
        });
        assert.equal(managerRes.status, 200);
      });

      it("rejects cross-shipping-company attempt on assign-vehicle with 403", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/assign-vehicle`, {
          method: "PATCH",
          token: sc2Token,
          body: {
            vehicleType: "کامیون جفت",
            driverName: "راننده متفرقه",
            driverPhone: "09137778899",
            licensePlate: "12ج345-ایران13"
          }
        });
        assert.equal(res.status, 403);
      });

      it("returns 404 for non-existent order ID in assign-vehicle", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-assign/assign-vehicle", {
          method: "PATCH",
          token: sc1Token,
          body: {
            vehicleType: "تریلی",
            driverName: "راننده",
            driverPhone: "09112223344",
            licensePlate: "11ب222-ایران72"
          }
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------
    // Endpoint 8: Operational Plant Mutation Endpoints (404 and Authorization Checks)
    // ------------------------------------------
    describe("Warehouse & Security Gate Mutation Endpoints Audit", () => {
      it("returns 404 for non-existent order ID on warehouse-discrepancy", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-discrepancy/warehouse-discrepancy", {
          method: "PATCH",
          token: warehouseToken,
          body: { reason: "تست مغایرت" }
        });
        assert.equal(res.status, 404);
      });

      it("returns 404 for non-existent order ID on warehouse-load", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-whload/warehouse-load", {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 10 }
        });
        assert.equal(res.status, 404);
      });

      it("returns 404 for non-existent order ID on security-detain", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-detain/security-detain", {
          method: "PATCH",
          token: securityToken,
          body: { reason: "تست توقیف" }
        });
        assert.equal(res.status, 404);
      });

      it("returns 404 for non-existent order ID on security-clearance", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-clearance/security-clearance", {
          method: "PATCH",
          token: securityToken,
          body: { gatePassNumber: "GP-999" }
        });
        assert.equal(res.status, 404);
      });

      it("returns 404 for non-existent order ID on dispatch", async () => {
        const res = await apiRequest("/api/orders/ord-ghost-dispatch/dispatch", {
          method: "PATCH",
          token: transportToken
        });
        assert.equal(res.status, 404);
      });

      it("rejects unauthorized role (REPRESENTATIVE) from calling warehouse-load with 403", async () => {
        const res = await apiRequest(`/api/orders/${rep1OrderId}/warehouse-load`, {
          method: "PATCH",
          token: rep1Token,
          body: { loadedPalletsCount: 5 }
        });
        assert.equal(res.status, 403);
      });

      it("rejects unauthorized role (SHIPPING_COMPANY) from calling security-clearance with 403", async () => {
        const res = await apiRequest(`/api/orders/${sc1OrderId}/security-clearance`, {
          method: "PATCH",
          token: sc1Token,
          body: { gatePassNumber: "GP-123" }
        });
        assert.equal(res.status, 403);
      });
    });

    describe("PATCH /api/orders/:id/discount (SALES_MANAGER order-specific discount)", () => {
      it("enforces role and stage guards, validates payload, and redacts discount history from operational roles", async () => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "فروشگاه آزمون تخفیف",
            phoneNumber: "09120001122",
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون، پلاک ۱",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 10,
            unit: "متر مربع",
            paymentTrackingCode: "TRK-DISC-1"
          }
        });
        assert.equal(createRes.status, 201);
        const discountOrderId = createRes.data.id;

        const approveRes = await apiRequest(`/api/orders/${discountOrderId}/approve`, { method: "PATCH", token: managerToken });
        assert.equal(approveRes.status, 200);

        const reasonText = "تخفیف قرارداد سالانه آزمون";
        const discountPayload = { reason: reasonText, items: [{ discountType: "PERCENT", discountValue: 10 }] };

        for (const tok of [rep1Token, adminToken, transportToken, warehouseToken]) {
          const denied = await apiRequest(`/api/orders/${discountOrderId}/discount`, {
            method: "PATCH",
            token: tok,
            body: discountPayload
          });
          assert.equal(denied.status, 403);
        }

        const invalidCases = [
          { reason: "   ", items: [{ discountType: "PERCENT", discountValue: 10 }] },
          { reason: "آزمون", items: [{ discountType: "PERCENT", discountValue: 100 }] },
          { reason: "آزمون", items: [{ discountType: "FINAL", discountValue: 0 }] },
          { reason: "آزمون", items: [] }
        ];
        for (const payload of invalidCases) {
          const res = await apiRequest(`/api/orders/${discountOrderId}/discount`, {
            method: "PATCH",
            token: managerToken,
            body: payload
          });
          assert.equal(res.status, 400);
        }

        const applyRes = await apiRequest(`/api/orders/${discountOrderId}/discount`, {
          method: "PATCH",
          token: managerToken,
          body: discountPayload
        });
        assert.equal(applyRes.status, 200);

        const repList = await apiRequest("/api/orders", { token: rep1Token });
        assert.equal(repList.status, 200);
        const repOrder = (repList.data as any[]).find((o: any) => o.id === discountOrderId);
        assert.ok(repOrder, "Representative must still see the order");
        const repItems = JSON.parse(repOrder.itemsJson);
        assert.equal(repItems[0].dt, "PERCENT");
        assert.equal(repItems[0].dv, 10);
        assert.ok(repItems[0].bp > 0 && repItems[0].p > 0 && repItems[0].p < repItems[0].bp, "Discounted final price must be lower than base price");
        assert.ok(JSON.stringify(repOrder.statusHistory || []).includes(reasonText), "Representative must see discount history");

        const dispatchRes = await apiRequest(`/api/orders/${discountOrderId}/dispatch-factory`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(dispatchRes.status, 200);

        const lateDiscount = await apiRequest(`/api/orders/${discountOrderId}/discount`, {
          method: "PATCH",
          token: managerToken,
          body: { reason: "تخفیف دیرهنگام", items: [{ discountType: "PERCENT", discountValue: 5 }] }
        });
        assert.equal(lateDiscount.status, 403, "Discount must be blocked after SENT_TO_FACTORY");

        const factoryList = await apiRequest("/api/orders", { token: transportToken });
        assert.equal(factoryList.status, 200);
        const factoryOrder = (factoryList.data as any[]).find((o: any) => o.id === discountOrderId);
        assert.ok(factoryOrder, "Factory must see the SENT_TO_FACTORY order");
        const factorySerialized = JSON.stringify(factoryOrder);
        assert.ok(!factorySerialized.includes(reasonText), "Discount reason must not leak to FACTORY_TRANSPORT");
        assert.ok(!factorySerialized.includes("اعمال تخفیف موردی"), "Discount history text must not leak to FACTORY_TRANSPORT");
        const factoryItems = JSON.parse(factoryOrder.itemsJson || "[]");
        assert.equal(factoryItems[0].p, undefined, "Final price must be stripped");
        assert.equal(factoryItems[0].bp, undefined, "Base price must be stripped");
        assert.equal(factoryItems[0].dt, undefined, "Discount type must be stripped");
        assert.equal(factoryItems[0].dv, undefined, "Discount value must be stripped");

        for (const tok of [transportToken, warehouseToken, securityToken]) {
          const bootRes = await apiRequest("/api/sync/bootstrap", { token: tok });
          assert.equal(bootRes.status, 200);
          assert.ok(!JSON.stringify(bootRes.data).includes(reasonText), "Bootstrap must not leak discount reason");
        }
      });
    });
    describe("Products API price validation (O-10 zero-price prohibition)", () => {
      it("enforces manager role and rejects zero or negative product prices on create and update", async () => {
        const baseProduct = {
          name: "محصول آزمون O-10",
          category: "تست",
          pricePerUnit: 85000,
          unit: "عدد",
          defaultQuantity: 10
        };

        const repDenied = await apiRequest("/api/products", {
          method: "POST",
          token: rep1Token,
          body: { ...baseProduct, id: "prod-o10-denied" }
        });
        assert.equal(repDenied.status, 403);

        for (const badPrice of [0, -1]) {
          const badCreate = await apiRequest("/api/products", {
            method: "POST",
            token: managerToken,
            body: { ...baseProduct, id: "prod-o10-bad", pricePerUnit: badPrice }
          });
          assert.equal(badCreate.status, 400);
        }

        const createOk = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "prod-o10-test" }
        });
        assert.equal(createOk.status, 201);

        const badUpdate = await apiRequest("/api/products/prod-o10-test", {
          method: "PUT",
          token: managerToken,
          body: { ...baseProduct, pricePerUnit: 0, isEnabled: true }
        });
        assert.equal(badUpdate.status, 400);

        const updateOk = await apiRequest("/api/products/prod-o10-test", {
          method: "PUT",
          token: managerToken,
          body: { ...baseProduct, pricePerUnit: 99000, isEnabled: true }
        });
        assert.equal(updateOk.status, 200);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        assert.equal(listRes.status, 200);
        const created = (listRes.data as any[]).find((p: any) => p.id === "prod-o10-test");
        assert.ok(created, "Created product must be listed");
        assert.equal(Number(created.pricePerUnit), 99000);
      });
    });
    describe("Schema length validation alignment", () => {
      it("rejects inputs longer than schema column limits with 400 instead of database errors", async () => {
        const longOrder = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "ا".repeat(151),
            buyerName: "خریدار آزمون طول",
            phoneNumber: "09121112233",
            destinationCity: "تهران",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 5,
            unit: "متر مربع"
          }
        });
        assert.equal(longOrder.status, 400);

        const baseProduct = {
          name: "محصول آزمون طول",
          category: "تست",
          pricePerUnit: 12000,
          unit: "عدد",
          defaultQuantity: 10
        };
        const longName = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "prod-len-name", name: "م".repeat(151) }
        });
        assert.equal(longName.status, 400);

        const longDimensions = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "prod-len-dim", dimensions: "د".repeat(51) }
        });
        assert.equal(longDimensions.status, 400);

        const longCoverage = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "prod-len-cov", coverageInfo: "پ".repeat(151) }
        });
        assert.equal(longCoverage.status, 400);

        const longId = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "p".repeat(51) }
        });
        assert.equal(longId.status, 400);

        const validBoundary = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { ...baseProduct, id: "prod-len-ok", name: "م".repeat(150), dimensions: "د".repeat(50), coverageInfo: "پ".repeat(150) }
        });
        assert.equal(validBoundary.status, 201);
      });
    });
    describe("Schema numeric range validation alignment", () => {
      it("rejects out-of-range quantity, price, conversion ratio and default quantity with 400", async () => {
        const hugeQty = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون برد عددی",
            buyerName: "خریدار آزمون برد عددی",
            phoneNumber: "09121112233",
            destinationCity: "تهران",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2147483648,
            unit: "متر مربع"
          }
        });
        assert.equal(hugeQty.status, 400);

        const hugePrice = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-range-price", name: "محصول آزمون برد", category: "تست", pricePerUnit: 10000000000000, unit: "عدد", defaultQuantity: 10 }
        });
        assert.equal(hugePrice.status, 400);

        const hugeRatio = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-range-ratio", name: "محصول آزمون برد ۲", category: "تست", pricePerUnit: 12000, unit: "عدد", defaultQuantity: 10, conversionRatio: 100000000 }
        });
        assert.equal(hugeRatio.status, 400);

        const hugeDefault = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-range-default", name: "محصول آزمون برد ۳", category: "تست", pricePerUnit: 12000, unit: "عدد", defaultQuantity: 2147483648 }
        });
        assert.equal(hugeDefault.status, 400);

        const boundary = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-range-ok", name: "محصول مرز برد", category: "تست", pricePerUnit: 9999999999999.99, unit: "عدد", defaultQuantity: 2147483647, conversionRatio: 99999999.99 }
        });
        assert.equal(boundary.status, 201);
      });
    });
    describe("Money decimal precision alignment (DECIMAL(15,2))", () => {
      it("rounds product prices and conversion ratios to two decimals and snapshots rounded prices into orders", async () => {
        const createRes = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-dec-1", name: "محصول اعشار", category: "تست", pricePerUnit: 100.556, unit: "عدد", defaultQuantity: 10, conversionRatio: 12.345 }
        });
        assert.equal(createRes.status, 201);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        assert.equal(listRes.status, 200);
        const prod = (listRes.data as any[]).find((p: any) => p.id === "prod-dec-1");
        assert.ok(prod, "Created product must be listed");
        assert.equal(Number(prod.pricePerUnit), 100.56);
        assert.equal(Number(prod.conversionRatio), 12.35);

        const orderRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار اعشار",
            buyerName: "خریدار اعشار",
            phoneNumber: "09121112233",
            destinationCity: "تهران",
            productId: "prod-dec-1",
            productName: "محصول اعشار",
            quantity: 2,
            unit: "عدد"
          }
        });
        assert.equal(orderRes.status, 201);
        const orderGet = await apiRequest(`/api/orders/${orderRes.data.id}`, { token: rep1Token });
        assert.equal(orderGet.status, 200);
        const items = JSON.parse(orderGet.data.itemsJson);
        assert.equal(items[0].p, 100.56);

        const putRes = await apiRequest("/api/products/prod-dec-1", {
          method: "PUT",
          token: managerToken,
          body: { name: "محصول اعشار", category: "تست", pricePerUnit: 200.999, unit: "عدد", defaultQuantity: 10, conversionRatio: 12.345, isEnabled: true }
        });
        assert.equal(putRes.status, 200);

        const listRes2 = await apiRequest("/api/products", { token: managerToken });
        const prod2 = (listRes2.data as any[]).find((p: any) => p.id === "prod-dec-1");
        assert.ok(prod2, "Updated product must be listed");
        assert.equal(Number(prod2.pricePerUnit), 201);
        assert.equal(Number(prod2.conversionRatio), 12.35);
      });
    });
    describe("Input validation on DELETE /api/products/:id", () => {
      it("rejects unauthorized roles, malformed ids, and deletes valid products", async () => {
        const repDenied = await apiRequest("/api/products/prod-del-denied", {
          method: "DELETE",
          token: rep1Token
        });
        assert.equal(repDenied.status, 403);

        const malformed = await apiRequest("/api/products/bad$id", {
          method: "DELETE",
          token: managerToken
        });
        assert.equal(malformed.status, 400);

        const createRes = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-del-ok", name: "محصول آزمون حذف", category: "تست", pricePerUnit: 15000, unit: "عدد", defaultQuantity: 10 }
        });
        assert.equal(createRes.status, 201);

        const deleteRes = await apiRequest("/api/products/prod-del-ok", {
          method: "DELETE",
          token: managerToken
        });
        assert.equal(deleteRes.status, 200);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        assert.equal(listRes.status, 200);
        const stillThere = (listRes.data as any[]).some((p: any) => p.id === "prod-del-ok");
        assert.equal(stillThere, false);
      });
    });
    describe("PATCH /api/orders/:id/security-clearance checklist enforcement", () => {
      it("rejects clearance without explicit confirmation of all checklist items and succeeds once all are confirmed", async () => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون گیت",
            phoneNumber: "09121110099",
            destinationCity: "تهران",
            exactAddress: "خیابان گیت، پلاک ۱",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 4,
            unit: "متر مربع"
          }
        });
        assert.equal(createRes.status, 201);
        const gateOrderId = createRes.data.id;

        const dispatchRes = await apiRequest(`/api/orders/${gateOrderId}/dispatch-factory`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(dispatchRes.status, 200);

        const assignRes = await apiRequest(`/api/orders/${gateOrderId}/assign-vehicle`, {
          method: "PATCH",
          token: transportToken,
          body: {
            vehicleType: "تریلی",
            driverName: "راننده آزمون گیت",
            driverPhone: "09121110098",
            licensePlate: "۱۱ب۲۲۲ایران۷۲",
            shippingAgency: "باربری آزمون"
          }
        });
        assert.equal(assignRes.status, 200);

        const loadRes = await apiRequest(`/api/orders/${gateOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 4, packageQualityConfirmed: true, strappingConfirmed: true }
        });
        assert.equal(loadRes.status, 200);
        assert.equal(loadRes.data.status, "WAREHOUSE_LOADED");

        const emptyChecklist = await apiRequest(`/api/orders/${gateOrderId}/security-clearance`, {
          method: "PATCH",
          token: securityToken,
          body: { gatePassNumber: "GP-EMPTY" }
        });
        assert.equal(emptyChecklist.status, 400, "Missing checklist must not be treated as fully confirmed");

        const partialChecklist = await apiRequest(`/api/orders/${gateOrderId}/security-clearance`, {
          method: "PATCH",
          token: securityToken,
          body: {
            gatePassNumber: "GP-PARTIAL",
            plateMatchConfirmed: true,
            driverIdConfirmed: true,
            permitMatchConfirmed: true,
            billOfLadingChecked: true,
            warehouseSlipChecked: false
          }
        });
        assert.equal(partialChecklist.status, 400);

        const stringChecklist = await apiRequest(`/api/orders/${gateOrderId}/security-clearance`, {
          method: "PATCH",
          token: securityToken,
          body: {
            gatePassNumber: "GP-STRING",
            plateMatchConfirmed: "true",
            driverIdConfirmed: true,
            permitMatchConfirmed: true,
            billOfLadingChecked: true,
            warehouseSlipChecked: true
          }
        });
        assert.equal(stringChecklist.status, 400, "Non-boolean confirmation values must be rejected");

        const stillLoaded = await apiRequest(`/api/orders/${gateOrderId}`, { token: securityToken });
        assert.equal(stillLoaded.status, 200);
        assert.equal(stillLoaded.data.status, "WAREHOUSE_LOADED");

        const clearRes = await apiRequest(`/api/orders/${gateOrderId}/security-clearance`, {
          method: "PATCH",
          token: securityToken,
          body: {
            gatePassNumber: "GP-OK-1",
            officerName: "افسر آزمون",
            plateMatchConfirmed: true,
            driverIdConfirmed: true,
            permitMatchConfirmed: true,
            billOfLadingChecked: true,
            warehouseSlipChecked: true
          }
        });
        assert.equal(clearRes.status, 200);
        assert.equal(clearRes.data.success, true);
        assert.equal(clearRes.data.securityGateDetails.plateMatchConfirmed, true);
        assert.equal(clearRes.data.securityGateDetails.warehouseSlipChecked, true);

        const finalOrder = await apiRequest(`/api/orders/${gateOrderId}`, { token: securityToken });
        assert.equal(finalOrder.status, 200);
        assert.equal(finalOrder.data.status, "LOADED_AND_DISPATCHED");
      });
    });
    describe("Agent and shipping company deletion cleans up linked users (MockPool parity)", () => {
      it("removes the auto-created app_user when an agent is deleted", async () => {
        const createAgent = await apiRequest("/api/agents", {
          method: "POST",
          token: managerToken,
          body: { id: "ag-del-t1", fullName: "نماینده آزمون حذف", agentCode: "AG-DEL-T1", phoneNumber: "09121230001" }
        });
        assert.equal(createAgent.status, 201);

        const usersBefore = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersBefore.status, 200);
        const linkedUser = (usersBefore.data as any[]).find((u: any) => u.agentCode === "AG-DEL-T1");
        assert.ok(linkedUser, "Agent creation must auto-create a linked app_user");

        const delAgent = await apiRequest("/api/agents/ag-del-t1", { method: "DELETE", token: managerToken });
        assert.equal(delAgent.status, 200);

        const usersAfter = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfter.status, 200);
        assert.equal((usersAfter.data as any[]).some((u: any) => u.agentCode === "AG-DEL-T1"), false, "Linked app_user must be deleted with the agent");
        assert.equal((usersAfter.data as any[]).some((u: any) => u.id === linkedUser.id), false);

        const agentsAfter = await apiRequest("/api/agents", { token: managerToken });
        assert.equal(agentsAfter.status, 200);
        assert.equal((agentsAfter.data as any[]).some((a: any) => a.id === "ag-del-t1"), false);
      });

      it("removes the auto-created app_user when a shipping company is deleted", async () => {
        const createSc = await apiRequest("/api/shipping-companies", {
          method: "POST",
          token: managerToken,
          body: { id: "sc-del-t1", name: "باربری آزمون حذف", code: "SCDELT1", phoneNumber: "09121230002" }
        });
        assert.equal(createSc.status, 201);

        const usersBefore = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersBefore.status, 200);
        const linkedUser = (usersBefore.data as any[]).find((u: any) => u.shippingCompanyId === "sc-del-t1");
        assert.ok(linkedUser, "Shipping company creation must auto-create a linked app_user");

        const delSc = await apiRequest("/api/shipping-companies/sc-del-t1", { method: "DELETE", token: managerToken });
        assert.equal(delSc.status, 200);

        const usersAfter = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfter.status, 200);
        assert.equal((usersAfter.data as any[]).some((u: any) => u.shippingCompanyId === "sc-del-t1"), false, "Linked app_user must be deleted with the shipping company");
        assert.equal((usersAfter.data as any[]).some((u: any) => u.id === linkedUser.id), false);

        const scAfter = await apiRequest("/api/shipping-companies", { token: managerToken });
        assert.equal(scAfter.status, 200);
        assert.equal((scAfter.data as any[]).some((s: any) => s.id === "sc-del-t1"), false);
      });
    });
    describe("PATCH /api/orders/:id/warehouse-load packageQualityConfirmed enforcement", () => {
      it("rejects warehouse load without explicit packageQualityConfirmed and accepts it when true", async () => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون انبار",
            phoneNumber: "09121110077",
            destinationCity: "تهران",
            exactAddress: "خیابان انبار، پلاک ۱",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 5,
            unit: "متر مربع"
          }
        });
        assert.equal(createRes.status, 201);
        const whOrderId = createRes.data.id;

        const dispatchRes = await apiRequest(`/api/orders/${whOrderId}/dispatch-factory`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(dispatchRes.status, 200);

        const assignRes = await apiRequest(`/api/orders/${whOrderId}/assign-vehicle`, {
          method: "PATCH",
          token: transportToken,
          body: {
            vehicleType: "تریلی",
            driverName: "راننده آزمون انبار",
            driverPhone: "09121110076",
            licensePlate: "۲۲ب۳۳۳ایران۷۲",
            shippingAgency: "باربری آزمون"
          }
        });
        assert.equal(assignRes.status, 200);

        const missingFlag = await apiRequest(`/api/orders/${whOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 5 }
        });
        assert.equal(missingFlag.status, 400, "Missing packageQualityConfirmed must be rejected");

        const stringFlag = await apiRequest(`/api/orders/${whOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 5, packageQualityConfirmed: "true" }
        });
        assert.equal(stringFlag.status, 400, "Non-boolean packageQualityConfirmed must be rejected");

        const missingStrapping = await apiRequest(`/api/orders/${whOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 5, packagingType: "BULK", packageQualityConfirmed: true }
        });
        assert.equal(missingStrapping.status, 400, "Missing strappingConfirmed must be rejected");

        const nonBooleanStrapping = await apiRequest(`/api/orders/${whOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 5, packageQualityConfirmed: true, strappingConfirmed: "true" }
        });
        assert.equal(nonBooleanStrapping.status, 400, "Non-boolean strappingConfirmed must be rejected");

        const stillAssigned = await apiRequest(`/api/orders/${whOrderId}`, { token: warehouseToken });
        assert.equal(stillAssigned.status, 200);
        assert.equal(stillAssigned.data.status, "VEHICLE_ASSIGNED");

        const okLoad = await apiRequest(`/api/orders/${whOrderId}/warehouse-load`, {
          method: "PATCH",
          token: warehouseToken,
          body: { loadedPalletsCount: 2, actualQuantity: 5, packageQualityConfirmed: true, strappingConfirmed: true }
        });
        assert.equal(okLoad.status, 200);
        assert.equal(okLoad.data.status, "WAREHOUSE_LOADED");

        const loadedOrder = await apiRequest(`/api/orders/${whOrderId}`, { token: managerToken });
        assert.equal(loadedOrder.status, 200);
        assert.equal(loadedOrder.data.warehouseDetails?.strappingConfirmed, true, "strappingConfirmed must be stored in warehouseDetails");
      });
    });
    describe("PUT /api/agents/:id keeps linked app_user in sync when agentCode changes", () => {
      it("updates the linked user's agentCode instead of leaving it on the old code", async () => {
        const createAgent = await apiRequest("/api/agents", {
          method: "POST",
          token: managerToken,
          body: { id: "ag-sync-t1", fullName: "نماینده آزمون همگام", agentCode: "AG-SYNC-OLD", phoneNumber: "09121230011" }
        });
        assert.equal(createAgent.status, 201);

        const usersBefore = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersBefore.status, 200);
        const linkedUser = (usersBefore.data as any[]).find((u: any) => u.agentCode === "AG-SYNC-OLD");
        assert.ok(linkedUser, "Agent creation must auto-create a linked app_user");

        const putAgent = await apiRequest("/api/agents/ag-sync-t1", {
          method: "PUT",
          token: managerToken,
          body: {
            fullName: "نماینده آزمون همگام",
            agentCode: "AG-SYNC-NEW",
            phoneNumber: "09121230011",
            isEnabled: true
          }
        });
        assert.equal(putAgent.status, 200);

        const agentsAfter = await apiRequest("/api/agents", { token: managerToken });
        assert.equal(agentsAfter.status, 200);
        const updatedAgent = (agentsAfter.data as any[]).find((a: any) => a.id === "ag-sync-t1");
        assert.ok(updatedAgent && updatedAgent.agentCode === "AG-SYNC-NEW");

        const usersAfter = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfter.status, 200);
        const sameUser = (usersAfter.data as any[]).find((u: any) => u.id === linkedUser.id);
        assert.ok(sameUser, "Linked user must still exist with the same id");
        assert.equal(sameUser.agentCode, "AG-SYNC-NEW", "Linked user agentCode must follow the renamed agent code");
        assert.equal((usersAfter.data as any[]).some((u: any) => u.agentCode === "AG-SYNC-OLD"), false);
      });
    });
    describe("Heartbeat online users count and monitor route cache invalidation", () => {
      it("counts each online user once in heartbeat responses", async () => {
        const firstBeat = await apiRequest("/api/users/heartbeat", {
          method: "POST",
          token: managerToken,
          body: {}
        });
        assert.equal(firstBeat.status, 200);
        assert.equal(firstBeat.data.onlineCount, firstBeat.data.onlineUsers.length);
        assert.equal((firstBeat.data.onlineUsers as any[]).filter((u: any) => u.userId === "usr-1").length, 1);

        const repBeat = await apiRequest("/api/users/heartbeat", {
          method: "POST",
          token: rep1Token,
          body: {}
        });
        assert.equal(repBeat.status, 200);

        const secondBeat = await apiRequest("/api/users/heartbeat", {
          method: "POST",
          token: managerToken,
          body: {}
        });
        assert.equal(secondBeat.status, 200);
        const ids = (secondBeat.data.onlineUsers as any[]).map((u: any) => u.userId);
        assert.equal(new Set(ids).size, ids.length, "Each user must appear once in onlineUsers");
        assert.equal(ids.filter((id: string) => id === "usr-1").length, 1);
        assert.equal(ids.filter((id: string) => id === "usr-2").length, 1);
        assert.equal(secondBeat.data.onlineCount, secondBeat.data.onlineUsers.length);
      });

      it("invalidates the monitor route cache immediately after creating an order", async () => {
        const monitorBefore = await apiRequest("/api/system/monitor-data", { token: managerToken });
        assert.equal(monitorBefore.status, 200);
        const ordersBefore = monitorBefore.data.metrics.database.counts.orders;
        assert.equal(typeof ordersBefore, "number");

        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون کش",
            phoneNumber: "09121110055",
            destinationCity: "تهران",
            exactAddress: "خیابان کش، پلاک ۱",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع"
          }
        });
        assert.equal(createRes.status, 201);

        const monitorAfter = await apiRequest("/api/system/monitor-data", { token: managerToken });
        assert.equal(monitorAfter.status, 200);
        assert.equal(monitorAfter.data.metrics.database.counts.orders, ordersBefore + 1, "Monitor counts must reflect the new order within the 5s cache window");
      });
    });
    describe("404 responses for missing products, agents, and shipping companies (PUT/DELETE)", () => {
      it("returns 404 when updating or deleting non-existent products", async () => {
        const putRes = await apiRequest("/api/products/prod-ghost-404", {
          method: "PUT",
          token: managerToken,
          body: { name: "کالای ناموجود", category: "تست", pricePerUnit: 12000, unit: "عدد" }
        });
        assert.equal(putRes.status, 404);

        const delRes = await apiRequest("/api/products/prod-ghost-404", {
          method: "DELETE",
          token: managerToken
        });
        assert.equal(delRes.status, 404);
      });

      it("returns 404 when updating or deleting non-existent agents", async () => {
        const putRes = await apiRequest("/api/agents/ag-ghost-404", {
          method: "PUT",
          token: managerToken,
          body: { fullName: "نماینده ناموجود", agentCode: "AG-GHOST-404", phoneNumber: "09120000001" }
        });
        assert.equal(putRes.status, 404);

        const delRes = await apiRequest("/api/agents/ag-ghost-404", {
          method: "DELETE",
          token: managerToken
        });
        assert.equal(delRes.status, 404);
      });

      it("returns 404 when updating or deleting non-existent shipping companies", async () => {
        const putRes = await apiRequest("/api/shipping-companies/sc-ghost-404", {
          method: "PUT",
          token: managerToken,
          body: { name: "باربری ناموجود", code: "SCGHOST404", phoneNumber: "09120000002" }
        });
        assert.equal(putRes.status, 404);

        const delRes = await apiRequest("/api/shipping-companies/sc-ghost-404", {
          method: "DELETE",
          token: managerToken
        });
        assert.equal(delRes.status, 404);
      });
    });
    describe("404 responses on toggle routes and product toggle round-trip", () => {
      it("returns 404 when toggling non-existent product, agent, or shipping company", async () => {
        const prodToggle = await apiRequest("/api/products/prod-ghost-toggle/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(prodToggle.status, 404);

        const agentToggle = await apiRequest("/api/agents/ag-ghost-toggle/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(agentToggle.status, 404);

        const scToggle = await apiRequest("/api/shipping-companies/sc-ghost-toggle/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(scToggle.status, 404);
      });

      it("toggles an existing product successfully", async () => {
        const createRes = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-toggle-1", name: "محصول آزمون toggle", category: "تست", pricePerUnit: 25000, unit: "عدد", defaultQuantity: 10 }
        });
        assert.equal(createRes.status, 201);

        const toggleRes = await apiRequest("/api/products/prod-toggle-1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleRes.status, 200);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        assert.equal(listRes.status, 200);
        const prod = (listRes.data as any[]).find((p: any) => p.id === "prod-toggle-1");
        assert.ok(prod);
        assert.equal(Number(prod.isEnabled), 0, "Toggle must disable an enabled product");
      });
    });
    describe("Cancelling or rejecting an order clears pending edit state", () => {
      const createApprovedOrderWithPendingEdit = async (customerName: string, phone: string) => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName,
            phoneNumber: phone,
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون معلق، پلاک ۱",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع"
          }
        });
        assert.equal(createRes.status, 201);
        const orderId = createRes.data.id;

        const approveRes = await apiRequest(`/api/orders/${orderId}/approve`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(approveRes.status, 200);

        const editRes = await apiRequest(`/api/orders/${orderId}/edit`, {
          method: "PATCH",
          token: rep1Token,
          body: { notes: "اصلاحیه در انتظار تأیید مدیر" }
        });
        assert.equal(editRes.status, 200);

        const pendingOrder = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(pendingOrder.status, 200);
        assert.equal(pendingOrder.data.hasPendingEdit, true, "Representative edit on APPROVED_BY_SALES must create a pending edit");
        assert.ok(pendingOrder.data.pendingEditData, "pendingEditData must be stored while the edit is pending");
        return orderId;
      };

      it("clears hasPendingEdit and pendingEditData when a manager cancels the order", async () => {
        const orderId = await createApprovedOrderWithPendingEdit("خریدار آزمون لغو معلق", "09121110033");

        const cancelRes = await apiRequest(`/api/orders/${orderId}/cancel`, {
          method: "PATCH",
          token: managerToken,
          body: { reason: "لغو آزمون با اصلاحیه معلق" }
        });
        assert.equal(cancelRes.status, 200);

        const after = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(after.status, 200);
        assert.equal(after.data.status, "REJECTED");
        assert.equal(after.data.hasPendingEdit, false);
        assert.equal(after.data.pendingEditData, null);
      });

      it("clears hasPendingEdit and pendingEditData when a manager rejects the order", async () => {
        const orderId = await createApprovedOrderWithPendingEdit("خریدار آزمون رد معلق", "09121110044");

        const rejectRes = await apiRequest(`/api/orders/${orderId}/reject`, {
          method: "PATCH",
          token: managerToken,
          body: { reason: "رد آزمون با اصلاحیه معلق" }
        });
        assert.equal(rejectRes.status, 200);

        const after = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(after.status, 200);
        assert.equal(after.data.status, "REJECTED");
        assert.equal(after.data.hasPendingEdit, false);
        assert.equal(after.data.pendingEditData, null);
      });
    });
    describe("Pending edit review routes (approve-edit / reject-edit) under row locking", () => {
      const createApprovedOrderWithPendingNotesEdit = async (customerName: string, phone: string, editedNotes: string) => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName,
            phoneNumber: phone,
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون اصلاحیه، پلاک ۲",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع",
            notes: "یادداشت اولیه آزمون"
          }
        });
        assert.equal(createRes.status, 201);
        const orderId = createRes.data.id;

        const approveRes = await apiRequest(`/api/orders/${orderId}/approve`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(approveRes.status, 200);

        const editRes = await apiRequest(`/api/orders/${orderId}/edit`, {
          method: "PATCH",
          token: rep1Token,
          body: { notes: editedNotes }
        });
        assert.equal(editRes.status, 200);

        const pendingOrder = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(pendingOrder.status, 200);
        assert.equal(pendingOrder.data.hasPendingEdit, true);
        return orderId;
      };

      it("applies the pending edit when the manager approves it", async () => {
        const editedNotes = "یادداشت ویرایش‌شده که باید پس از تأیید اعمال شود";
        const orderId = await createApprovedOrderWithPendingNotesEdit("فروشگاه آزمون تأیید اصلاحیه", "09121110055", editedNotes);

        const approveEditRes = await apiRequest(`/api/orders/${orderId}/approve-edit`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(approveEditRes.status, 200);

        const after = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(after.status, 200);
        assert.equal(after.data.hasPendingEdit, false);
        assert.equal(after.data.pendingEditData, null);
        assert.equal(after.data.notes, editedNotes);
      });

      it("keeps the original data when the manager rejects the pending edit", async () => {
        const originalNotes = "یادداشت اولیه آزمون";
        const orderId = await createApprovedOrderWithPendingNotesEdit("فروشگاه آزمون رد اصلاحیه", "09121110066", "یادداشت ویرایش‌شده نباید اعمال شود");

        const rejectEditRes = await apiRequest(`/api/orders/${orderId}/reject-edit`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(rejectEditRes.status, 200);

        const after = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(after.status, 200);
        assert.equal(after.data.hasPendingEdit, false);
        assert.equal(after.data.pendingEditData, null);
        assert.equal(after.data.notes, originalNotes);
      });

      it("applies customerName from a pending edit when the manager approves it", async () => {
        const createRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "نام اصلی آزمون اصلاح مشتری",
            phoneNumber: "09121110077",
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون نام مشتری، پلاک ۳",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع"
          }
        });
        assert.equal(createRes.status, 201);
        const orderId = createRes.data.id;

        const approveRes = await apiRequest(`/api/orders/${orderId}/approve`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(approveRes.status, 200);

        const editRes = await apiRequest(`/api/orders/${orderId}/edit`, {
          method: "PATCH",
          token: rep1Token,
          body: { customerName: "نام جدید آزمون اصلاح مشتری" }
        });
        assert.equal(editRes.status, 200);

        const approveEditRes = await apiRequest(`/api/orders/${orderId}/approve-edit`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(approveEditRes.status, 200);

        const after = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(after.status, 200);
        assert.equal(after.data.hasPendingEdit, false);
        assert.equal(after.data.customerName, "نام جدید آزمون اصلاح مشتری");
      });
    });
    describe("OTP account lookup and activity log clearing permissions", () => {
      it("does not treat a numeric username as a login phone number in send-otp", async () => {
        const createRes = await apiRequest("/api/users", {
          method: "POST",
          token: adminToken,
          body: {
            username: "09120000777",
            fullName: "کاربر آزمون نام کاربری عددی",
            phoneNumber: "09120000778",
            role: "SALES_MANAGER"
          }
        });
        assert.equal(createRes.status, 201);

        const byUsernameRes = await apiRequest("/api/auth/send-otp", {
          method: "POST",
          body: { phoneNumber: "09120000777" }
        });
        assert.equal(byUsernameRes.status, 200);
        assert.equal(byUsernameRes.data.devOtp, undefined, "A numeric username must not act as a login phone number");
        assert.equal(byUsernameRes.data.otp, undefined);

        const byPhoneRes = await apiRequest("/api/auth/send-otp", {
          method: "POST",
          body: { phoneNumber: "09120000778" }
        });
        assert.equal(byPhoneRes.status, 200);
        assert.ok(byPhoneRes.data.devOtp, "The account phone number must still resolve to the account in dev mode");
      });

      it("restricts clearing activity logs to SYSTEM_ADMIN", async () => {
        const managerRes = await apiRequest("/api/system/clear-activity-logs", {
          method: "POST",
          token: managerToken,
          body: {}
        });
        assert.equal(managerRes.status, 403);

        const adminRes = await apiRequest("/api/system/clear-activity-logs", {
          method: "POST",
          token: adminToken,
          body: {}
        });
        assert.equal(adminRes.status, 200);
      });
    });
    describe("Product weight and media data URL alignment (triage 011)", () => {
      it("accepts free-text product weight up to VARCHAR(50) and rejects overflow", async () => {
        const createRes = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-weight-1", name: "محصول آزمون وزن", category: "تست", pricePerUnit: 10000, unit: "عدد", weight: "۱۲ کیلوگرم", defaultQuantity: 10 }
        });
        assert.equal(createRes.status, 201);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        assert.equal(listRes.status, 200);
        const prod = (listRes.data as any[]).find((p: any) => p.id === "prod-weight-1");
        assert.ok(prod);
        assert.equal(prod.weight, "۱۲ کیلوگرم");

        const updateRes = await apiRequest("/api/products/prod-weight-1", {
          method: "PUT",
          token: managerToken,
          body: { name: "محصول آزمون وزن", category: "تست", pricePerUnit: 10000, unit: "عدد", weight: "۱۵ کیلوگرم", defaultQuantity: 10 }
        });
        assert.equal(updateRes.status, 200);

        const tooLongRes = await apiRequest("/api/products/prod-weight-1", {
          method: "PUT",
          token: managerToken,
          body: { name: "محصول آزمون وزن", category: "تست", pricePerUnit: 10000, unit: "عدد", weight: "x".repeat(51), defaultQuantity: 10 }
        });
        assert.equal(tooLongRes.status, 400);
      });

      it("accepts base64 data URL product images and payment receipts longer than 500 chars", async () => {
        const longDataUrl = "data:image/png;base64," + "A".repeat(1200);
        const productRes = await apiRequest("/api/products", {
          method: "POST",
          token: managerToken,
          body: { id: "prod-media-1", name: "محصول آزمون تصویر", category: "تست", pricePerUnit: 12000, unit: "عدد", imageUrl: longDataUrl, defaultQuantity: 10 }
        });
        assert.equal(productRes.status, 201);

        const listRes = await apiRequest("/api/products", { token: managerToken });
        const prod = (listRes.data as any[]).find((p: any) => p.id === "prod-media-1");
        assert.ok(prod);
        assert.equal(prod.imageUrl, longDataUrl);

        const orderRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون فیش داده",
            phoneNumber: "09121110088",
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون فیش، پلاک ۴",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع",
            paymentReceiptUrl: longDataUrl,
            paymentReceiptName: "receipt.png"
          }
        });
        assert.equal(orderRes.status, 201);
        const orderId = orderRes.data.id;

        let order = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(order.status, 200);
        assert.equal(order.data.paymentReceiptUrl, longDataUrl);

        const secondDataUrl = "data:image/jpeg;base64," + "B".repeat(1500);
        const receiptRes = await apiRequest(`/api/orders/${orderId}/payment-receipt`, {
          method: "PATCH",
          token: rep1Token,
          body: { paymentReceiptUrl: secondDataUrl, paymentReceiptName: "receipt2.jpg" }
        });
        assert.equal(receiptRes.status, 200);

        order = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(order.status, 200);
        assert.equal(order.data.paymentReceiptUrl, secondDataUrl);
      });
    });
    describe("Entity ID generation includes a CSPRNG suffix (triage 005)", () => {
      it("generates order and user IDs with timestamp plus 8 hex random chars", async () => {
        const orderRes = await apiRequest("/api/orders", {
          method: "POST",
          token: rep1Token,
          body: {
            customerName: "خریدار آزمون شناسه تصادفی",
            phoneNumber: "09121110091",
            destinationCity: "تهران",
            exactAddress: "خیابان آزمون شناسه، پلاک ۵",
            productId: "prod-1",
            productName: "سفال سقف طبرستان (طرح کلاسیک)",
            quantity: 2,
            unit: "متر مربع"
          }
        });
        assert.equal(orderRes.status, 201);
        assert.match(orderRes.data.id, /^ord-\d+-[0-9a-f]{8}$/);

        const userRes = await apiRequest("/api/users", {
          method: "POST",
          token: adminToken,
          body: {
            username: "idcheck_user_tag",
            fullName: "کاربر آزمون شناسه تصادفی",
            phoneNumber: "09121110092",
            role: "SALES_MANAGER"
          }
        });
        assert.equal(userRes.status, 201);
        assert.match(userRes.data.user.id, /^usr-\d+-[0-9a-f]{8}$/);

        const driverRes = await apiRequest("/api/permanent-drivers", {
          method: "POST",
          token: managerToken,
          body: { driverName: "راننده آزمون شناسه", driverPhone: "09121110093", licensePlate: "۱۲ب۳۴۵ ایران ۹۹" }
        });
        assert.equal(driverRes.status, 201);
        assert.match(driverRes.data.id, /^drv-\d+-[0-9a-f]{8}$/);
      });
    });
  describe("Password verification brute-force rate limiting (login + unlock)", () => {
    it("blocks repeated wrong unlock passwords from an IP", async () => {
      const headers = { "X-Forwarded-For": "198.51.100.21" };
      let rateLimited = false;
      for (let i = 0; i < 25; i++) {
        const res = await apiRequest("/api/auth/unlock", {
          method: "POST",
          token: adminToken,
          headers,
          body: { password: "definitely-wrong-password" }
        });
        if (i === 0) assert.equal(res.status, 400, `first wrong unlock should be 400, got ${res.status}`);
        if (res.status === 429) {
          rateLimited = true;
          assert.ok(res.headers.get("retry-after"), "429 response should include Retry-After");
          break;
        }
        assert.equal(res.status, 400, `unexpected status ${res.status}`);
      }
      assert.equal(rateLimited, true, "expected 429 after repeated wrong unlock passwords");
    });

    it("blocks further password login attempts from an IP after repeated failures", async () => {
      const headers = { "X-Forwarded-For": "198.51.100.22" };
      let rateLimited = false;
      let lastStatus = 0;
      for (let i = 0; i < 25; i++) {
        const res = await apiRequest("/api/auth/login-password", {
          method: "POST",
          headers,
          body: { loginKey: "admin", password: "definitely-wrong-password" }
        });
        lastStatus = res.status;
        if (i === 0) assert.equal(res.status, 400, `first wrong login should be 400, got ${res.status}`);
        if (res.status === 429) {
          rateLimited = true;
          assert.ok(res.headers.get("retry-after"), "429 response should include Retry-After");
          break;
        }
        assert.ok(res.status === 400 || res.status === 404, `unexpected status ${res.status}`);
      }
      assert.equal(rateLimited, true, `expected 429 after repeated failures, last status ${lastStatus}`);
    });
  });
  describe("Edit suspension strictness modes (STRICT_SUSPEND vs NOTIFY_ONLY)", () => {
    it("blocks workflow in STRICT_SUSPEND and allows it in NOTIFY_ONLY while an edit is pending", async () => {
      const createRes = await apiRequest("/api/orders", {
        method: "POST",
        token: rep1Token,
        body: {
          customerName: "خریدار آزمون حالت تعلیق",
          phoneNumber: "09121110066",
          destinationCity: "تهران",
          exactAddress: "خیابان آزمون تعلیق، پلاک ۶",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 2,
          unit: "متر مربع"
        }
      });
      assert.equal(createRes.status, 201);
      const orderId = createRes.data.id;

      const approveRes = await apiRequest(`/api/orders/${orderId}/approve`, {
        method: "PATCH",
        token: managerToken,
        body: {}
      });
      assert.equal(approveRes.status, 200);

      const editRes = await apiRequest(`/api/orders/${orderId}/edit`, {
        method: "PATCH",
        token: rep1Token,
        body: { notes: "اصلاحیه در انتظار تأیید مدیر" }
      });
      assert.equal(editRes.status, 200);

      try {
        const blocked = await apiRequest(`/api/orders/${orderId}/dispatch-factory`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(blocked.status, 403, "STRICT_SUSPEND must block workflow while an edit is pending");

        const toNotify = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: managerToken,
          body: { editSuspensionStrictness: "NOTIFY_ONLY" }
        });
        assert.equal(toNotify.status, 200);
        assert.equal(toNotify.data.settings.editSuspensionStrictness, "NOTIFY_ONLY");

        const allowed = await apiRequest(`/api/orders/${orderId}/dispatch-factory`, {
          method: "PATCH",
          token: managerToken,
          body: {}
        });
        assert.equal(allowed.status, 200, "NOTIFY_ONLY must allow workflow while an edit is pending");

        const orderAfter = await apiRequest(`/api/orders/${orderId}`, { token: managerToken });
        assert.equal(orderAfter.status, 200);
        assert.equal(orderAfter.data.status, "SENT_TO_FACTORY");
        assert.equal(orderAfter.data.hasPendingEdit, true, "Pending edit must remain open after NOTIFY_ONLY progression");
      } finally {
        const toStrict = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: managerToken,
          body: { editSuspensionStrictness: "STRICT_SUSPEND" }
        });
        assert.equal(toStrict.status, 200);
        assert.equal(toStrict.data.settings.editSuspensionStrictness, "STRICT_SUSPEND");
      }
    });
  });
  describe("System settings boolean validation", () => {
    it("rejects non-boolean setting values instead of coercing them and accepts real booleans", async () => {
      for (const field of ["securityGateEnabled", "exportPalletMandatory", "warehouseDiscrepancyReferral"]) {
        const bad = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: managerToken,
          body: { [field]: "false" }
        });
        assert.equal(bad.status, 400, `${field} must reject the string "false"`);
      }

      const current = await apiRequest("/api/system-settings", { token: managerToken });
      assert.equal(current.status, 200);
      assert.equal(current.data.securityGateEnabled, true, "Rejected settings must not mutate the gate setting");

      const ok = await apiRequest("/api/system-settings", {
        method: "PATCH",
        token: managerToken,
        body: { exportPalletMandatory: true }
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.data.settings.exportPalletMandatory, true);
    });
  });
  describe("Senior-admin warehouse bypass setting (SEC-011-004 configuration)", () => {
    it("restricts warehouseBypassEnabled to SYSTEM_ADMIN, syncs securityGateEnabled and rejects non-booleans", async () => {
      try {
        const managerDenied = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: managerToken,
          body: { warehouseBypassEnabled: true }
        });
        assert.equal(managerDenied.status, 403, "Only SYSTEM_ADMIN may enable warehouse bypass");

        const managerGateDenied = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: managerToken,
          body: { securityGateEnabled: false }
        });
        assert.equal(managerGateDenied.status, 403, "Disabling the security gate is equivalent to enabling bypass");

        const badType = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: adminToken,
          body: { warehouseBypassEnabled: "false" }
        });
        assert.equal(badType.status, 400, "Non-boolean bypass value must be rejected");

        const offBefore = await apiRequest("/api/system-settings", { token: adminToken });
        assert.equal(offBefore.status, 200);
        assert.equal(offBefore.data.warehouseBypassEnabled, false);
        assert.equal(offBefore.data.securityGateEnabled, true);

        const enabled = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: adminToken,
          body: { warehouseBypassEnabled: true }
        });
        assert.equal(enabled.status, 200);
        assert.equal(enabled.data.settings.warehouseBypassEnabled, true);
        assert.equal(enabled.data.settings.securityGateEnabled, false);

        const disabled = await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: adminToken,
          body: { warehouseBypassEnabled: false }
        });
        assert.equal(disabled.status, 200);
        assert.equal(disabled.data.settings.warehouseBypassEnabled, false);
        assert.equal(disabled.data.settings.securityGateEnabled, true);
      } finally {
        await apiRequest("/api/system-settings", {
          method: "PATCH",
          token: adminToken,
          body: { warehouseBypassEnabled: false }
        });
      }
    });

    it("gates direct /api/orders/:id/dispatch on the enabled bypass setting", async () => {
      const createRes = await apiRequest("/api/orders", {
        method: "POST",
        token: rep1Token,
        body: {
          customerName: "خریدار آزمون دورزدن انبار",
          phoneNumber: "09121110097",
          destinationCity: "تهران",
          exactAddress: "خیابان بایپاس، پلاک ۲",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 4,
          unit: "متر مربع"
        }
      });
      assert.equal(createRes.status, 201);
      const bypassOrderId = createRes.data.id;

      const approveRes = await apiRequest(`/api/orders/${bypassOrderId}/approve`, {
        method: "PATCH", token: managerToken, body: {}
      });
      assert.equal(approveRes.status, 200);
      const dispatchFactoryRes = await apiRequest(`/api/orders/${bypassOrderId}/dispatch-factory`, {
        method: "PATCH", token: managerToken, body: {}
      });
      assert.equal(dispatchFactoryRes.status, 200);
      const assignRes = await apiRequest(`/api/orders/${bypassOrderId}/assign-vehicle`, {
        method: "PATCH",
        token: transportToken,
        body: {
          vehicleType: "تریلی",
          driverName: "راننده آزمون بایپاس",
          driverPhone: "09121110096",
          licensePlate: "۱۱ب۲۲۲ایران۷۳",
          shippingAgency: "باربری آزمون"
        }
      });
      assert.equal(assignRes.status, 200);
      const loadRes = await apiRequest(`/api/orders/${bypassOrderId}/warehouse-load`, {
        method: "PATCH",
        token: warehouseToken,
        body: { loadedPalletsCount: 2, actualQuantity: 4, packageQualityConfirmed: true, strappingConfirmed: true }
      });
      assert.equal(loadRes.status, 200);
      assert.equal(loadRes.data.status, "WAREHOUSE_LOADED");

      try {
        const blocked = await apiRequest(`/api/orders/${bypassOrderId}/dispatch`, {
          method: "PATCH", token: transportToken, body: {}
        });
        assert.equal(blocked.status, 403, "Direct dispatch must be blocked while bypass is disabled");

        const enabled = await apiRequest("/api/system-settings", {
          method: "PATCH", token: adminToken, body: { warehouseBypassEnabled: true }
        });
        assert.equal(enabled.status, 200);

        const allowed = await apiRequest(`/api/orders/${bypassOrderId}/dispatch`, {
          method: "PATCH", token: transportToken, body: {}
        });
        assert.equal(allowed.status, 200, "Direct dispatch must succeed once SYSTEM_ADMIN enables bypass");
      } finally {
        await apiRequest("/api/system-settings", {
          method: "PATCH", token: adminToken, body: { warehouseBypassEnabled: false }
        });
      }
    });
  });
  describe("Email settings boolean validation", () => {
    it("rejects non-boolean email settings values instead of coercing them", async () => {
      for (const field of ["isEnabled", "allowPasswordReset", "allowNotifications", "smtpSecure"]) {
        const res = await apiRequest("/api/system/email-settings", {
          method: "PUT",
          token: managerToken,
          body: { [field]: "false" }
        });
        assert.equal(res.status, 400, `${field} must reject the string "false"`);
      }
    });
  });
  describe("Login shortcut flag validation", () => {
    it("does not treat string shortcut flags as sandbox quick-login and keeps mustChangePassword", async () => {
      const username = `shortcut_flag_${Date.now()}`;
      const createUser = await apiRequest("/api/users", {
        method: "POST",
        token: adminToken,
        body: {
          username,
          fullName: "کاربر آزمون پرچم میانبر",
          phoneNumber: "09121110055",
          role: "SALES_MANAGER"
        }
      });
      assert.equal(createUser.status, 201);
      assert.equal(createUser.data.mustChangePassword, true);
      const tempPassword = createUser.data.tempPassword;
      assert.ok(tempPassword);

      const loginRes = await apiRequest("/api/auth/login-password", {
        method: "POST",
        headers: { "X-Forwarded-For": "198.51.100.23" },
        body: { loginKey: username, password: tempPassword, isQuickLogin: "false" }
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.data.mustChangePassword, true, "String shortcut flag must not bypass mustChangePassword");
    });
  });
  describe("Entity boolean flags validation", () => {
    it("rejects string isEnabled/isExportAgent values on update routes instead of coercing them", async () => {
      const prod = await apiRequest("/api/products/prod-1", {
        method: "PUT",
        token: managerToken,
        body: {
          name: "سفال سقف طبرستان (طرح کلاسیک)",
          category: "سفال",
          pricePerUnit: 100000,
          unit: "متر مربع",
          isEnabled: "false"
        }
      });
      assert.equal(prod.status, 400, "product isEnabled string must be rejected");

      const agent = await apiRequest("/api/agents/ag-3", {
        method: "PUT",
        token: managerToken,
        body: { fullName: "نماینده آزمون", agentCode: "AG-2019", phoneNumber: "09120000003", isEnabled: "false" }
      });
      assert.equal(agent.status, 400, "agent isEnabled string must be rejected");

      const agentExp = await apiRequest("/api/agents/ag-3", {
        method: "PUT",
        token: managerToken,
        body: { fullName: "نماینده آزمون", agentCode: "AG-2019", phoneNumber: "09120000003", isExportAgent: "false" }
      });
      assert.equal(agentExp.status, 400, "agent isExportAgent string must be rejected");

      const sc = await apiRequest("/api/shipping-companies/sc-1", {
        method: "PUT",
        token: managerToken,
        body: { name: "باربری آزمون", code: "SC-1", phoneNumber: "09120000004", isEnabled: "false" }
      });
      assert.equal(sc.status, 400, "shipping company isEnabled string must be rejected");

      const createDriver = await apiRequest("/api/permanent-drivers", {
        method: "POST",
        token: managerToken,
        body: { driverName: "راننده آزمون پرچم", driverPhone: "09121110054", licensePlate: "۱۲ب۳۴۵ ایران ۹۹" }
      });
      assert.equal(createDriver.status, 201);
      const driver = await apiRequest(`/api/permanent-drivers/${createDriver.data.id}`, {
        method: "PUT",
        token: managerToken,
        body: { driverName: "راننده آزمون پرچم", driverPhone: "09121110054", licensePlate: "۱۲ب۳۴۵ ایران ۹۹", isEnabled: "false" }
      });
      assert.equal(driver.status, 400, "driver isEnabled string must be rejected");

      const usr = await apiRequest("/api/users/usr-1", {
        method: "PUT",
        token: adminToken,
        body: { isEnabled: "false" }
      });
      assert.equal(usr.status, 400, "user isEnabled string must be rejected");
    });
  });
  describe("POST /api/orders agentCode validation for managers", () => {
    it("rejects an unknown agentCode while allowing AG-0000 and an existing agent code", async () => {
      const baseOrder = {
        customerName: "خریدار آزمون کد نماینده",
        phoneNumber: "09121110081",
        destinationCity: "تهران",
        exactAddress: "خیابان آزمون نماینده، پلاک ۸",
        productId: "prod-1",
        productName: "سفال سقف طبرستان (طرح کلاسیک)",
        quantity: 2,
        unit: "متر مربع"
      };

      const badAgent = await apiRequest("/api/orders", {
        method: "POST",
        token: managerToken,
        body: { ...baseOrder, agentCode: "AG-NOPE-999" }
      });
      assert.equal(badAgent.status, 400, "Unknown agentCode must be rejected");

      const unassigned = await apiRequest("/api/orders", {
        method: "POST",
        token: managerToken,
        body: baseOrder
      });
      assert.equal(unassigned.status, 201, "Missing agentCode must fall back to AG-0000");
      const unassignedOrder = await apiRequest(`/api/orders/${unassigned.data.id}`, { token: managerToken });
      assert.equal(unassignedOrder.status, 200);
      assert.equal(unassignedOrder.data.agentCode, "AG-0000");

      const validAgent = await apiRequest("/api/orders", {
        method: "POST",
        token: managerToken,
        body: { ...baseOrder, customerName: "خریدار آزمون نماینده معتبر", agentCode: "AG-9081" }
      });
      assert.equal(validAgent.status, 201, "Existing agentCode must be accepted");
      const validOrder = await apiRequest(`/api/orders/${validAgent.data.id}`, { token: managerToken });
      assert.equal(validOrder.status, 200);
      assert.equal(validOrder.data.agentCode, "AG-9081");
    });
  });

    describe("PATCH /api/agents/:id/toggle keeps linked app_user isEnabled in sync", () => {
      it("disables and re-enables the linked representative account with the agent", async () => {
        const createAgent = await apiRequest("/api/agents", {
          method: "POST",
          token: managerToken,
          body: { id: "ag-tgl-t1", fullName: "نماینده آزمون تغییر وضعیت", agentCode: "AG-TGL-T1", phoneNumber: "09121230021" }
        });
        assert.equal(createAgent.status, 201);

        const usersBefore = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersBefore.status, 200);
        const linkedUser = (usersBefore.data as any[]).find((u: any) => u.agentCode === "AG-TGL-T1");
        assert.ok(linkedUser, "Agent creation must auto-create a linked app_user");
        assert.equal(linkedUser.isEnabled, true, "Linked user must start enabled");

        const toggleOff = await apiRequest("/api/agents/ag-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOff.status, 200);

        const usersAfterOff = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfterOff.status, 200);
        const userAfterOff = (usersAfterOff.data as any[]).find((u: any) => u.id === linkedUser.id);
        assert.ok(userAfterOff, "Linked user must still exist after disabling the agent");
        assert.equal(userAfterOff.isEnabled, false, "Disabling the agent must disable the linked app_user");

        const toggleOn = await apiRequest("/api/agents/ag-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOn.status, 200);

        const usersAfterOn = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfterOn.status, 200);
        const userAfterOn = (usersAfterOn.data as any[]).find((u: any) => u.id === linkedUser.id);
        assert.equal(userAfterOn.isEnabled, true, "Re-enabling the agent must re-enable the linked app_user");
      });
    });

    describe("PATCH /api/shipping-companies/:id/toggle keeps linked app_user isEnabled in sync", () => {
      it("disables and re-enables the linked shipping company account with the company", async () => {
        const createSc = await apiRequest("/api/shipping-companies", {
          method: "POST",
          token: managerToken,
          body: { id: "sc-tgl-t1", name: "باربری آزمون تغییر وضعیت", code: "SCTGLT1", phoneNumber: "09121230022" }
        });
        assert.equal(createSc.status, 201);

        const usersBefore = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersBefore.status, 200);
        const linkedUser = (usersBefore.data as any[]).find((u: any) => u.shippingCompanyId === "sc-tgl-t1");
        assert.ok(linkedUser, "Shipping company creation must auto-create a linked app_user");
        assert.equal(linkedUser.isEnabled, true, "Linked user must start enabled");

        const toggleOff = await apiRequest("/api/shipping-companies/sc-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOff.status, 200);

        const usersAfterOff = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfterOff.status, 200);
        const userAfterOff = (usersAfterOff.data as any[]).find((u: any) => u.id === linkedUser.id);
        assert.ok(userAfterOff, "Linked user must still exist after disabling the company");
        assert.equal(userAfterOff.isEnabled, false, "Disabling the company must disable the linked app_user");

        const toggleOn = await apiRequest("/api/shipping-companies/sc-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOn.status, 200);

        const usersAfterOn = await apiRequest("/api/users", { token: managerToken });
        assert.equal(usersAfterOn.status, 200);
        const userAfterOn = (usersAfterOn.data as any[]).find((u: any) => u.id === linkedUser.id);
        assert.equal(userAfterOn.isEnabled, true, "Re-enabling the company must re-enable the linked app_user");
      });
    });

    describe("POST /api/orders rejects orders assigned to a disabled agent", () => {
      it("rejects a manager order assigned to a disabled agent and accepts it after re-enabling", async () => {
        const baseOrder = {
          customerName: "خریدار آزمون نماینده غیرفعال",
          phoneNumber: "09121110091",
          destinationCity: "ساری",
          exactAddress: "خیابان آزمون نماینده غیرفعال، پلاک ۲",
          productId: "prod-1",
          productName: "سفال سقف طبرستان (طرح کلاسیک)",
          quantity: 3,
          unit: "متر مربع"
        };

        const createAgent = await apiRequest("/api/agents", {
          method: "POST",
          token: managerToken,
          body: { id: "ag-ord-tgl-t1", fullName: "نماینده آزمون سفارش غیرفعال", agentCode: "AG-ORD-TGL-T1", phoneNumber: "09121230023" }
        });
        assert.equal(createAgent.status, 201);

        const enabledAccept = await apiRequest("/api/orders", { method: "POST", token: managerToken, body: Object.assign({}, baseOrder, { agentCode: "AG-ORD-TGL-T1" }) });
        assert.equal(enabledAccept.status, 201, "Orders for an enabled agent must be accepted");

        const toggleOff = await apiRequest("/api/agents/ag-ord-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOff.status, 200);

        const disabledReject = await apiRequest("/api/orders", { method: "POST", token: managerToken, body: Object.assign({}, baseOrder, { customerName: "خریدار آزمون نماینده غیرفعال ۲", agentCode: "AG-ORD-TGL-T1" }) });
        assert.equal(disabledReject.status, 400, "Orders for a disabled agent must be rejected");

        const toggleOn = await apiRequest("/api/agents/ag-ord-tgl-t1/toggle", { method: "PATCH", token: managerToken, body: {} });
        assert.equal(toggleOn.status, 200);

        const reEnabledAccept = await apiRequest("/api/orders", { method: "POST", token: managerToken, body: Object.assign({}, baseOrder, { customerName: "خریدار آزمون نماینده غیرفعال ۳", agentCode: "AG-ORD-TGL-T1" }) });
        assert.equal(reEnabledAccept.status, 201, "Orders for a re-enabled agent must be accepted again");
      });
    });
  });
});

