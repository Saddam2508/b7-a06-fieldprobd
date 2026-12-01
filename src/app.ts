import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import type { Application, Request, Response } from "express";

import config from "./config";
import { globalErrorHandler } from "./middlewares/globalErrorHandler";
import { notFound } from "./middlewares/notFound";
import { userRoutes } from "./modules/user/user.route";
import { authRoutes } from "./modules/auth/auth.routes";
import { serviceRoutes } from "./modules/service/service.route";
import { serviceCategoryRoutes } from "./modules/service-category/serviceCategory.route";
import { profileRoutes } from "./modules/profile/profile.route";
import { technicianRoutes } from "./modules/technician/technician.route";
import { availabilityRoutes } from "./modules/availability/availability.route";
import { bookingRoutes } from "./modules/booking/booking.route";
import { paymentRoutes } from "./modules/payment/payment.route";
import { reviewRoutes } from "./modules/review/review.route";
import { adminRoutes } from "./modules/admin/admin.route";

const app: Application = express();

app.use(
  cors({
    origin: config.app_url || "http://localhost:3000",
    credentials: true,
  }),
);

//stripe middleware
app.use("/api/payments/webhook", express.raw({ type: "application/json" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get("/", (req: Request, res: Response) => {
  res.send("Hello, World!");
});

// app.post()
app.use("/api/auth", userRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/profiles", profileRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/categories", serviceCategoryRoutes);
app.use("/api/technicians", technicianRoutes);
app.use("/api", availabilityRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/admin", adminRoutes);
app.use(notFound);

app.use(globalErrorHandler);

export default app;
