import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { technicianService } from "./technician.service";
import { getPagination } from "../../utils/pagination";

const createTechnicianProfile = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?.id as string;
    const payload = req.body;

    const technicianProfile =
      await technicianService.createTechnicianProfileIntoDB(userId, payload);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.CREATED,
      message: "Technician profile created successfully",
      data: { technicianProfile },
    });
  },
);

const getAllTechnicianProfiles = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { page, limit } = getPagination(req);
    const { search, location, rating, sortBy, sortOrder } = req.query;
    const result = await technicianService.getAllTechnicianProfilesFromDB({
      page,
      limit,
      ...(typeof search === "string" && { search }),
      ...(typeof location === "string" && { location }),
      ...(rating !== undefined && !Number.isNaN(Number(rating)) && { rating: Number(rating) }),
      ...(typeof sortBy === "string" && { sortBy: sortBy as "createdAt" | "avgRating" | "hourlyRate" }),
      ...(typeof sortOrder === "string" && { sortOrder: sortOrder as "asc" | "desc" }),
    });

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Technician profiles fetched successfully",
      data: { technicians: result.technicians, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

const getSingleTechnicianProfile = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;

    const technician = await technicianService.getSingleTechnicianProfileFromDB(
      id as string,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Technician profile fetched successfully",
      data: { technician },
    });
  },
);

const getAvailableSlots = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { serviceId, from, to } = req.query;
  const slots = await technicianService.getAvailableSlotsFromDB(
    id as string,
    serviceId as string,
    typeof from === "string" ? from : undefined,
    typeof to === "string" ? to : undefined,
  );
  sendResponse(res, { success: true, statusCode: httpStatus.OK, message: "Available booking slots fetched", data: { slots } });
});

const updateTechnicianProfile = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const payload = req.body;
    const updatedTechnician =
      await technicianService.updateTechnicianProfileInDB(
        id as string,
        payload,
        req.user!.id,
        req.user!.role,
      );
    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Technician profile updated successfully",
      data: { updatedTechnician },
    });
  },
);

const deleteTechnicianProfile = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;

    const deletedTechnician =
      await technicianService.deleteTechnicianProfileFromDB(
        id as string,
        req.user!.id,
        req.user!.role,
      );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Technician profile deleted successfully",
      data: { deletedTechnician },
    });
  },
);

const getTechnicianDashboardStats = catchAsync(
  async (req: Request, res: Response) => {
    const userId = req.user?.id as string;

    const stats =
      await technicianService.getTechnicianDashboardStatsFromDB(userId);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Technician dashboard statistics fetched successfully",
      data: { stats },
    });
  },
);

export const technicianController = {
  createTechnicianProfile,
  getAllTechnicianProfiles,
  getSingleTechnicianProfile,
  getAvailableSlots,
  updateTechnicianProfile,
  deleteTechnicianProfile,
  getTechnicianDashboardStats,
};
