export type TCreateServiceCategory = {
  name: string;
  description?: string | null;
};

export type TUpdateServiceCategory = {
  name?: string;
  description?: string | null;
};
