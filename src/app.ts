import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { Router, type Application, type Request, type Response } from "express";

import { allowedOrigins } from "./config";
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
import { technicianPanelRoutes } from "./modules/technician-panel/technicianPanel.route";
import { customerPanelRoutes } from "./modules/customer-panel/customerPanel.route";
import { technicianApplicationRoutes } from "./modules/technician-application/technicianApplication.route";

const app: Application = express();
const apiRouter = Router();

app.set("trust proxy", 1);
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(Object.assign(new Error("Origin is not allowed by CORS"), { statusCode: 403 }));
    },
    credentials: true,
  }),
);

// Keep Stripe's raw body available for signature verification on both prefixes.
app.use(["/api/payments/webhook", "/api/v1/payments/webhook"], express.raw({ type: "application/json" }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(cookieParser());

app.get("/", (req: Request, res: Response) => {
  res.send("Hello, World!");
});

apiRouter.use("/auth", userRoutes);
apiRouter.use("/auth", authRoutes);
apiRouter.use("/profiles", profileRoutes);
apiRouter.use("/services", serviceRoutes);
apiRouter.use("/categories", serviceCategoryRoutes);
apiRouter.use("/technicians", technicianRoutes);
apiRouter.use("/", availabilityRoutes);
apiRouter.use("/bookings", bookingRoutes);
apiRouter.use("/payments", paymentRoutes);
apiRouter.use("/reviews", reviewRoutes);
apiRouter.use("/admin", adminRoutes);
apiRouter.use("/technician-panel", technicianPanelRoutes);
apiRouter.use("/customer-panel", customerPanelRoutes);
apiRouter.use(technicianApplicationRoutes);

// Keep the legacy prefix working while exposing the versioned API.
app.use("/api/v1", apiRouter);
app.use("/api", apiRouter);
app.use(notFound);

app.use(globalErrorHandler);

export default app;
