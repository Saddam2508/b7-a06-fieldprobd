
import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { paymentController } from "./payment.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamsSchema, paginationQuerySchema, paymentSessionQuerySchema } from "../../validation/schemas";
import { z } from "zod";

const router = Router();

// Stripe Webhook
router.post("/webhook", paymentController.handleWebhook);

// Customer: Create Booking Checkout Session
router.post(
  "/checkout/:bookingId",
  auth(Role.CUSTOMER),
  validateRequest({ params: z.object({ bookingId: z.string().min(1) }) }),
  paymentController.createBookingCheckoutSession,
);

// Customer: Verify Stripe Checkout Session
router.get(
  "/verify-session",
  auth(Role.CUSTOMER),
  validateRequest({ query: paymentSessionQuerySchema }),
  paymentController.verifyBookingCheckoutSession,
);

router.post(
  "/cancel-session",
  auth(Role.CUSTOMER),
  validateRequest({ body: paymentSessionQuerySchema }),
  paymentController.cancelBookingCheckoutSession,
);

// Get Payments (Role-based filtering in Service)
router.get(
  "/",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ query: paginationQuerySchema }),
  paymentController.getAllPayments,
);

// Get Payment by Booking
router.get(
  "/booking/:bookingId",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: z.object({ bookingId: z.string().min(1) }) }),
  paymentController.getPaymentByBooking,
);

// Get Single Payment
router.get(
  "/:id",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  paymentController.getSinglePayment,
);

export const paymentRoutes = router;
