
import { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { paymentService } from "./payment.service";
import { Role } from "../../../generated/prisma/enums";
import { getPagination } from "../../utils/pagination";

// Create Stripe Checkout Session for a Booking
const createBookingCheckoutSession = catchAsync(
  async (req: Request, res: Response) => {
    const { bookingId } = req.params;
    const userId = req.user?.id;

    if (!userId) {
      throw new Error("User authentication required");
    }

    if (typeof bookingId !== "string" || !bookingId.trim()) {
      throw new Error("Valid booking ID is required");
    }
    const result = await paymentService.createBookingCheckoutSession(
      bookingId,
      userId,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.CREATED,
      message: "Checkout session created successfully",
      data: result,
    });
  },
);

// Verify Stripe Checkout Session
const verifyBookingCheckoutSession = catchAsync(
  async (req: Request, res: Response) => {
    const sessionId = req.query.session_id;
    const userId = req.user?.id;

    if (!userId) {
      throw new Error("User authentication required");
    }

    if (typeof sessionId !== "string" || !sessionId.trim()) {
      throw new Error("Valid Stripe session ID is required");
    }

    const result = await paymentService.verifyBookingCheckoutSession(
      sessionId,
      userId,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: result.message ?? "Payment verification completed",
      data: result,
    });
  },
);

const cancelBookingCheckoutSession = catchAsync(async (req: Request, res: Response) => {
  const result = await paymentService.cancelBookingCheckoutSession(req.body.session_id, req.user!.id);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: result,
  });
});

// Stripe Webhook
const handleWebhook = catchAsync(
  async (req: Request, res: Response) => {
 
    const signature = req.headers["stripe-signature"];

    if (!signature || Array.isArray(signature)) {
      throw Object.assign(new Error("Invalid Stripe webhook signature"), { statusCode: 400 });
    }

    if (!Buffer.isBuffer(req.body)) {
      throw new Error(
        "Webhook body must be a raw Buffer. Check Express middleware configuration.",
      );
    }

    await paymentService.handleWebhook(req.body, signature);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Webhook processed successfully",
      data: null,
    });
  },
);

// Get All Payments
const getAllPayments = catchAsync(
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    const role = req.user?.role as Role;

    if (!userId || !role) {
      throw new Error("User authentication required");
    }

    const { page, limit } = getPagination(req);
    const result = await paymentService.getAllPaymentsFromDB(
      userId,
      role,
      page,
      limit,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Payments fetched successfully",
      data: { payments: result.payments, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

// Get Single Payment
const getSinglePayment = catchAsync(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const userId = req.user?.id;
    const role = req.user?.role as Role;

    if (!userId || !role) {
      throw new Error("User authentication required");
    }

    if (typeof id !== "string" || !id.trim()) {
      throw new Error("Valid payment ID is required");
    }

    const payment = await paymentService.getSinglePaymentFromDB(
      id,
      userId,
      role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Payment fetched successfully",
      data: { payment },
    });
  },
);

// Get Payment by Booking
const getPaymentByBooking = catchAsync(
  async (req: Request, res: Response) => {
    const { bookingId } = req.params;
    const userId = req.user?.id;
    const role = req.user?.role as Role;

    if (!userId || !role) {
      throw new Error("User authentication required");
    }

    if (typeof bookingId !== "string" || !bookingId.trim()) {
      throw new Error("Valid booking ID is required");
    }

    const payment = await paymentService.getPaymentByBookingFromDB(
      bookingId,
      userId,
      role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Payment fetched successfully",
      data: { payment },
    });
  },
);

export const paymentController = {
  createBookingCheckoutSession,
  verifyBookingCheckoutSession,
  cancelBookingCheckoutSession,
  handleWebhook,
  getAllPayments,
  getSinglePayment,
  getPaymentByBooking,
};
