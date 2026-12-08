import type { Request } from "express";

export type Pagination = { page: number; limit: number; skip: number };

export const getPagination = (req: Request): Pagination => {
  const pageValue = Number(req.query.page ?? 1);
  const limitValue = Number(req.query.limit ?? 20);
  const page = Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const safePage = Number.isInteger(page) ? Math.min(page, 1_000_000) : 1;
  const limit = Number.isInteger(limitValue) && limitValue > 0 ? Math.min(limitValue, 100) : 20;
  return { page: safePage, limit, skip: (safePage - 1) * limit };
};

export const paginationMeta = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});
