import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { Prisma } from "../../generated/prisma/client";
import { isProduction } from "../config";

export const globalErrorHandler = (
  err: any,
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  console.error("Request error:", err);

  let statusCode: number = httpStatus.INTERNAL_SERVER_ERROR;
  let errorMessage = err.message || "Internal Server Error";
  let errorName = err.name || "Error";

  if (err instanceof Prisma.PrismaClientValidationError) {
    statusCode = httpStatus.BAD_REQUEST;
    errorMessage = "You have provided incorrect field type or missing fields";
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      statusCode = httpStatus.CONFLICT;
      errorMessage = "A record with these details already exists";
    } else if (err.code === "P2003") {
      statusCode = httpStatus.BAD_REQUEST;
      errorMessage = "A referenced record is invalid";
    } else if (err.code === "P2025") {
      statusCode = httpStatus.NOT_FOUND;
      errorMessage = "Requested record was not found";
    } else if (["P1000", "P1001", "P1002", "P1017"].includes(err.code)) {
      statusCode = httpStatus.SERVICE_UNAVAILABLE;
      errorMessage = "Database service is temporarily unavailable";
    }
  } else if (err instanceof Prisma.PrismaClientInitializationError) {
    statusCode = httpStatus.SERVICE_UNAVAILABLE;
    errorMessage = "Database service is temporarily unavailable";
  } else if (err instanceof Prisma.PrismaClientUnknownRequestError) {
    errorMessage = "Error occurred during query execution";
  }

  const explicitStatusCode =
    typeof err.statusCode === "number"
      ? err.statusCode
      : typeof err.status === "number" && err.status >= 400 && err.status < 600
        ? err.status
        : undefined;

  statusCode = explicitStatusCode || statusCode;
  if (isProduction && statusCode >= 500) {
    errorMessage = "Internal Server Error";
    errorName = "InternalServerError";
  }

  const response: Record<string, unknown> = {
    success: false,
    statusCode,
    name: errorName,
    message: errorMessage,
  };
  if (!isProduction && Array.isArray(err.details)) response.details = err.details;

  res.status(statusCode).json(response);
};
