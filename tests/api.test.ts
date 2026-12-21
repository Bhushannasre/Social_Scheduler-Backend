/**
 * API integration tests: run against a RUNNING server and a TEST database.
 *
 *   1. Start MongoDB (e.g. `docker run -d -p 27017:27017 mongo:7`)
 *   2. Start the API with test values, e.g. (PowerShell):
 *        $env:MONGODB_URI="mongodb://localhost:27017/sched_test"; $env:PORT="8077"; npm run server
 *   3. In another terminal:
 *        $env:API_URL="http://localhost:8077"; $env:MONGODB_URI="mongodb://localhost:27017/sched_test"; npm run test:api
 *
 * Use a dummy ZERNIO_API_KEY for the server: the "due post" test expects publishing to FAIL
 * and checks that the failure reason is stored.
 */
import mongoose from "mongoose";

const API = process.env.API_URL || "http://localhost:8077";
const DB = process.env.MONGODB_URI || "mongodb://localhost:27017/sched_test";

// Safety: this script deletes data, so it only runs on a database whose name contains "test"
const dbName = new URL(DB.replace("mongodb+srv://", "http://").replace("mongodb://", "http://")).pathname.slice(1);
if (!/test/i.test(dbName)) {
  console.error(`Refusing to run: database "${dbName}" does not look like a test database.`);
  process.exit(1);
}

let passed = 0;
let failed = 0;
const check = (ok: boolean, name: string, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(API + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, data };
};

const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString();

(async () => {
  // Health
  let r = await call("GET", "/api/health");
  check(r.status === 200 && r.data?.db === "connected", "health endpoint reports DB connected");

  // Auth
  const email = `tester+${Date.now()}@example.com`;
  r = await call("POST", "/api/auth/register", { name: "Test User", email, password: "secret123" });
  const token: string = r.data?.token;
  const userId: string = r.data?._id;
  check(r.status === 201 && !!token, "register returns a JWT");
  r = await call("POST", "/api/auth/login", { email, password: "wrong" });
  check(r.status === 401, "wrong password is rejected");
  r = await call("GET", "/api/posts");
  check(r.status === 401, "private route needs a token");

  // Connected accounts (normally created by the Zernio OAuth sync)
  await mongoose.connect(DB);
  const db = mongoose.connection.db!;
  await db.collection("accounts").insertMany(
    ["twitter", "linkedin"].map((p) => ({
      user: new mongoose.Types.ObjectId(userId),
      platform: p,
      handle: "@tester",
      zernioAccountId: `test_${p}_${Date.now()}`,
      status: "connected",
    }))
  );

  // Platform-aware scheduling
  r = await call(
    "POST",
    "/api/posts",
    {
      content: "General copy",
      platforms: ["twitter", "linkedin"],
      scheduledFor: inDays(3),
      platformContent: { twitter: "Short X post #launch", linkedin: "Longer LinkedIn post", facebook: "not selected" },
    },
    token
  );
  const postId = r.data?._id;
  check(
    r.status === 201 && r.data?.platformContent?.twitter === "Short X post #launch" && !r.data?.platformContent?.facebook,
    "schedule keeps per-platform text and drops unselected platforms"
  );
  r = await call("POST", "/api/posts", { content: "x", platforms: ["twitter"], scheduledFor: inDays(1), platformContent: { twitter: "a".repeat(281) } }, token);
  check(r.status === 400 && /280/.test(r.data?.message), "X text over 280 characters is rejected", r.data?.message);

  // Rescheduling
  r = await call("PATCH", `/api/posts/${postId}`, { scheduledFor: inDays(5) }, token);
  check(r.status === 200 && !!r.data?.platformContent?.linkedin, "reschedule works and keeps per-platform text");
  r = await call("PATCH", `/api/posts/${postId}`, { scheduledFor: inDays(-1) }, token);
  check(r.status === 400, "reschedule into the past is rejected");
  r = await call("PATCH", "/api/posts/000000000000000000000000", { scheduledFor: inDays(2) }, token);
  check(r.status === 404, "unknown post returns 404");

  // Another user cannot touch this post
  const other = await call("POST", "/api/auth/register", { name: "Other", email: `other+${Date.now()}@example.com`, password: "secret123" });
  r = await call("PATCH", `/api/posts/${postId}`, { scheduledFor: inDays(4) }, other.data.token);
  check(r.status === 404, "a different user cannot reschedule someone else's post");

  // Scheduler: a due post with a dummy Zernio key must end as failed WITH a reason
  r = await call("POST", "/api/posts", { content: "due soon", platforms: ["twitter"], scheduledFor: new Date(Date.now() + 2000).toISOString() }, token);
  const dueId = r.data?._id;
  let due: any;
  for (let i = 0; i < 24; i++) {
    await new Promise((x) => setTimeout(x, 5000));
    due = (await call("GET", "/api/posts", undefined, token)).data.find((p: any) => p._id === dueId);
    if (due?.status !== "scheduled") break;
  }
  check(due?.status === "failed" && !!due?.error, "scheduler marks a failed publish and stores the reason", due?.error);
  r = await call("PATCH", `/api/posts/${dueId}`, { scheduledFor: inDays(2) }, token);
  check(r.status === 200 && r.data?.status === "scheduled" && !r.data?.error, "rescheduling a failed post re-queues it");

  // Analytics
  r = await call("GET", "/api/analytics?days=30", undefined, token);
  check(r.status === 200 && Array.isArray(r.data?.events) && r.data?.totals?.failed >= 0, "analytics returns totals and events");
  check(r.data?.engagement?.available === false && !!r.data?.engagement?.reason, "engagement explains why it is unavailable", r.data?.engagement?.reason);
  r = await call("GET", "/api/analytics?days=999", undefined, token);
  check(r.data?.range?.days === 30, "invalid analytics range falls back to 30 days");

  await mongoose.disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
