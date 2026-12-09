# FieldProBD

FieldProBD is a backend API for a home-service booking platform that connects **customers** with **technicians** offering services such as plumbing, electrical work, cleaning, painting, and more.

Customers can browse services, book technicians, make online payments, and leave reviews. Technicians can manage their profiles, availability, and bookings. Administrators can manage users, bookings, and service categories.

Built with **Node.js, Express, TypeScript, Prisma ORM, and PostgreSQL**.

---

## Tech Stack

| Category | Technology |
|---|---|
| Runtime | Node.js |
| Language | TypeScript |
| Backend Framework | Express.js |
| Database | PostgreSQL |
| ORM | Prisma ORM |
| Authentication | JWT (Access & Refresh Tokens) |
| Password Hashing | bcryptjs |
| Payment Gateway | Stripe |
| Email Service | Nodemailer |
| PDF Generation | PDFKit |
| Cache / Session Support | Redis |
| API Documentation | OpenAPI |
| Other Libraries | cors, cookie-parser, http-status |

---

## Core Features

- Role-based authentication for Customers, Technicians, and Admins.
- Customer registration and email verification using OTP.
- JWT authentication with access and refresh token rotation.
- Server-side session management and logout functionality.
- Technician profile and availability management.
- Public service and technician browsing.
- Booking management with service-duration-based scheduling.
- Booking conflict prevention using PostgreSQL advisory locks.
- Stripe Checkout integration.
- Secure and idempotent Stripe webhook processing.
- Automatic payment voucher generation in English PDF format.
- Email delivery of payment vouchers as attachments.
- Customer reviews for completed bookings.
- Admin management of users, bookings, and service categories.
- Centralized error handling and API documentation.

---

## Project Structure

```text
FieldProBD/
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── config/
│   ├── lib/
│   │   └── prisma.ts
│   ├── middlewares/
│   │   ├── auth.ts
│   │   ├── globalErrorHandler.ts
│   │   └── notFound.ts
│   ├── utils/
│   │   ├── catchAsync.ts
│   │   ├── jwt.ts
│   │   └── sendResponse.ts
│   └── modules/
│       ├── user/
│       ├── auth/
│       ├── profile/
│       ├── technician/
│       ├── technician-panel/
│       ├── availability/
│       ├── service-category/
│       ├── service/
│       ├── booking/
│       ├── payment/
│       ├── review/
│       └── admin/
├── prisma/
│   ├── schema.prisma
│   ├── enum.prisma
│   ├── user.prisma
│   ├── profile.prisma
│   ├── technician.prisma
│   ├── service.prisma
│   ├── booking.prisma
│   ├── payment.prisma
│   └── review.prisma
├── docs/
│   └── openapi.yaml
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── vercel.json
```

Each feature module generally follows this structure:

- `*.interface.ts` — TypeScript interfaces and types.
- `*.service.ts` — Business logic and database operations.
- `*.controller.ts` — Request and response handling.
- `*.route.ts` — Express route definitions.

---

## Database Schema Overview

| Model | Purpose |
|---|---|
| `User` | Account information, hashed password, role, and account status |
| `Profile` | Optional user bio and profile photo |
| `TechnicianProfile` | Technician skills, experience, hourly rate, location, and average rating |
| `Availability` | Weekly availability slots for technicians |
| `ServiceCategory` | Service categories such as Plumbing and Electrical |
| `Service` | Services offered by technicians under specific categories |
| `Booking` | Booking records between customers and technicians |
| `Payment` | Payment information associated with bookings |
| `Review` | Customer rating and comments for technicians |

### User Roles

- `CUSTOMER`
- `TECHNICIAN`
- `ADMIN`

### Account Status

- `UNBAN`
- `BAN`

### Booking Status Flow

```text
PENDING
   |
   ├── ACCEPTED
   |      |
   |      └── IN_PROGRESS
   |                 |
   |                 └── COMPLETED
   |
   └── DECLINED

CANCELLED (permitted cancellation flow)
```

---

## Getting Started

### Prerequisites

Make sure you have the following installed:

- Node.js
- npm
- PostgreSQL
- Redis

### 1. Clone the Repository

```bash
git clone https://github.com/Saddam2508/b7-a06-fieldprobd.git
cd b7-a06-fieldprobd
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a local `.env` file by copying `.env.example`.

```bash
cp .env.example .env
```

On Windows CMD:

```cmd
copy .env.example .env
```

Configure the required environment variables in `.env`:

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require"

PORT=5000
NODE_ENV=development
APP_URL="http://localhost:3000"
CORS_ORIGINS="http://localhost:3000"

BCRYPT_SALT_ROUNDS=12

JWT_ACCESS_SECRET="replace-with-a-secure-random-secret"
JWT_REFRESH_SECRET="replace-with-another-secure-random-secret"
JWT_ACCESS_EXPIRES_IN=1d
JWT_REFRESH_EXPIRES_IN=7d

OTP_SECRET="replace-with-a-secure-random-secret"

REDIS_URL="redis://localhost:6379"

STRIPE_WEBHOOK_SECRET="whsec_replace_me"
STRIPE_PUBLISHABLE_KEY="pk_test_replace_me"
STRIPE_SECRET_KEY="sk_test_replace_me"
STRIPE_PRICE_ID="price_replace_me"

SMTP_HOST="smtp.example.com"
SMTP_PORT=587
SMTP_USER="user@example.com"
SMTP_PASS="replace-me"
SMTP_FROM="FieldProBD <user@example.com>"
```

Use the checked-in `.env.example` as the source of truth for the complete environment variable list.

**Security requirements:**

- Never commit your actual `.env` file.
- Use unique, strong secrets.
- Access, refresh, and OTP secrets must each be at least 32 characters in production.
- Configure real credentials in your local or deployment environment.
- Do not expose API keys, database credentials, or passwords in source code or documentation.

### 4. Generate Prisma Client and Apply Migrations

```bash
npx prisma migrate deploy
npx prisma generate
```

The Service `duration` column is stored in minutes.

Existing services are migrated with `duration = NULL` because their actual durations are unknown. Review and backfill each legacy service with its actual duration before treating it as bookable.

New Service writes require a positive duration between 1 and 1440 minutes. Booking requests for services with a null duration return a conflict. No duration is guessed automatically.

### 5. Run the Development Server

```bash
npm run dev
```

The server runs at:

```text
http://localhost:5000
```

---

## Build and Validation

Run the following commands to check the project:

```bash
npm run build
npx tsc --noEmit
npm test
npm run openapi:validate
```

### Test Database Configuration

The test suite uses isolated Prisma mocks by default.

PostgreSQL integration tests run only when `TEST_DATABASE_URL` points to a disposable database whose database name contains `test`.

Example for PowerShell:

```powershell
$env:TEST_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:5432/fieldprobd_test"
$env:DATABASE_URL = $env:TEST_DATABASE_URL

npx prisma migrate deploy
npm test
```

The test bootstrap rejects a `TEST_DATABASE_URL` whose database name does not contain `test`. When a dedicated test URL is provided, the regular `.env` database is not used for integration writes.

---

## Authentication and Session Management

Most protected endpoints accept JWT authentication through either:

```http
Authorization: Bearer <token>
```

or an HttpOnly cookie:

```text
accessToken
```

### Authentication Features

- Login and refresh set HttpOnly `accessToken` and `refreshToken` cookies.
- JWTs are not returned in the JSON response.
- Refresh tokens rotate on every refresh.
- Refresh tokens are bound to server-side sessions.
- Logout revokes the current session.
- Password reset revokes all sessions belonging to that user.
- Bearer access tokens are supported and checked against the same session.
- Expired sessions are rejected immediately.
- Browser clients should send requests with credentials enabled.

Existing refresh tokens issued before the session migration have no session record and require a fresh login after deployment.

Existing access tokens issued before this migration do not contain a session ID and also require one fresh login.

The server periodically removes sessions after they have been expired or revoked for 30 days. This cleanup is best-effort and should be moved to a durable scheduled worker when using a serverless deployment.

---

## API Reference

New clients should use the `/api/v1` API prefix. The `/api` prefix remains available as a compatibility alias.

Complete API documentation:

[`docs/openapi.yaml`](docs/openapi.yaml)

### Authentication

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| POST | `/api/v1/auth/register` | Public | Register a customer or technician |
| POST | `/api/v1/auth/login` | Public | Login and set authentication cookies |
| POST | `/api/v1/auth/logout` | Authenticated | Clear authentication cookies and revoke current session |
| POST | `/api/v1/auth/verify-email` | Public | Verify email using OTP |
| GET | `/api/v1/auth/me` | Authenticated | Get current authenticated user |

### Services and Technicians

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| GET | `/api/v1/services` | Public | Get services with filters |
| GET | `/api/v1/technicians` | Public | Get technician profiles |
| GET | `/api/v1/technicians/:id` | Public | Get technician profile with reviews |
| GET | `/api/v1/categories` | Public | Get service categories |

Service filters include:

- `type` — Category name
- `location` — Service location
- `rating` — Rating filter

### Bookings

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| POST | `/api/v1/bookings` | Customer | Create a booking |
| GET | `/api/v1/bookings` | Authenticated | Get bookings, filterable by customer or technician |
| GET | `/api/v1/bookings/:id` | Authenticated | Get booking details |

### Payments

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| POST | `/api/v1/payments/checkout/:bookingId` | Customer | Create Stripe Checkout for a completed booking |
| POST | `/api/v1/payments/webhook` | Stripe | Verify and process signed webhook events |
| GET | `/api/v1/payments` | Authenticated | Get the caller's payment history |
| GET | `/api/v1/payments/:id` | Authenticated | Get an owned payment or an Admin payment |

### Payment Processing

- Stripe Checkout is used for payment initiation.
- Signed Stripe webhook events are verified before processing.
- Webhook processing is idempotent.
- Successful payments generate an English PDF payment voucher using PDFKit.
- The generated voucher is emailed to the customer as an attachment using Nodemailer.
- Failed email delivery attempts are retried by a server worker.
- Refund behavior is not implemented pending an approved refund policy.
- SSLCommerz is not configured.

### Technician Management

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| PUT | `/api/v1/technician-panel/profile` | Technician | Update own technician profile |
| PUT | `/api/v1/technician-panel/availability` | Technician | Replace own availability slots |
| GET | `/api/v1/technician-panel/bookings` | Technician | Get own paginated bookings |
| PATCH | `/api/v1/technician-panel/bookings/:id` | Technician | Apply a permitted booking status transition |

### Reviews

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| POST | `/api/v1/reviews` | Customer | Create a review for a completed booking |

### Admin

| Method | Endpoint | Authentication | Description |
|---|---|---|---|
| GET | `/api/v1/admin/users` | Admin | Get all users |
| PATCH | `/api/v1/admin/users/:id` | Admin | Update user status (`BAN` / `UNBAN`) |
| GET | `/api/v1/admin/bookings` | Admin | Get all bookings |
| GET | `/api/v1/admin/categories` | Admin | Get all service categories |
| POST | `/api/v1/admin/categories` | Admin | Create a service category |

---

## Booking and Availability Rules

- Booking timestamps must be ISO 8601 values with an explicit timezone.
- Weekly availability is interpreted in UTC.
- Service duration is stored in minutes.
- Booking responses include `endAt`, calculated from the selected Service duration.
- Booking conflicts return HTTP `409 Conflict`.
- PostgreSQL advisory locks are used to help prevent concurrent booking conflicts.
- Existing Service rows with `NULL` duration must be backfilled with their actual duration before booking.

---

## Deployment Configuration

The repository includes a Vercel Node deployment configuration in `vercel.json`.

Before deployment:

1. Configure and validate all required environment variables.
2. Configure the production PostgreSQL database.
3. Configure Redis and external service credentials.
4. Apply pending Prisma migrations.
5. Build the application.
6. Verify the deployment and its runtime configuration.

**Deployment has not been performed or verified as part of this project documentation update.**

For serverless deployment, session cleanup and payment voucher email retry processing should be evaluated for durable background execution.

---

## Important Operational Notes

- Apply pending Prisma migrations before running the updated server.
- Never commit `.env` or other files containing real credentials.
- Keep `.env.example` updated when adding or changing environment variables.
- Existing Service records with unknown duration require manual backfilling.
- Refund processing is not implemented.
- SSLCommerz is not configured.
- Session cleanup and voucher email retry currently rely on server-side worker behavior.

---

## License

For educational/assignment purposes.