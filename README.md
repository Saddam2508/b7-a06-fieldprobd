# FieldProBD

A backend API for a home-service booking platform that connects **customers** with **technicians** (plumbing, electrical, cleaning, painting, and more). Customers can browse services, book technicians, pay online, and leave reviews. Technicians manage their profile, availability, and bookings. Admins moderate users and service categories.

Built with **Express**, **TypeScript**, and **Prisma ORM** on **PostgreSQL**.

---

## Tech Stack

- **Runtime:** Node.js + TypeScript (`tsx` for dev, watch mode)
- **Framework:** Express
- **Database:** PostgreSQL
- **ORM:** Prisma
- **Auth:** JWT (access token), `bcryptjs` for password hashing
- **Other:** `cors`, `cookie-parser`, `http-status`

---

## Project Structure

```
src/
├── app.ts                     # Express app setup, route mounting
├── server.ts                  # Server bootstrap
├── config/                    # Environment config
├── lib/
│   └── prisma.ts              # Prisma client singleton
├── middlewares/
│   ├── auth.ts                 # JWT verification + role-based guard
│   ├── globalErrorHandler.ts   # Centralized error handling (Prisma-aware)
│   └── notFound.ts
├── utils/
│   ├── catchAsync.ts
│   ├── jwt.ts
│   └── sendResponse.ts
└── modules/
    ├── user/                   # User registration, own profile
    ├── auth/                   # Login, /me
    ├── profile/                 # Profile CRUD
    ├── technician/               # TechnicianProfile CRUD (admin/public)
    ├── technician-panel/         # Technician self-service (profile/availability/bookings)
    ├── availability/             # Availability slots (nested under technicians)
    ├── service-category/         # Service categories
    ├── service/                  # Services offered by technicians
    ├── booking/                  # Bookings between customers & technicians
    ├── payment/                  # Payment records (Stripe / SSLCommerz)
    ├── review/                   # Customer reviews for technicians
    └── admin/                    # Admin: user & booking moderation

prisma/
├── schema.prisma
├── enum.prisma
├── user.prisma
├── profile.prisma
├── technician.prisma
├── service.prisma
├── booking.prisma
├── payment.prisma
└── review.prisma
```

Each module follows the same pattern: `*.interface.ts` (types) → `*.service.ts` (Prisma queries) → `*.controller.ts` (request/response) → `*.route.ts` (Express router).

---

## Database Schema (overview)

| Model               | Purpose                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `User`              | Account info, hashed password, `role` (`CUSTOMER` / `TECHNICIAN` / `ADMIN`), `activeStatus` (`BAN` / `UNBAN`)              |
| `Profile`           | Optional bio/photo, 1-1 with `User`                                                                                        |
| `TechnicianProfile` | Skills, experience, hourly rate, location, average rating — 1-1 with `User`                                                |
| `Availability`      | Weekly time slots per technician                                                                                           |
| `ServiceCategory`   | Service types (Plumbing, Electrical, etc.)                                                                                 |
| `Service`           | A specific service offered by a technician, under a category                                                               |
| `Booking`           | A customer's booking of a technician for a service, with a status lifecycle                                                |
| `Payment`           | Payment record tied to a booking (`method`: `STRIPE` / `SSLCOMMERZ`, `status`: `PENDING` / `PAID` / `FAILED` / `REFUNDED`) |
| `Review`            | Customer's rating + comment for a technician, tied to a completed booking                                                  |

**Booking status flow:** `PENDING → ACCEPTED / DECLINED → IN_PROGRESS → COMPLETED` (or `CANCELLED` at any point).

---

## Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Environment variables

Copy `.env.example` to `.env` and fill in the required values:

```env
DATABASE_URL="postgresql://<user>:<password>@<host>:5432/<database>?sslmode=require"

PORT=5000
NODE_ENV=development
APP_URL="http://localhost:3000"
CORS_ORIGINS="http://localhost:3000"

BCRYPT_SALT_ROUNDS=12

JWT_ACCESS_SECRET="replace-with-a-random-secret-at-least-16-characters"
JWT_REFRESH_SECRET="replace-with-another-random-secret-at-least-16-characters"
JWT_ACCESS_EXPIRES_IN=1d
JWT_REFRESH_EXPIRES_IN=7d

STRIPE_WEBHOOK_SECRET="whsec_replace_me"
STRIPE_PUBLISHABLE_KEY="pk_test_replace_me"
STRIPE_SECRET_KEY="sk_test_replace_me"
STRIPE_PRICE_ID="price_replace_me"
REDIS_URL="redis://localhost:6379"
OTP_SECRET="replace-with-a-random-otp-hmac-secret-at-least-16-chars"
SMTP_HOST="smtp.example.com"
SMTP_PORT=587
SMTP_USER="user@example.com"
SMTP_PASS="replace-me"
SMTP_FROM="FieldProBD <user@example.com>"
```

The checked-in `.env.example` is the source of truth for the complete variable list. Use unique secrets of at least 16 characters in development; access, refresh and OTP secrets must each be at least 32 characters in production.

### 3. Generate Prisma Client & run migrations

```bash
npx prisma migrate deploy
npx prisma generate
```

The Service `duration` column is stored in minutes. Existing services are migrated with `duration = NULL` because their durations are unknown. Review and backfill each legacy service with its actual duration before treating it as bookable; booking requests for a service with a null duration return a conflict. No duration is guessed automatically.

### 4. Start the dev server

```bash
npm run dev
```

Server runs at `http://localhost:5000`.

### Build and checks

```bash
npm run build
npx tsc --noEmit
npm test
npm run openapi:validate
```

The test suite uses isolated Prisma mocks by default. PostgreSQL integration coverage runs only when `TEST_DATABASE_URL` points to a disposable database with `test` in its database name. Apply the repository migrations to that test database first, for example in PowerShell:

```powershell
$env:TEST_DATABASE_URL = "postgresql://.../fieldprobd_test"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npx prisma migrate deploy
npm test
```

The test bootstrap rejects a `TEST_DATABASE_URL` whose database name does not contain `test`; the regular `.env` database is never used for integration writes when a dedicated test URL is provided.

### API reference

New clients should use `/api/v1`; `/api` remains a compatibility alias. Login and refresh set HttpOnly `accessToken` and `refreshToken` cookies and return an authentication result without putting JWTs in JSON. Refresh tokens rotate on every refresh and are bound to a server-side session; logout revokes the current session and password reset revokes all sessions for that user. Access tokens sent as `Authorization: Bearer <token>` remain supported and are checked against the same session. Existing refresh tokens issued before the session migration have no session record and require a fresh login after deployment. Browser clients should send requests with credentials enabled. The complete OpenAPI document is in [`docs/openapi.yaml`](docs/openapi.yaml).

Expired sessions are rejected immediately. Existing access tokens issued before this session migration do not contain a session ID and require one fresh login after deployment. The server periodically removes sessions after they have been expired or revoked for 30 days; this cleanup is best-effort and should be moved to a durable scheduled worker when using a serverless deployment.

Booking timestamps must be ISO 8601 values with an explicit timezone. Availability is interpreted in UTC, and responses include `endAt` calculated from the selected Service duration. Booking conflicts use HTTP 409.

### Deployment configuration

The repository contains a Vercel Node deployment configuration in `vercel.json`. Set validated environment variables in the deployment environment, apply database migrations, and build the app before deployment. Deployment has not been performed or verified as part of this change.

---

## Authentication

Most endpoints require a JWT sent as either:

- `Authorization: Bearer <token>` header, or
- an `accessToken` cookie

Roles: `CUSTOMER`, `TECHNICIAN`, `ADMIN`. Endpoints are protected with role-based guards (`auth(Role.ADMIN)`, etc.) — see the table below for which role each endpoint expects.

---

## API Endpoints

### Authentication

| Method | Endpoint             | Auth | Description                                                     |
| ------ | -------------------- | ---- | --------------------------------------------------------------- |
| POST   | `/api/v1/auth/register` | —    | Register a customer or technician |
| POST   | `/api/v1/auth/login`    | —    | Login and set HttpOnly JWT cookies |
| POST   | `/api/v1/auth/logout`   | Any authenticated user | Clear access and refresh cookies |
| POST   | `/api/v1/auth/verify-email` | — | Verify email with OTP |
| GET    | `/api/v1/auth/me`       | Any  | Get current authenticated user |

### Services & Technicians (Public)

| Method | Endpoint               | Auth | Description                                                             |
| ------ | ---------------------- | ---- | ----------------------------------------------------------------------- |
| GET    | `/api/v1/services`        | —    | Get all services. Filters: `type` (category name), `location`, `rating` |
| GET    | `/api/v1/technicians`     | —    | Get all technician profiles                                             |
| GET    | `/api/v1/technicians/:id` | —    | Get technician profile with reviews                                     |
| GET    | `/api/v1/categories`      | —    | Get all service categories                                              |

### Bookings

| Method | Endpoint            | Auth     | Description                                                |
| ------ | ------------------- | -------- | ---------------------------------------------------------- |
| POST   | `/api/v1/bookings`     | Customer | Create new booking                                         |
| GET    | `/api/v1/bookings`     | Any      | Get bookings (filterable by `customerId` / `technicianId`) |
| GET    | `/api/v1/bookings/:id` | Any      | Get booking details                                        |

### Payments (Stripe)

| Method | Endpoint                | Auth                 | Description                                             |
| ------ | ----------------------- | -------------------- | ------------------------------------------------------- |
| POST   | `/api/v1/payments/checkout/:bookingId` | Customer | Create Stripe Checkout for a completed booking |
| POST   | `/api/v1/payments/webhook` | Stripe | Verify and process signed webhook events |
| GET    | `/api/v1/payments` | Authenticated | Get the caller's payment history |
| GET    | `/api/v1/payments/:id` | Authenticated | Get an owned payment or Admin payment |

Stripe Checkout sessions are verified through signed, idempotent webhooks. Successful payments generate an English PDF voucher and email it as an attachment; failed delivery attempts are retried by a server worker. Refund behavior is not implemented pending an approved refund policy. SSLCommerz is not configured.

### Technician Management (self-service)

| Method | Endpoint                       | Auth       | Description                                           |
| ------ | ------------------------------ | ---------- | ----------------------------------------------------- |
| PUT    | `/api/v1/technician-panel/profile` | Technician | Update own technician profile |
| PUT    | `/api/v1/technician-panel/availability` | Technician | Replace own availability slots |
| GET    | `/api/v1/technician-panel/bookings` | Technician | Get own paginated bookings |
| PATCH  | `/api/v1/technician-panel/bookings/:id` | Technician | Apply a permitted status transition |
  
### Reviews

| Method | Endpoint       | Auth     | Description                           |
| ------ | -------------- | -------- | ------------------------------------- |
| POST   | `/api/v1/reviews` | Customer | Create review for a completed booking |

### Admin

| Method | Endpoint                | Auth  | Description                          |
| ------ | ----------------------- | ----- | ------------------------------------ |
| GET    | `/api/v1/admin/users`      | Admin | Get all users                        |
| PATCH  | `/api/v1/admin/users/:id`  | Admin | Update user status (`BAN` / `UNBAN`) |
| GET    | `/api/v1/admin/bookings`   | Admin | Get all bookings                     |
| GET    | `/api/v1/admin/categories` | Admin | Get all categories                   |
| POST   | `/api/v1/admin/categories` | Admin | Create new service category          |

---

## Operational notes

- Existing Service rows retain a `NULL` duration until an operator backfills their actual minutes. New Service writes require a positive duration from 1 to 1440 minutes.
- Prisma migrations are tracked in `prisma/migrations`; apply pending migrations with `npx prisma migrate deploy` before running the updated server.
- Booking timestamps must include a timezone, and weekly availability is interpreted in UTC.
- Refunds require a separately approved policy and are not implemented.

---

## License

For educational/assignment purposes.
