import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { reviewController } from "./review.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamsSchema, reviewListQuerySchema, reviewCreateSchema, reviewUpdateSchema } from "../../validation/schemas";

const router = Router();

router.post("/", auth(Role.CUSTOMER), validateRequest({ body: reviewCreateSchema }), reviewController.createReview);

router.get("/", validateRequest({ query: reviewListQuerySchema }), reviewController.getAllReviews);

router.get("/mine", auth(Role.CUSTOMER), reviewController.getMyReviews);

router.get("/:id", validateRequest({ params: idParamsSchema }), reviewController.getSingleReview);

router.patch(
  "/:id",
  auth(Role.CUSTOMER, Role.ADMIN),
  validateRequest({ params: idParamsSchema, body: reviewUpdateSchema }),
  reviewController.updateReview,
);

router.delete(
  "/:id",
  auth(Role.CUSTOMER, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  reviewController.deleteReview,
);

export const reviewRoutes = router;
