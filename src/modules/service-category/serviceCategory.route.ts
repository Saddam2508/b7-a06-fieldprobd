import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { serviceCategoryController } from "./serviceCategory.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { categorySchema, categoryUpdateSchema, idParamsSchema, paginationQuerySchema } from "../../validation/schemas";

const router = Router();

router.post(
  "/",
  auth(Role.ADMIN),
  validateRequest({ body: categorySchema }),
  serviceCategoryController.createServiceCategory,
);

router.get("/", validateRequest({ query: paginationQuerySchema }), serviceCategoryController.getAllServiceCategories);

router.get("/:id", validateRequest({ params: idParamsSchema }), serviceCategoryController.getSingleServiceCategory);

router.patch(
  "/:id",
  auth(Role.ADMIN),
  validateRequest({ params: idParamsSchema, body: categoryUpdateSchema }),
  serviceCategoryController.updateServiceCategory,
);

router.delete(
  "/:id",
  auth(Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  serviceCategoryController.deleteServiceCategory,
);

export const serviceCategoryRoutes = router;
