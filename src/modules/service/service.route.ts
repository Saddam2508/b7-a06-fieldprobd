import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { serviceController } from "./service.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamsSchema, serviceCreateSchema, serviceFiltersSchema, serviceUpdateSchema } from "../../validation/schemas";

const router = Router();

router.post("/", auth(Role.TECHNICIAN), validateRequest({ body: serviceCreateSchema }), serviceController.createService);

router.get(
  "/my-services",
  auth(Role.TECHNICIAN),
  validateRequest({ query: serviceFiltersSchema }),
  serviceController.getMyServices,
);

router.get("/", validateRequest({ query: serviceFiltersSchema }), serviceController.getAllServices);

router.get("/:id", validateRequest({ params: idParamsSchema }), serviceController.getSingleService);

router.patch(
  "/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  validateRequest({ body: serviceUpdateSchema }),
  serviceController.updateService,
);

router.delete(
  "/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  serviceController.deleteService,
);

export const serviceRoutes = router;
