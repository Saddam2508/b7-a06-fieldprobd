import { mkdir, writeFile } from "node:fs/promises";

const collectionId = "a6d8a7b1-f43e-4cf5-b2d1-9c60e8c7541b";
const environmentId = "2fe62f01-821f-4e9e-96c4-53b45af833e3";
const responseTest = (expected, { save, pagination = false, noSecrets = false, booking = false, payment = false } = {}) => {
  const lines = [
    `pm.test("HTTP ${expected}", function () { pm.response.to.have.status(${expected}); });`,
  ];
  if (expected >= 400) {
    lines.push(
      `pm.test("Error response envelope", function () { const body = pm.response.json(); pm.expect(body.success).to.eql(false); pm.expect(body.statusCode).to.eql(${expected}); pm.expect(body.message).to.be.a("string"); });`,
    );
    return lines;
  }
  lines.push(
    `pm.test("Standard success envelope", function () { const body = pm.response.json(); pm.expect(body.success).to.eql(true); pm.expect(body.statusCode).to.eql(${expected}); pm.expect(body.message).to.be.a("string"); pm.expect(body).to.have.property("data"); });`,
  );
  if (pagination) {
    lines.push(
      `pm.test("Pagination metadata", function () { const body = pm.response.json(); const meta = body.data.pagination || body.meta; pm.expect(meta).to.be.an("object"); pm.expect(meta.page).to.be.a("number"); pm.expect(meta.limit).to.be.a("number"); pm.expect(meta.total).to.be.a("number"); pm.expect(meta.totalPages).to.be.a("number"); });`,
    );
  }
  if (noSecrets) {
    lines.push(
      `pm.test("No password hashes or JWTs in response JSON", function () { const text = JSON.stringify(pm.response.json()); pm.expect(text).not.to.match(/"password"\s*:|"(?:accessToken|refreshToken)"\s*:/i); });`,
    );
  }
  if (booking) {
    lines.push(
      `pm.test("Booking has a calculated interval", function () { const data = pm.response.json().data; const booking = data.booking || data.updatedBooking; pm.expect(booking).to.be.an("object"); pm.expect(booking.scheduledAt).to.be.a("string"); pm.expect(booking.endAt).to.be.a("string"); pm.expect(new Date(booking.endAt).getTime()).to.be.greaterThan(new Date(booking.scheduledAt).getTime()); });`,
    );
  }
  if (payment) {
    lines.push(
      `pm.test("Payment response omits internal Stripe identifiers", function () { const text = JSON.stringify(pm.response.json()); pm.expect(text).not.to.match(/"stripe(?:Customer|Session|Subscription)Id"\s*:/i); });`,
    );
  }
  if (save) {
    const [variable, expression] = save;
    lines.push(
      `pm.test("Save ${variable}", function () { const body = pm.response.json(); const value = ${expression}; if (value) pm.environment.set(${JSON.stringify(variable)}, value); else console.warn("Could not save ${variable}; inspect response data and set it manually."); });`,
    );
  }
  return lines;
};

const makeRequest = ({
  name, method, path, role, body, expected = 200, save, pagination, noSecrets,
  booking, payment, pre, customTests = [], description, headers = [], prefix,
}) => {
  const request = {
    method,
    header: [...headers],
    url: `{{${prefix ?? (role ? "bearerBaseUrl" : "baseUrl")}}}${path}`,
  };
  if (role) {
    const token = ({ CUSTOMER: "customerAccessToken", TECHNICIAN: "technicianAccessToken", ADMIN: "adminAccessToken", ANY: "accessToken" })[role];
    request.auth = { type: "bearer", bearer: [{ key: "token", value: `{{${token}}}`, type: "string" }] };
  }
  if (body !== undefined) {
    request.header.push({ key: "Content-Type", value: "application/json" });
    const rawBody = JSON.stringify(body, null, 2).replaceAll('"{{availabilityDay}}"', "{{availabilityDay}}");
    request.body = { mode: "raw", raw: rawBody, options: { raw: { language: "json" } } };
  }
  const testLines = [...responseTest(expected, { save, pagination, noSecrets, booking, payment }), ...customTests];
  const events = [{ listen: "test", script: { type: "text/javascript", exec: testLines } }];
  if (pre) events.push({ listen: "prerequest", script: { type: "text/javascript", exec: pre } });
  return {
    name,
    ...(description ? { description } : {}),
    request,
    event: events,
  };
};

const ok = (name, method, path, opts = {}) => makeRequest({ name, method, path, expected: 200, ...opts });
const created = (name, method, path, opts = {}) => makeRequest({ name, method, path, expected: 201, ...opts });
const bad = (name, method, path, expected, opts = {}) => makeRequest({ name, method, path, expected, ...opts });
const json = (data) => data;
const signup = (role) => ({ name: `Postman ${role}`, email: `{{${role.toLowerCase()}Email}}`, password: `{{${role.toLowerCase()}Password}}` });
const saveId = (variable, expression) => [variable, expression];
const saveAccessToken = (target) => [
  `const headers = pm.response.headers.all().filter((header) => header.key.toLowerCase() === "set-cookie").map((header) => header.value).join(",");
const access = /(?:^|[,; ]+)accessToken=([^;,]+)/i.exec(headers)?.[1];
const refresh = /(?:^|[,; ]+)refreshToken=([^;,]+)/i.exec(headers)?.[1];
if (access) { pm.environment.set("accessToken", access); pm.environment.set(${JSON.stringify(target)}, access); }
if (refresh) pm.environment.set("refreshToken", refresh);
pm.test("JWTs are issued in HttpOnly Set-Cookie headers", function () { pm.expect(access).to.be.a("string"); pm.expect(refresh).to.be.a("string"); });`,
];
const futureBookingPre = [
  "const start = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);",
  "start.setUTCHours(9, 0, 0, 0);",
  "pm.environment.set('futureBookingAt', start.toISOString());",
  "pm.environment.set('availabilityDay', String(start.getUTCDay()));",
];
const signStripeWebhookPre = [
  "const secret = pm.environment.get('stripeWebhookSecret');",
  "if (!secret) throw new Error('Set stripeWebhookSecret to a Stripe TEST webhook secret first.');",
  "const payload = pm.variables.replaceIn(pm.request.body.raw);",
  "const timestamp = Math.floor(Date.now() / 1000);",
  "const signature = CryptoJS.HmacSHA256(`${timestamp}.${payload}`, secret).toString(CryptoJS.enc.Hex);",
  "pm.request.headers.upsert({ key: 'stripe-signature', value: `t=${timestamp},v1=${signature}` });",
];

const folders = [
  {
    name: "01 - Authentication and OTP",
    description: "Register, verify email, login, refresh, current user and logout. Postman stores Set-Cookie automatically; login test scripts also save cookie values into environment variables for Bearer tests.",
    item: [
      created("Register customer", "POST", "/auth/register", { body: signup("customer"), noSecrets: true, save: saveId("customerId", "body.data?.user?.id") }),
      bad("Register with invalid email", "POST", "/auth/register", 400, { body: { name: "Bad Email", email: "not-an-email", password: "{{customerPassword}}" } }),
      bad("Register missing password", "POST", "/auth/register", 400, { body: { name: "Missing Password", email: "missing-password@example.test" } }),
      ok("Verify email with mailbox OTP", "POST", "/auth/verify-email", { body: { email: "{{customerEmail}}", otp: "{{emailOtp}}" }, expected: 200 }),
      bad("Verify email with malformed OTP", "POST", "/auth/verify-email", 400, { body: { email: "{{customerEmail}}", otp: "12" } }),
      ok("Login customer - cookie + Bearer token capture", "POST", "/auth/login", { body: { email: "{{customerEmail}}", password: "{{customerPassword}}" }, noSecrets: true, customTests: saveAccessToken("customerAccessToken") }),
      ok("Get current user using Postman cookie jar", "GET", "/auth/me", { prefix: "baseUrl", noSecrets: true, save: saveId("customerId", "body.data?.user?.id || body.data?.id") }),
      ok("Get current user using Bearer token", "GET", "/auth/me", { role: "CUSTOMER", noSecrets: true }),
      ok("Update own account profile", "PUT", "/auth/my-profile", { role: "CUSTOMER", body: { name: "Postman Updated Customer" }, noSecrets: true }),
      ok("Refresh access cookie", "POST", "/auth/refresh-token", { prefix: "baseUrl", noSecrets: true, customTests: saveAccessToken("customerAccessToken") }),
      bad("Login with incorrect password", "POST", "/auth/login", 401, { body: { email: "{{customerEmail}}", password: "incorrect-password" } }),
      ok("Resend verification OTP", "POST", "/auth/resend-verification-otp", { body: { email: "{{unverifiedEmail}}" } }),
      ok("Request password reset OTP", "POST", "/auth/forgot-password", { body: { email: "{{customerEmail}}" } }),
      ok("Reset password using OTP", "POST", "/auth/reset-password", { body: { email: "{{customerEmail}}", otp: "{{passwordResetOtp}}", newPassword: "{{newCustomerPassword}}", confirmPassword: "{{newCustomerPassword}}" } }),
      bad("Refresh without refresh cookie", "POST", "/auth/refresh-token", 401, { prefix: "noCookieBaseUrl" }),
      ok("Logout - clear access and refresh cookies", "POST", "/auth/logout", { prefix: "baseUrl", noSecrets: true, customTests: [
        "pm.test('Both cookie names are expired', function () { const cookies = pm.response.headers.all().filter(h => h.key.toLowerCase() === 'set-cookie').map(h => h.value); pm.expect(cookies.some(c => /^accessToken=/i.test(c))).to.eql(true); pm.expect(cookies.some(c => /^refreshToken=/i.test(c))).to.eql(true); pm.expect(cookies.every(c => /Expires=Thu, 01 Jan 1970/i.test(c) && /HttpOnly/i.test(c) && /Path=\\//i.test(c))).to.eql(true); });",
      ] }),
      ok("Repeat logout - idempotent cookie clearing", "POST", "/auth/logout", { prefix: "baseUrl", role: "CUSTOMER", noSecrets: true, customTests: [
        "pm.test('Repeated logout still clears both cookies', function () { const cookies = pm.response.headers.all().filter(h => h.key.toLowerCase() === 'set-cookie').map(h => h.value); pm.expect(cookies.some(c => /^accessToken=/i.test(c))).to.eql(true); pm.expect(cookies.some(c => /^refreshToken=/i.test(c))).to.eql(true); });",
      ] }),
      bad("Unauthenticated logout", "POST", "/auth/logout", 401, { prefix: "noCookieBaseUrl" }),
    ],
  },
  {
    name: "02 - Role login setup",
    description: "Use pre-provisioned test users for TECHNICIAN and ADMIN roles. The public registration service currently creates default-role accounts; it is not an Admin or Technician provisioning API.",
    item: [
      ok("Login technician - capture token", "POST", "/auth/login", { body: { email: "{{technicianEmail}}", password: "{{technicianPassword}}" }, noSecrets: true, customTests: saveAccessToken("technicianAccessToken") }),
      ok("Login Admin - capture token", "POST", "/auth/login", { body: { email: "{{adminEmail}}", password: "{{adminPassword}}" }, noSecrets: true, customTests: saveAccessToken("adminAccessToken") }),
      ok("Login second customer - capture token", "POST", "/auth/login", { body: { email: "{{otherCustomerEmail}}", password: "{{otherCustomerPassword}}" }, noSecrets: true, customTests: saveAccessToken("otherCustomerAccessToken") }),
    ],
  },
  {
    name: "03 - Profiles",
    item: [
      created("Create own profile", "POST", "/profiles", { role: "CUSTOMER", body: { bio: "Postman test profile", profilePhoto: null }, save: saveId("profileId", "body.data?.profile?.id") }),
      ok("List profiles - Admin only", "GET", "/profiles?page=1&limit=20", { role: "ADMIN", pagination: true }),
      ok("Get own profile", "GET", "/profiles/{{profileId}}", { role: "CUSTOMER" }),
      bad("Read another user's profile (IDOR)", "GET", "/profiles/{{otherProfileId}}", 404, { role: "CUSTOMER" }),
      ok("Update own profile", "PATCH", "/profiles/{{profileId}}", { role: "CUSTOMER", body: { bio: "Updated by Postman" } }),
      bad("Update profile with empty body", "PATCH", "/profiles/{{profileId}}", 400, { role: "CUSTOMER", body: {} }),
      ok("Delete profile - Admin only", "DELETE", "/profiles/{{profileId}}", { role: "ADMIN" }),
    ],
  },
  {
    name: "04 - Technician management",
    item: [
      created("Create technician profile", "POST", "/technicians", { role: "TECHNICIAN", body: { skills: ["plumbing"], hourlyRate: 500, experience: 2, location: "Dhaka" }, save: saveId("technicianId", "body.data?.technicianProfile?.id") }),
      ok("List technicians with search, filters and sorting", "GET", "/technicians?page=1&limit=20&search=plumbing&location=Dhaka&rating=0&sortBy=avgRating&sortOrder=desc", { pagination: true }),
      ok("Get technician details", "GET", "/technicians/{{technicianId}}"),
      ok("Technician dashboard statistics", "GET", "/technicians/dashboard/stats", { role: "TECHNICIAN" }),
      ok("Update own technician profile", "PATCH", "/technicians/{{technicianId}}", { role: "TECHNICIAN", body: { bio: "Postman update", hourlyRate: 525 } }),
      bad("Update a different technician profile (IDOR)", "PATCH", "/technicians/{{otherTechnicianId}}", 404, { role: "TECHNICIAN", body: { bio: "Should not update" } }),
      ok("Delete technician profile - Admin or owner", "DELETE", "/technicians/{{technicianId}}", { role: "ADMIN" }),
    ],
  },
  {
    name: "05 - Technician panel",
    item: [
      ok("Update own panel profile", "PUT", "/technician-panel/profile", { role: "TECHNICIAN", body: { bio: "Panel update", hourlyRate: 500 } }),
      ok("Replace own availability", "PUT", "/technician-panel/availability", { role: "TECHNICIAN", pre: futureBookingPre, body: { availability: [{ dayOfWeek: "{{availabilityDay}}", startTime: "09:00", endTime: "17:00" }] } }),
      ok("List own technician bookings", "GET", "/technician-panel/bookings?page=1&limit=20", { role: "TECHNICIAN", pagination: true }),
      ok("Change own booking status to ACCEPTED", "PATCH", "/technician-panel/bookings/{{bookingId}}", { role: "TECHNICIAN", body: { status: "ACCEPTED" } }),
      bad("Invalid booking status value", "PATCH", "/technician-panel/bookings/{{bookingId}}", 400, { role: "TECHNICIAN", body: { status: "NOT_A_STATUS" } }),
    ],
  },
  {
    name: "06 - Availability",
    item: [
      ok("List technician availability", "GET", "/technicians/{{technicianId}}/availability"),
      created("Create weekly availability slot", "POST", "/technicians/{{technicianId}}/availability", { role: "TECHNICIAN", pre: futureBookingPre, body: { dayOfWeek: "{{availabilityDay}}", startTime: "09:00", endTime: "17:00" }, save: saveId("availabilityId", "body.data?.availability?.id") }),
      bad("Create invalid time slot", "POST", "/technicians/{{technicianId}}/availability", 400, { role: "TECHNICIAN", body: { dayOfWeek: 1, startTime: "17:00", endTime: "09:00" } }),
      bad("Create overlapping weekly slot", "POST", "/technicians/{{technicianId}}/availability", 400, { role: "TECHNICIAN", body: { dayOfWeek: "{{availabilityDay}}", startTime: "09:30", endTime: "12:00" } }),
      ok("Update availability slot", "PATCH", "/availability/{{availabilityId}}", { role: "TECHNICIAN", body: { endTime: "18:00" } }),
      bad("Technician cannot edit another technician's slot", "PATCH", "/availability/{{otherAvailabilityId}}", 404, { role: "TECHNICIAN", body: { endTime: "18:00" } }),
      ok("Delete availability slot", "DELETE", "/availability/{{availabilityId}}", { role: "TECHNICIAN" }),
    ],
  },
  {
    name: "07 - Service categories",
    item: [
      ok("List public categories", "GET", "/categories?page=1&limit=20", { pagination: true }),
      ok("Get category details", "GET", "/categories/{{categoryId}}"),
      created("Create category - Admin", "POST", "/categories", { role: "ADMIN", body: { name: "{{postmanCategoryName}}", description: "Postman test category" }, save: saveId("categoryId", "body.data?.serviceCategory?.id || body.data?.category?.id") }),
      bad("Create category as Customer", "POST", "/categories", 403, { role: "CUSTOMER", body: { name: "Forbidden category" } }),
      ok("Update category - Admin", "PATCH", "/categories/{{categoryId}}", { role: "ADMIN", body: { description: "Updated by Postman" } }),
      bad("Invalid empty category update", "PATCH", "/categories/{{categoryId}}", 400, { role: "ADMIN", body: {} }),
      ok("Delete category - Admin", "DELETE", "/categories/{{categoryId}}", { role: "ADMIN" }),
    ],
  },
  {
    name: "08 - Services",
    item: [
      ok("Search, filter, sort and paginate services", "GET", "/services?search=repair&type=Repair&location=Dhaka&rating=0&sortBy=price&sortOrder=asc&page=1&limit=20", { pagination: true }),
      ok("List my services - Technician", "GET", "/services/my-services?page=1&limit=20", { role: "TECHNICIAN", pagination: true }),
      created("Create service with duration minutes", "POST", "/services", { role: "TECHNICIAN", body: { categoryId: "{{categoryId}}", title: "Postman plumbing service", description: "Test service", price: 1000, duration: 60 }, save: saveId("serviceId", "body.data?.service?.id") }),
      bad("Reject zero service duration", "POST", "/services", 400, { role: "TECHNICIAN", body: { categoryId: "{{categoryId}}", title: "Bad duration", price: 1000, duration: 0 } }),
      bad("Reject missing duration on new service", "POST", "/services", 400, { role: "TECHNICIAN", body: { categoryId: "{{categoryId}}", title: "Missing duration", price: 1000 } }),
      ok("Get service details", "GET", "/services/{{serviceId}}"),
      ok("Update service duration", "PATCH", "/services/{{serviceId}}", { role: "TECHNICIAN", body: { duration: 45 } }),
      bad("Reject invalid update duration", "PATCH", "/services/{{serviceId}}", 400, { role: "TECHNICIAN", body: { duration: 1441 } }),
      bad("Other technician cannot edit service", "PATCH", "/services/{{serviceId}}", 404, { role: "TECHNICIAN", body: { title: "IDOR attempt" } }),
      created("Create disposable service for soft-delete check", "POST", "/services", { role: "TECHNICIAN", body: { categoryId: "{{categoryId}}", title: "Postman delete fixture", price: 5, duration: 15 }, save: saveId("deleteServiceId", "body.data?.service?.id") }),
      ok("Soft-delete disposable service", "DELETE", "/services/{{deleteServiceId}}", { role: "ADMIN" }),
      bad("Soft-deleted service is no longer visible", "GET", "/services/{{deleteServiceId}}", 404),
    ],
  },
  {
    name: "09 - Bookings",
    item: [
      created("Create booking from selected service duration", "POST", "/bookings", { role: "CUSTOMER", pre: futureBookingPre, body: { technicianId: "{{technicianId}}", serviceId: "{{serviceId}}", date: "{{futureBookingAt}}" }, save: saveId("bookingId", "body.data?.booking?.id"), booking: true }),
      bad("Reject malformed booking timestamp", "POST", "/bookings", 400, { role: "CUSTOMER", body: { technicianId: "{{technicianId}}", serviceId: "{{serviceId}}", date: "tomorrow" } }),
      bad("Reject booking for legacy Service with NULL duration", "POST", "/bookings", 409, { role: "CUSTOMER", pre: futureBookingPre, body: { technicianId: "{{technicianId}}", serviceId: "{{nullDurationServiceId}}", date: "{{futureBookingAt}}" } }),
      bad("Reject overlapping booking", "POST", "/bookings", 409, { role: "CUSTOMER", body: { technicianId: "{{technicianId}}", serviceId: "{{serviceId}}", date: "{{futureBookingAt}}" } }),
      ok("List own bookings", "GET", "/bookings?page=1&limit=20", { role: "CUSTOMER", pagination: true }),
      ok("Get own booking", "GET", "/bookings/{{bookingId}}", { role: "CUSTOMER", booking: true }),
      bad("Read another customer's booking (IDOR)", "GET", "/bookings/{{otherCustomerBookingId}}", 404, { role: "CUSTOMER" }),
      bad("Customer cannot update technician status directly", "PATCH", "/bookings/{{bookingId}}/status", 403, { role: "CUSTOMER", body: { status: "ACCEPTED" } }),
      ok("Reject repeated/invalid status transition", "PATCH", "/bookings/{{bookingId}}/status", { role: "TECHNICIAN", body: { status: "ACCEPTED" }, expected: 409 }),
      bad("Reschedule outside availability", "PATCH", "/bookings/{{bookingId}}", 409, { role: "CUSTOMER", body: { scheduledAt: "{{outsideAvailabilityAt}}" } }),
      ok("Cancel eligible booking", "PATCH", "/bookings/{{cancellableBookingId}}/cancel", { role: "CUSTOMER" }),
      ok("Delete booking - owner or Admin", "DELETE", "/bookings/{{disposableBookingId}}", { role: "ADMIN" }),
    ],
  },
  {
    name: "10 - Reviews",
    item: [
      created("Create review for completed own booking", "POST", "/reviews", { role: "CUSTOMER", body: { bookingId: "{{completedBookingId}}", technicianId: "{{technicianId}}", rating: 5, comment: "Postman test review" }, save: saveId("reviewId", "body.data?.review?.id") }),
      bad("Reject out-of-range review rating", "POST", "/reviews", 400, { role: "CUSTOMER", body: { bookingId: "{{completedBookingId}}", technicianId: "{{technicianId}}", rating: 6 } }),
      ok("List reviews", "GET", "/reviews?technicianId={{technicianId}}&page=1&limit=20", { pagination: true }),
      ok("Get review", "GET", "/reviews/{{reviewId}}"),
      ok("Update own review", "PATCH", "/reviews/{{reviewId}}", { role: "CUSTOMER", body: { rating: 4, comment: "Updated Postman review" } }),
      bad("Other customer cannot update review", "PATCH", "/reviews/{{reviewId}}", 404, { role: "CUSTOMER", body: { rating: 1 } }),
      ok("Delete review - owner or Admin", "DELETE", "/reviews/{{reviewId}}", { role: "CUSTOMER" }),
    ],
  },
  {
    name: "11 - Payments, Stripe webhook and voucher workflow",
    description: "No voucher-specific HTTP endpoint exists. A PAID webhook triggers PDF generation and email delivery; retries run in the backend worker.",
    item: [
      created("Create Stripe Checkout for completed booking", "POST", "/payments/checkout/{{completedBookingId}}", { role: "CUSTOMER", save: saveId("paymentUrl", "body.data?.paymentUrl") }),
      ok("List own payments", "GET", "/payments?page=1&limit=20", { role: "CUSTOMER", pagination: true, payment: true, save: saveId("paymentId", "body.data?.payments?.[0]?.id") }),
      ok("Get payment by booking", "GET", "/payments/booking/{{completedBookingId}}", { role: "CUSTOMER", payment: true }),
      ok("Get payment detail", "GET", "/payments/{{paymentId}}", { role: "CUSTOMER", payment: true }),
      bad("Other customer cannot read payment (IDOR)", "GET", "/payments/{{otherPaymentId}}", 404, { role: "CUSTOMER" }),
      bad("Verify session without session_id", "GET", "/payments/verify-session", 400, { role: "CUSTOMER" }),
      ok("Verify own Stripe checkout session", "GET", "/payments/verify-session?session_id={{stripeSessionId}}", { role: "CUSTOMER" }),
      bad("Webhook rejects invalid Stripe signature", "POST", "/payments/webhook", 400, { body: { id: "evt_invalid_signature", object: "event", type: "customer.updated", data: { object: { id: "cus_test" } } }, headers: [{ key: "stripe-signature", value: "invalid" }] }),
      ok("Webhook accepts a valid TEST signature (idempotency fixture)", "POST", "/payments/webhook", { body: { id: "{{stripeIdempotencyEventId}}", object: "event", api_version: "2025-01-27.acacia", created: 1735689600, livemode: false, pending_webhooks: 1, request: null, type: "customer.updated", data: { object: { id: "cus_postman_fixture" } } }, pre: signStripeWebhookPre, headers: [{ key: "stripe-signature", value: "" }] }),
      ok("Replay identical webhook event ID (duplicate delivery)", "POST", "/payments/webhook", { body: { id: "{{stripeIdempotencyEventId}}", object: "event", api_version: "2025-01-27.acacia", created: 1735689600, livemode: false, pending_webhooks: 1, request: null, type: "customer.updated", data: { object: { id: "cus_postman_fixture" } } }, pre: signStripeWebhookPre, headers: [{ key: "stripe-signature", value: "" }] }),
    ],
  },
  {
    name: "12 - Admin operations, dashboard and audit logs",
    item: [
      ok("List/search/filter users", "GET", "/admin/users?search={{adminUserSearch}}&role=CUSTOMER&activeStatus=UNBAN&page=1&limit=20", { role: "ADMIN", pagination: true, noSecrets: true }),
      ok("Ban dedicated test user", "PATCH", "/admin/users/{{targetUserId}}", { role: "ADMIN", body: { activeStatus: "BAN" } }),
      ok("Unban dedicated test user", "PATCH", "/admin/users/{{targetUserId}}", { role: "ADMIN", body: { activeStatus: "UNBAN" } }),
      bad("Customer cannot access Admin users", "GET", "/admin/users", 403, { role: "CUSTOMER" }),
      ok("List Admin bookings", "GET", "/admin/bookings?status=PENDING&sortOrder=desc&page=1&limit=20", { role: "ADMIN", pagination: true }),
      ok("Admin dashboard statistics", "GET", "/admin/dashboard/stats", { role: "ADMIN" }),
      ok("List audit log entries", "GET", "/admin/audit-logs?page=1&limit=20", { role: "ADMIN", pagination: true }),
      bad("Non-Admin cannot read audit logs", "GET", "/admin/audit-logs", 403, { role: "CUSTOMER" }),
      ok("List Admin categories", "GET", "/admin/categories?page=1&limit=20", { role: "ADMIN", pagination: true }),
      created("Create category from Admin operations", "POST", "/admin/categories", { role: "ADMIN", body: { name: "{{postmanAdminCategoryName}}", description: "Admin API test category" } }),
    ],
  },
  {
    name: "13 - Unauthenticated and authorization checks",
    description: "Uses noCookieBaseUrl (127.0.0.1 by default) so cookies stored for localhost do not silently authenticate these requests.",
    item: [
      bad("Unauthenticated current user", "GET", "/auth/me", 401, { prefix: "noCookieBaseUrl" }),
      bad("Unauthenticated booking creation", "POST", "/bookings", 401, { prefix: "noCookieBaseUrl", body: { technicianId: "{{technicianId}}", serviceId: "{{serviceId}}", date: "{{futureBookingAt}}" } }),
      bad("Invalid Bearer token", "GET", "/auth/me", 401, { prefix: "noCookieBaseUrl", headers: [{ key: "Authorization", value: "Bearer invalid-token" }] }),
      bad("Expired Bearer token", "GET", "/auth/me", 401, { prefix: "noCookieBaseUrl", headers: [{ key: "Authorization", value: "Bearer {{expiredAccessToken}}" }] }),
      bad("Technician-only service creation as Customer", "POST", "/services", 403, { role: "CUSTOMER", body: { categoryId: "{{categoryId}}", title: "Forbidden", price: 10, duration: 30 } }),
    ],
  },
];

const collection = {
  info: {
    _postman_id: collectionId,
    name: "FieldProBD Backend API - Local Testing",
    description: "Postman coverage for the implemented FieldProBD backend. Use only a local/disposable test database and Stripe test credentials. See docs/POSTMAN_TESTING.md for setup, order, and limitations.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [
    { key: "baseUrl", value: "http://localhost:5000/api/v1", type: "string" },
    { key: "bearerBaseUrl", value: "http://127.0.0.1:5000/api/v1", type: "string" },
    { key: "noCookieBaseUrl", value: "http://127.0.0.1:5000/api/v1", type: "string" },
  ],
  item: folders,
};

const environmentValues = [
  "baseUrl", "bearerBaseUrl", "noCookieBaseUrl", "accessToken", "refreshToken",
  "customerEmail", "customerPassword", "newCustomerPassword", "customerAccessToken", "customerId",
  "unverifiedEmail", "emailOtp", "passwordResetOtp", "technicianEmail", "technicianPassword",
  "technicianAccessToken", "technicianId", "adminEmail", "adminPassword", "adminAccessToken", "adminId",
  "otherCustomerEmail", "otherCustomerPassword", "otherCustomerAccessToken", "profileId", "otherProfileId",
  "otherTechnicianId", "categoryId", "postmanCategoryName", "postmanAdminCategoryName", "serviceId",
  "deleteServiceId", "nullDurationServiceId", "availabilityId", "otherAvailabilityId", "bookingId",
  "otherCustomerBookingId", "cancellableBookingId", "disposableBookingId", "completedBookingId", "reviewId",
  "otherPaymentId", "paymentId", "paymentUrl", "stripeSessionId", "stripeWebhookSecret", "expiredAccessToken",
  "stripeIdempotencyEventId", "targetUserId", "adminUserSearch", "futureBookingAt", "availabilityDay",
  "outsideAvailabilityAt",
].map((key) => ({ key, value: key === "baseUrl" ? "http://localhost:5000/api/v1" : key === "bearerBaseUrl" || key === "noCookieBaseUrl" ? "http://127.0.0.1:5000/api/v1" : "", type: "default", enabled: true }));

const environment = {
  id: environmentId,
  name: "FieldProBD Local / Disposable Test",
  values: environmentValues,
  _postman_variable_scope: "environment",
  _postman_exported_at: new Date().toISOString(),
  _postman_exported_using: "FieldProBD Postman package generator",
};

await mkdir("postman", { recursive: true });
await writeFile("postman/FieldProBD.postman_collection.json", `${JSON.stringify(collection, null, 2)}\n`);
await writeFile("postman/FieldProBD.local.postman_environment.json", `${JSON.stringify(environment, null, 2)}\n`);
console.log(`Generated ${folders.reduce((sum, folder) => sum + folder.item.length, 0)} requests in ${folders.length} folders.`);
