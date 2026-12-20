import type { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { customerPanelService } from "./customerPanel.service";

const getDashboardStats = catchAsync(async (req: Request, res: Response) => {
  const stats = await customerPanelService.getCustomerDashboardStats(req.user!.id);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Customer dashboard statistics fetched successfully",
    data: { stats },
  });
});

export const customerPanelController = { getDashboardStats };
