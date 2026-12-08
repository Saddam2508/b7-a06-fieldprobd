import os from "node:os";

if (process.env.TEST_DATABASE_URL) {
  const testDatabaseUrl = new URL(process.env.TEST_DATABASE_URL);
  if (!/(^|[_-])test([_-]|$)/i.test(decodeURIComponent(testDatabaseUrl.pathname))) {
    throw new Error("TEST_DATABASE_URL must point to a disposable database whose name includes 'test'");
  }
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

try {
  os.userInfo();
} catch {
  // tsx asks for the current user's temporary-directory suffix on Windows.
  // Some managed runners reject libuv's user lookup, so keep tests runnable.
  os.userInfo = () => ({
    uid: -1,
    gid: -1,
    username: process.env.USERNAME || "fieldprobd-test",
    homedir: process.env.USERPROFILE || process.cwd(),
    shell: null,
  });
}
