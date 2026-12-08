# FieldProBD Postman testing

This package exercises the implemented `/api/v1` backend using disposable local/test data. It does not contain credentials, production URLs, or production Stripe secrets.

## Import

1. In Postman, import `postman/FieldProBD.postman_collection.json`.
2. Import `postman/FieldProBD.local.postman_environment.json` and select **FieldProBD Local / Disposable Test**.
3. Start the backend against a local or disposable PostgreSQL database, with migrations applied. The collection defaults to `http://localhost:5000/api/v1`; adjust `baseUrl`, `bearerBaseUrl`, and `noCookieBaseUrl` for your local port. `baseUrl` and `bearerBaseUrl` should resolve to the same backend; `noCookieBaseUrl` deliberately uses a different hostname so its cookie jar stays separate.

Postman automatically stores cookies returned by `Set-Cookie`. Keep its cookie jar enabled for the cookie-authentication requests. Cookies are HttpOnly, so browser JavaScript cannot read them; Postman scripts only inspect response headers when capturing tokens for explicit Bearer tests. Cookie-auth requests use `baseUrl`; Bearer requests have an explicit Authorization setting. The API also accepts Bearer tokens. If a cookie and a Bearer header are both sent, the backend's cookie-first behavior applies, so use the separate hostname/empty cookie jar for Bearer-only checks. Logout should clear `accessToken` and `refreshToken` for the active host. Browser clients, if ever added, must send credentialed requests and use an allowed origin because CORS credentials are enabled.

## Environment variables

Set local, disposable values in the imported environment only:

| Variable | Purpose |
| --- | --- |
| `baseUrl` | Cookie-jar API base, default `http://localhost:5000/api/v1` |
| `bearerBaseUrl`, `noCookieBaseUrl` | Same local API via a host with a separate/empty cookie jar |
| `customerEmail`, `customerPassword` | Disposable customer account credentials |
| `technicianEmail`, `technicianPassword` | Pre-provisioned Technician test account |
| `adminEmail`, `adminPassword` | Pre-provisioned Admin test account |
| `accessToken`, `refreshToken` | Captured from login cookies for manual use; do not share/export populated values |
| `customerId`, `technicianId`, `adminId` | User/profile identifiers to set from your test fixtures as needed |
| `serviceId`, `nullDurationServiceId`, `bookingId`, `paymentId` | Fixtures saved by successful requests or set manually |
| Other `*Id` fields | Fixtures for negative ownership, completion, deletion, and retry cases |
| `emailOtp`, `passwordResetOtp` | OTP delivered by the configured local test mail transport |
| `expiredAccessToken` | A correctly signed but expired access JWT for the expired-token rejection request |
| `stripeWebhookSecret` | Stripe **test mode** webhook signing secret, only for local test webhook calls |
| `stripeIdempotencyEventId` | Unique disposable event ID, e.g. `evt_postman_fixture_001` |

Do not put real production credentials, live Stripe secrets, or production URLs in this environment or collection. The collection saves some IDs and login cookie values into the selected environment. Keep populated environment exports private.

## Test accounts and execution order

Prepare separate disposable accounts for CUSTOMER, TECHNICIAN, and ADMIN. Public registration creates the default customer role; do not expect it to provision elevated roles. Provision the Technician/Admin through the project's established local seed/admin process. Also prepare a second customer and, where required, a second technician. Use distinct records for fixtures labelled `other*`, `completed*`, `cancellable*`, `disposable*`, and `nullDuration*`.

Recommended order:

1. Start from a disposable database, apply migrations, and configure local mail/OTP delivery.
2. Run **01 - Authentication and OTP**. Complete OTP steps using values from the local mail sink. Login sets HttpOnly cookies; the requests that explicitly test Bearer auth use the captured token.
3. Run **02 - Role login setup** with pre-provisioned elevated users and the second customer.
4. Create a profile, technician profile, category, service, availability, and future booking in folders 03–09. Execute ownership/negative requests only after supplying their corresponding `other*` fixtures.
5. Reviews require a completed booking. Payment/voucher scenarios require a booking in the state accepted by the checkout flow and Stripe test mode.
6. Run Admin and audit requests last where they ban/unban users, delete records, or create data. Keep disposable fixtures for destructive requests.

The collection provides positive and negative requests for authentication, validation, ownership, role access, pagination/search/filter/sort, soft deletion, duration, availability, status transitions, payments, and audit logs. Some requests intentionally return errors; those requests include assertions for the expected status/error envelope. A skipped request due to an unset fixture is not a passing verification.

## Booking and availability scenarios

Service duration is measured in minutes (1–1440). A new service without a valid duration should fail validation. A legacy service with `NULL` duration must remain unavailable for new bookings; set `nullDurationServiceId` to such a fixture to verify the clear rejection. Booking end time is server-calculated from the service duration. The collection's duplicate booking request checks sequential overlap/conflict behavior; it does **not** prove concurrency safety.

For a concurrency check, use only an isolated PostgreSQL test database and two independent customer sessions. Prepare the same available technician, service, and exact future start time. Launch two independent Newman runs (or two simultaneous Postman CLI runs) with separate environment copies/tokens and the same booking target, at the same time. For example, in PowerShell after installing Newman externally and saving two private environment copies:

```powershell
$a = Start-Process -PassThru newman -ArgumentList @('run','postman/FieldProBD.postman_collection.json','-e','postman/customer-a.local.json','--folder','09 - Bookings','--iteration-count','1')
$b = Start-Process -PassThru newman -ArgumentList @('run','postman/FieldProBD.postman_collection.json','-e','postman/customer-b.local.json','--folder','09 - Bookings','--iteration-count','1')
$a.WaitForExit(); $b.WaitForExit()
```

Configure each copy so the booking request runs against the same slot and its own authenticated customer, and avoid running unrelated folder requests in that concurrent check. The expected result is exactly one booking success and one conflict. Capture both process reports. Newman is not installed or added as a project dependency in this repository, so this workflow has not been executed here.

## Stripe, webhook, and voucher prerequisites

Use Stripe test mode only, with a local backend configured with test API credentials and the test webhook signing secret. The invalid-signature request should be rejected. The signed `customer.updated` fixture checks webhook signature acceptance and duplicate event handling but does not mutate a payment or exercise voucher generation. Do not run webhook fixture requests against production or a shared database; event IDs are recorded for idempotency.

The implemented API has no standalone voucher endpoint. A successful paid Checkout webhook triggers PDF voucher generation and Nodemailer delivery, with retry work handled by the backend's retry mechanism. To verify this end to end, use Stripe test Checkout/webhook forwarding, a disposable booking/payment, and a local email sink; inspect the delivered PDF attachment and retry logs/state after deliberately making the mail sink unavailable. No live Stripe call or email delivery is performed by importing/running the collection by itself.

## PostgreSQL integration testing and limitations

For database-backed integration or concurrency tests, configure `TEST_DATABASE_URL` to a separate disposable PostgreSQL database, then use the repository's documented test/migration setup. Never substitute `DATABASE_URL` or production credentials. Apply project migrations only to that disposable database. The Postman collection itself does not apply migrations and cannot establish that a database is isolated.

No frontend application exists in this project. Browser integration is therefore not claimed or tested. Frontend clients, if later introduced, must use credentialed requests, an explicitly allowed CORS origin, and the cookie's HttpOnly/SameSite/Secure behavior; Postman cookie-jar verification is not a browser compatibility test.

Other manual prerequisites include OTP mailbox access, pre-provisioned role accounts, fixture IDs, and Stripe test setup. Newman is not installed; the exported JSON files and embedded request scripts were parsed and structurally/syntax checked with Node. Live API execution remains pending until the local test service and fixtures are prepared.
