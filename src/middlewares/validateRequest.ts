import type { RequestHandler } from "express";
import type { ZodType } from "zod";

type RequestSchemas = Partial<{
  body: ZodType;
  params: ZodType;
  query: ZodType;
}>;

export const validateRequest = (schemas: RequestSchemas): RequestHandler =>
  (req, _res, next) => {
    for (const key of ["params", "query", "body"] as const) {
      const schema = schemas[key];
      if (!schema) continue;
      const parsed = schema.safeParse(req[key]);
      if (!parsed.success) {
        next(Object.assign(new Error("Request validation failed"), {
          statusCode: 400,
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
        }));
        return;
      }
      if (key === "body") req.body = parsed.data;
    }
    next();
  };
