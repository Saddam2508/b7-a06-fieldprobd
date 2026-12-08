import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { availabilityController } from "./availability.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { availabilitySchema, availabilityUpdateSchema, idParamsSchema, technicianIdParamsSchema } from "../../validation/schemas";

const router = Router({ mergeParams: true });

router.post(
  "/technicians/:technicianId/availability",
  auth(Role.TECHNICIAN),
  validateRequest({ params: technicianIdParamsSchema }),
  validateRequest({ body: availabilitySchema }),
  availabilityController.createAvailability,
);

router.get(
  "/technicians/:technicianId/availability",
  validateRequest({ params: technicianIdParamsSchema }),
  availabilityController.getAvailabilityForTechnician,
);

router.patch(
  "/availability/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  validateRequest({ body: availabilityUpdateSchema }),
  availabilityController.updateAvailability,
);

router.delete(
  "/availability/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  availabilityController.deleteAvailability,
);

export const availabilityRoutes = router;
