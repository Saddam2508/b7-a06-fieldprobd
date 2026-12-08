
import bcrypt from "bcryptjs";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { RegisterUserPayload } from "./user.interface";
import { Role } from "../../../generated/prisma/enums";
import { otpService } from "../auth/otp.service";

// ========================================
// REGISTER USER
// ========================================

const registerUserIntoDB = async (payload: RegisterUserPayload) => {
  const {
    name,
    email,
    password,
    profilePhoto,
    role = Role.CUSTOMER,
  } = payload;

  const normalizedEmail = email.trim().toLowerCase();

  // Prevent public ADMIN registration
  if (role !== Role.CUSTOMER && role !== Role.TECHNICIAN) {
    throw new Error("Invalid registration role");
  }

  // Check existing user
  const isUserExist = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (isUserExist) {
    if (!isUserExist.isEmailVerified) {
      throw new Error(
        "This email is already registered but not verified. Please verify your email.",
      );
    }

    throw new Error("User already exists");
  }

  // Hash password
  const hashedPassword = await bcrypt.hash(
    password,
    Number(config.bcrypt_salt_rounds),
  );

  // Create user and related profiles
  const user = await prisma.$transaction(async (tx) => {
    const createdUser = await tx.user.create({
      data: {
        name: name.trim(),
        email: normalizedEmail,
        password: hashedPassword,
        role,
        profile: {
          create: {
            ...(profilePhoto !== undefined && { profilePhoto }),
          },
        },
      },
    });

    // Create technician profile when role is TECHNICIAN
    if (role === Role.TECHNICIAN) {
      await tx.technicianProfile.create({
        data: {
          userId: createdUser.id,
          bio: null,
          skills: [],
          experience: 0,
          hourlyRate: 0,
          location: null,
        },
      });
    }

    return tx.user.findUniqueOrThrow({
      where: {
        id: createdUser.id,
      },
      omit: {
        password: true,
      },
      include: {
        profile: true,
        technicianProfile: true,
      },
    });
  });

  // Send email verification OTP after database transaction
  const otpResponse = await otpService.sendOtp(
    normalizedEmail,
    "EMAIL_VERIFICATION",
  );

  return {
    user,
    otp: otpResponse,
  };
};

// ========================================
// GET MY PROFILE
// ========================================

const getMyProfileFromDB = async (userId: string) => {
  const user = await prisma.user.findUniqueOrThrow({
    where: {
      id: userId,
    },
    omit: {
      password: true,
    },
    include: {
      profile: true,
    },
  });

  return user;
};

// ========================================
// UPDATE MY PROFILE
// ========================================

const updateMyProfileInDB = async (
  userId: string,
  payload: any,
) => {
  const { name, email, profilePhoto, bio } = payload;

  const updatedUser = await prisma.user.update({
    where: {
      id: userId,
    },

    data: {
      name,
      email,
      profile: {
        update: {
          profilePhoto,
          bio,
        },
      },
    },

    omit: {
      password: true,
    },

    include: {
      profile: true,
    },
  });

  return updatedUser;
};

export const userService = {
  registerUserIntoDB,
  getMyProfileFromDB,
  updateMyProfileInDB,
};
