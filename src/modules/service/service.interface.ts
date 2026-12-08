export type TCreateService = {
  categoryId: string;
  title: string;
  description?: string | null;
  price: number;
  duration: number;
};

export type TUpdateService = {
  categoryId?: string;
  title?: string;
  description?: string | null;
  price?: number;
  duration?: number;
};

export type TServiceFilters = {
  type?: string; // category name, e.g. "Plumbing"
  location?: string;
  minRating?: number;
  search?: string;
  page?: number;
  limit?: number;
  sortBy?: "createdAt" | "price" | "rating";
  sortOrder?: "asc" | "desc";
};
