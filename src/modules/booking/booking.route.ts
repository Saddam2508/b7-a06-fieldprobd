import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { bookingController } from "./booking.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { bookingStatusSchema, createBookingSchema, idParamsSchema, paginationQuerySchema, updateBookingSchema } from "../../validation/schemas";

const router = Router();

router.post("/", auth(Role.CUSTOMER), validateRequest({ body: createBookingSchema }), bookingController.createBooking);

router.get(
  "/",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ query: paginationQuerySchema }),
  bookingController.getAllBookings,
);

router.get(
  "/:id",
  auth(Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  bookingController.getSingleBooking,
);

router.patch(
  "/:id",
  auth(Role.CUSTOMER, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  validateRequest({ body: updateBookingSchema }),
  bookingController.updateBooking,
);

router.patch(
  "/:id/cancel",
  auth(Role.CUSTOMER),
  validateRequest({ params: idParamsSchema }),
  bookingController.cancelBooking,
);

router.patch(
  "/:id/status",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  validateRequest({ body: bookingStatusSchema }),
  bookingController.updateBookingStatus,
);

router.delete(
  "/:id",
  auth(Role.CUSTOMER, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  bookingController.deleteBooking,
);

export const bookingRoutes = router;
