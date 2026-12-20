import assert from "node:assert/strict";
import test, { after } from "node:test";
import { PaymentStatus } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { stripe } from "../src/lib/stripe";
import { transporter } from "../src/lib/mailer";
import { paymentService } from "../src/modules/payment/payment.service";
import { createPaymentVoucherPdf } from "../src/modules/payment/payment-voucher.service";
import { sendPaymentVoucherEmail } from "../src/modules/payment/payment-email.service";
import { deliverPaymentVoucher, retryFailedPaymentVouchers } from "../src/modules/payment/payment-voucher-delivery.service";
import { writeAuditLog } from "../src/modules/admin/auditLog.service";
import { overrideMethod } from "./test-mocks";
import config from "../src/config";

after(async () => { await prisma.$disconnect(); });

const mockMethod = overrideMethod;

const voucherData = {
  paymentId: "payment-12345678", customerName: "Test Customer",
  customerEmail: "customer@example.com", bookingId: "booking-1",
  serviceName: "Plumbing", amount: 1500, currency: "bdt",
  paymentMethod: "STRIPE", transactionId: "pi_test_123", paidAt: new Date("2026-01-01T12:00:00Z"),
};

test("Stripe rejects an invalid webhook signature before processing events", async () => {
  await assert.rejects(paymentService.handleWebhook(Buffer.from("{}"), "invalid"), {
    statusCode: 400,
    message: "Invalid Stripe webhook signature",
  });
});

test("duplicate Stripe webhook event IDs are treated idempotently", async (t) => {
  const payload = JSON.stringify({
    id: "evt_duplicate", object: "event", api_version: "2025-01-27.acacia",
    created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1,
    request: null, type: "customer.updated", data: { object: {} },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: config.stripe_webhook_secret,
  });
  mockMethod(t, prisma as any, "$transaction", async (callback: any) => callback({
    paymentWebhookEvent: { create: async () => { throw Object.assign(new Error("duplicate"), { code: "P2002" }); } },
  }));
  mockMethod(t, prisma.paymentWebhookEvent, "findUnique", async () => ({ id: "webhook-row" }));
  const result = await paymentService.handleWebhook(Buffer.from(payload), signature);
  assert.deepEqual(result, { received: true, duplicate: true });
});

test("successful Stripe event synchronizes pending payment to PAID", async (t) => {
  const event = {
    id: "evt_paid", type: "checkout.session.completed", livemode: false,
    data: { object: {
      id: "cs_test_1", mode: "payment", payment_status: "paid", amount_total: 150000,
      currency: "bdt", customer: "cus_1", payment_intent: "pi_paid_1",
      metadata: { paymentId: "payment-1", bookingId: "booking-1", userId: "user-1" },
    } },
  } as any;
  const payment = {
    id: "payment-1", bookingId: "booking-1", stripeSessionId: "cs_test_1",
    stripeCustomerId: "cus_1", amount: 1500, currency: "bdt", status: PaymentStatus.PENDING,
  };
  let updateArgs: any;
  mockMethod(t, (stripe as any).webhooks, "constructEvent", () => event);
  mockMethod(t, prisma as any, "$transaction", async (callback: any) => callback({
    paymentWebhookEvent: { create: async () => ({ id: "event-row" }) },
    payment: {
      findFirst: async () => payment,
      update: async (args: any) => { updateArgs = args; return { ...payment, ...args.data }; },
    },
    auditLog: { create: async () => ({ id: "audit" }) },
  }));
  // Voucher delivery is a separate side effect; its failure must not undo payment status.
  mockMethod(t, prisma.payment, "findUnique", async () => null);
  const result = await paymentService.handleWebhook(Buffer.from("{}"), "valid-test-signature");
  assert.equal(updateArgs.where.id, "payment-1");
  assert.equal(updateArgs.data.status, PaymentStatus.PAID);
  assert.equal(updateArgs.data.transactionId, "pi_paid_1");
  assert.equal(result.received, true);
  assert.equal(payment.status, PaymentStatus.PENDING); // input fixture is not mutated
});

test("Stripe return verification stays pending until the webhook updates the database", async (t) => {
  const session = {
    id: "cs_pending", mode: "payment", payment_status: "paid", status: "complete",
    amount_total: 150000, currency: "bdt", customer: "cus_1",
    metadata: { paymentId: "payment-pending", bookingId: "booking-1", userId: "user-1" },
  } as any;
  mockMethod(t, stripe.checkout.sessions, "retrieve", async () => session);
  mockMethod(t, prisma.payment, "findFirst", async () => ({
    id: "payment-pending", bookingId: "booking-1", stripeSessionId: session.id,
    stripeCustomerId: "cus_1", amount: 1500, currency: "bdt", status: PaymentStatus.PENDING,
  }));
  const result = await paymentService.verifyBookingCheckoutSession(session.id, "user-1");
  assert.equal(result.verified, false);
  assert.equal(result.status, PaymentStatus.PENDING);
  assert.equal(result.state, "PENDING");
});

test("checkout cancellation expires an unpaid Stripe session before marking payment cancelled", async (t) => {
  const session = {
    id: "cs_cancel", mode: "payment", payment_status: "unpaid", status: "open",
    amount_total: 150000, currency: "bdt", customer: "cus_1",
    metadata: { paymentId: "payment-cancel", bookingId: "booking-1", userId: "user-1" },
  } as any;
  let expired = false;
  let update: any;
  mockMethod(t, stripe.checkout.sessions, "retrieve", async () => session);
  mockMethod(t, stripe.checkout.sessions, "expire", async () => { expired = true; return { ...session, status: "expired" } as any; });
  mockMethod(t, prisma.payment, "findFirst", async () => ({
    id: "payment-cancel", bookingId: "booking-1", stripeSessionId: session.id,
    stripeCustomerId: "cus_1", amount: 1500, currency: "bdt", status: PaymentStatus.PENDING,
  }));
  mockMethod(t, prisma.payment, "updateMany", async (args: any) => { update = args; return { count: 1 }; });
  const result = await paymentService.cancelBookingCheckoutSession(session.id, "user-1");
  assert.equal(expired, true);
  assert.equal(update.data.status, PaymentStatus.CANCELLED);
  assert.equal(result.state, PaymentStatus.CANCELLED);
});

test("checkout cancellation never expires or cancels a Stripe-paid session awaiting webhook", async (t) => {
  const session = {
    id: "cs_paid_waiting", mode: "payment", payment_status: "paid", status: "complete",
    amount_total: 150000, currency: "bdt", customer: "cus_1",
    metadata: { paymentId: "payment-waiting", bookingId: "booking-1", userId: "user-1" },
  } as any;
  let expired = false;
  mockMethod(t, stripe.checkout.sessions, "retrieve", async () => session);
  mockMethod(t, stripe.checkout.sessions, "expire", async () => { expired = true; return session; });
  mockMethod(t, prisma.payment, "findFirst", async () => ({
    id: "payment-waiting", bookingId: "booking-1", stripeSessionId: session.id,
    stripeCustomerId: "cus_1", amount: 1500, currency: "bdt", status: PaymentStatus.PENDING,
  }));
  const result = await paymentService.cancelBookingCheckoutSession(session.id, "user-1");
  assert.equal(expired, false);
  assert.equal(result.verified, false);
  assert.equal(result.state, "PENDING");
});

test("voucher PDF generation emits a PDF document", async () => {
  const pdf = await createPaymentVoucherPdf(voucherData);
  assert.ok(pdf.byteLength > 500);
  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
});

test("voucher email includes a generated PDF attachment", async (t) => {
  let sentOptions: any;
  mockMethod(t, transporter as any, "sendMail", async (options: any) => {
    sentOptions = options;
    return { accepted: [voucherData.customerEmail] };
  });
  await sendPaymentVoucherEmail(voucherData);
  assert.equal(sentOptions.to, voucherData.customerEmail);
  assert.equal(sentOptions.attachments[0].contentType, "application/pdf");
  assert.match(sentOptions.attachments[0].filename, /payment-12345678/);
  assert.equal(sentOptions.attachments[0].content.subarray(0, 5).toString("ascii"), "%PDF-");
});

test("email failure marks voucher delivery failed without changing paid payment", async (t) => {
  const paidPayment = {
    id: "payment-1", bookingId: "booking-1", status: PaymentStatus.PAID,
    transactionId: "pi_test", currency: "bdt", method: "STRIPE", amount: 1500,
    paidAt: new Date(),
    booking: {
      customer: { id: "user-1", name: "Test Customer", email: "customer@example.com" },
      service: { title: "Plumbing" },
    },
    paymentVoucherDelivery: null,
  };
  const deliveryUpdates: any[] = [];
  mockMethod(t, prisma.payment, "findUnique", async () => paidPayment);
  mockMethod(t, prisma.paymentVoucherDelivery, "upsert", async () => ({ id: "delivery-1", attempts: 0, status: "PENDING" }));
  mockMethod(t, prisma.paymentVoucherDelivery, "updateMany", async () => ({ count: 1 }));
  mockMethod(t, prisma.paymentVoucherDelivery, "update", async (args: any) => {
    deliveryUpdates.push(args.data);
    return args.data;
  });
  mockMethod(t, transporter as any, "sendMail", async () => { throw new Error("SMTP unavailable"); });

  const result = await deliverPaymentVoucher({ paymentId: "payment-1" });
  assert.equal(result.sent, false);
  assert.equal(deliveryUpdates.at(-1).status, "FAILED");
  assert.match(deliveryUpdates.at(-1).lastError, /SMTP unavailable/);
  assert.equal(paidPayment.status, PaymentStatus.PAID);
});

test("voucher retry scans pending, failed and stale processing deliveries within attempt limit", async (t) => {
  let query: any;
  mockMethod(t, prisma.paymentVoucherDelivery, "findMany", async (args: any) => { query = args; return []; });
  const result = await retryFailedPaymentVouchers();
  assert.equal(result.total, 0);
  assert.deepEqual(query.where.attempts, { lt: 5 });
  assert.equal(query.where.OR.some((item: any) => item.status === "PROCESSING"), true);
  assert.equal(query.where.payment.is.status, PaymentStatus.PAID);
});

test("audit writer stores actor, target, action and only supplied safe metadata", async () => {
  let args: any;
  const tx: any = { auditLog: { create: async (options: any) => { args = options; return { id: "audit-1" }; } } };
  await writeAuditLog(tx, {
    actorId: "admin-1", action: "STATUS_CHANGE", entity: "User", targetId: "user-2",
    metadata: { from: "UNBAN", to: "BAN" },
  });
  assert.deepEqual(args.data, {
    actorId: "admin-1", action: "STATUS_CHANGE", entity: "User", targetId: "user-2",
    metadata: { from: "UNBAN", to: "BAN" },
  });
  assert.equal("password" in args.data.metadata, false);
});
