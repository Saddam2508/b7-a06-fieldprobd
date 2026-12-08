import { prisma } from "../../lib/prisma";
import { TCreateProfile, TUpdateProfile } from "./profile.interface";
import { Role } from "../../../generated/prisma/enums";

const createNotFoundError = () =>
  Object.assign(new Error("Profile not found"), { statusCode: 404 });

const createProfileIntoDB = async (userId: string, payload: TCreateProfile) => {
  const existing = await prisma.profile.findUnique({ where: { userId } });

  if (existing) {
    throw new Error("Profile already exists for this user");
  }

  const profile = await prisma.profile.create({
    data: {
      userId,
      ...payload,
    },
  });

  return profile;
};

const getAllProfilesFromDB = async (page = 1, limit = 20) => {
  const [profiles, total] = await Promise.all([prisma.profile.findMany({
    skip: (page - 1) * limit,
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  }), prisma.profile.count()]);
  return { profiles, page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getSingleProfileFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  const profile = await prisma.profile.findUnique({
    where: {
      id,
      ...(role !== Role.ADMIN && { userId }),
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!profile) {
    throw createNotFoundError();
  }

  return profile;
};

const getProfileByUserIdFromDB = async (userId: string) => {
  const profile = await prisma.profile.findUnique({
    where: { userId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!profile) {
    throw new Error("Profile not found");
  }

  return profile;
};

const updateProfileInDB = async (
  id: string,
  payload: TUpdateProfile,
  userId: string,
  role: Role,
) => {
  const updatedProfile = await prisma.$transaction(async (tx) => {
    const where = {
      id,
      ...(role !== Role.ADMIN && { userId }),
    };
    const result = await tx.profile.updateMany({ where, data: payload });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    return tx.profile.findUniqueOrThrow({
      where: { id },
    });
  });

  return updatedProfile;
};

const deleteProfileFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  if (role !== Role.ADMIN) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const deletedProfile = await prisma.$transaction(async (tx) => {
    const profile = await tx.profile.findUnique({ where: { id } });

    if (!profile) {
      throw createNotFoundError();
    }

    return tx.profile.delete({ where: { id: profile.id } });
  });

  return deletedProfile;
};

export const profileService = {
  createProfileIntoDB,
  getAllProfilesFromDB,
  getSingleProfileFromDB,
  getProfileByUserIdFromDB,
  updateProfileInDB,
  deleteProfileFromDB,
};
