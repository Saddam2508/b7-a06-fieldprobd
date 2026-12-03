
import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { paymentController } from "./payment.controller";

const router = Router();

// Stripe Webhook
router.post("/webhook", paymentController.handleWebhook);

// Customer: Create Booking Checkout Session
router.post(
  "/checkout/:bookingId",
  auth(Role.CUSTOMER),
  paymentController.createBookingCheckoutSession,
);

// Customer: Verify Stripe Checkout Session
router.get(
  "/verify-session",
  auth(Role.CUSTOMER),
  paymentController.verifyBookingCheckoutSession,
);

// Get Payments (Role-based filtering in Service)
router.get(
  "/",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  paymentController.getAllPayments,
);

// Get Payment by Booking
router.get(
  "/booking/:bookingId",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  paymentController.getPaymentByBooking,
);

// Get Single Payment
router.get(
  "/:id",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  paymentController.getSinglePayment,
);

export const paymentRoutes = router;
