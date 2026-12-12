import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createGuestCookieSession,
  createVerifiedOtpCookieSession,
  loadTestEnv,
  type TestCookieSession,
  type VerifiedOtpCookieSession,
} from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3101;
const TEST_ORIGIN = `http://127.0.0.1:${TEST_PORT}`;

interface SessionActorPayload {
  user_id: string;
  role: string;
  is_guest: boolean;
  is_verified: boolean;
  email: string | null;
  is_admin: boolean;
  staff: unknown[];
}

interface SessionSuccessResponse {
  data: {
    actor: SessionActorPayload;
  };
  request_id: string;
}

interface ErrorResponse {
  error: {
    code: string;
    message: string;
    retryable: boolean;
    fields?: Record<string, string>;
  };
  request_id: string;
}

describe("M2 session & HTTP boundary", () => {
  let server: TestServer | undefined;
  let guestSession: TestCookieSession | undefined;
  let verifiedSession: VerifiedOtpCookieSession | undefined;

  beforeAll(async () => {
    loadTestEnv();
    server = await startTestServer(TEST_PORT);
    guestSession = await createGuestCookieSession();
    verifiedSession = await createVerifiedOtpCookieSession("m2-session");
  }, 60_000);

  afterAll(async () => {
    await Promise.allSettled([
      guestSession?.cleanup(),
      verifiedSession?.cleanup(),
      server?.stop(),
    ]);
  }, 60_000);

  it("anonymousIsGuest", async () => {
    if (!server || !guestSession) {
      throw new Error("Test fixture belum siap");
    }

    const getRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Cookie: guestSession.cookieHeader,
      },
    });
    expect(getRes.status).toBe(200);

    const getBody = (await getRes.json()) as SessionSuccessResponse;
    expect(getBody.data.actor).toEqual({
      user_id: guestSession.userId,
      role: "guest",
      is_guest: true,
      is_verified: false,
      email: null,
      is_admin: false,
      staff: [],
    });
    expect(typeof getBody.request_id).toBe("string");

    const postRes = await fetch(`${server.url}/api/v1/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guestSession.cookieHeader,
      },
      body: JSON.stringify({ check_verified: true }),
    });
    expect(postRes.status).toBe(403);

    const postBody = (await postRes.json()) as ErrorResponse;
    expect(postBody.error.code).toBe("VERIFICATION_REQUIRED");
  });

  it("emailOtpVerified", async () => {
    if (!server || !verifiedSession) {
      throw new Error("Test fixture belum siap");
    }

    const getRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Cookie: verifiedSession.cookieHeader,
      },
    });
    expect(getRes.status).toBe(200);

    const getBody = (await getRes.json()) as SessionSuccessResponse;
    expect(getBody.data.actor).toEqual({
      user_id: verifiedSession.userId,
      role: "customer",
      is_guest: false,
      is_verified: true,
      email: verifiedSession.email,
      is_admin: false,
      staff: [],
    });

    const postRes = await fetch(`${server.url}/api/v1/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: verifiedSession.cookieHeader,
      },
      body: JSON.stringify({ check_verified: true }),
    });
    expect(postRes.status).toBe(200);

    const postBody = (await postRes.json()) as SessionSuccessResponse;
    expect(postBody.data.actor.is_verified).toBe(true);
    expect(postBody.data.actor.role).toBe("customer");
  });

  it("rejectForeignOrigin", async () => {
    if (!server || !verifiedSession) {
      throw new Error("Test fixture belum siap");
    }

    const res = await fetch(`${server.url}/api/v1/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://asing.example.test",
        Cookie: verifiedSession.cookieHeader,
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);

    const body = (await res.json()) as ErrorResponse;
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("invalidSession401", async () => {
    if (!server) {
      throw new Error("Test fixture belum siap");
    }

    const forgedCookieRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Cookie: "sb-fcfmkvbmsphvoxromeww-auth-token=forged-invalid-cookie",
      },
    });
    expect(forgedCookieRes.status).toBe(401);
    const forgedCookieBody = (await forgedCookieRes.json()) as ErrorResponse;
    expect(forgedCookieBody.error.code).toBe("AUTH_REQUIRED");

    const invalidBearerRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Authorization: "Bearer invalid.jwt.token",
      },
    });
    expect(invalidBearerRes.status).toBe(401);
    const invalidBearerBody = (await invalidBearerRes.json()) as ErrorResponse;
    expect(invalidBearerBody.error.code).toBe("AUTH_REQUIRED");
  });

  it("noStore", async () => {
    if (!server || !verifiedSession) {
      throw new Error("Test fixture belum siap");
    }

    const okRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Cookie: verifiedSession.cookieHeader,
      },
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control") ?? "").toContain("no-store");

    const unauthRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
    });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control") ?? "").toContain("no-store");

    const callbackRes = await fetch(
      `${server.url}/auth/callback?next=/wallet`,
      {
        method: "GET",
        redirect: "manual",
      },
    );
    expect(callbackRes.status).toBeGreaterThanOrEqual(300);
    expect(callbackRes.status).toBeLessThan(400);
    expect(callbackRes.headers.get("cache-control") ?? "").toContain(
      "no-store",
    );
  });

  it("roleBodySpoofingRejected", async () => {
    if (!server || !guestSession) {
      throw new Error("Test fixture belum siap");
    }

    const spoofRes = await fetch(`${server.url}/api/v1/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guestSession.cookieHeader,
      },
      body: JSON.stringify({ role: "admin", is_guest: false }),
    });
    expect(spoofRes.status).toBe(400);

    const spoofBody = (await spoofRes.json()) as ErrorResponse;
    expect(spoofBody.error.code).toBe("INVALID_INPUT");

    const checkRes = await fetch(`${server.url}/api/v1/session`, {
      method: "GET",
      headers: {
        Cookie: guestSession.cookieHeader,
      },
    });
    expect(checkRes.status).toBe(200);

    const checkBody = (await checkRes.json()) as SessionSuccessResponse;
    expect(checkBody.data.actor.role).toBe("guest");
    expect(checkBody.data.actor.is_guest).toBe(true);
    expect(checkBody.data.actor.is_admin).toBe(false);
  });
});
