import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { technicianPanelController } from "./technicianPanel.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { availabilityListSchema, bookingStatusSchema, idParamsSchema, paginationQuerySchema, technicianProfileSchema } from "../../validation/schemas";
import { z } from "zod";

const router = Router();

router.get("/profile", auth(Role.TECHNICIAN), technicianPanelController.getMyTechnicianProfile);

router.put(
  "/profile",
  auth(Role.TECHNICIAN),
  validateRequest({ body: technicianProfileSchema }),
  technicianPanelController.updateMyTechnicianProfile,
);

router.put(
  "/availability",
  auth(Role.TECHNICIAN),
  validateRequest({ body: z.object({ availability: availabilityListSchema }) }),
  technicianPanelController.updateMyAvailability,
);

router.get(
  "/bookings",
  auth(Role.TECHNICIAN),
  validateRequest({ query: paginationQuerySchema }),
  technicianPanelController.getMyBookings,
);

router.patch(
  "/bookings/:id",
  auth(Role.TECHNICIAN),
  validateRequest({ params: idParamsSchema, body: bookingStatusSchema }),
  technicianPanelController.updateMyBookingStatus,
);

export const technicianPanelRoutes = router;
