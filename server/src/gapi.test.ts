import { test } from "node:test";
import assert from "node:assert/strict";

type UpdatePhoto = () => Promise<unknown>;
type GapiModule = typeof import("./gapi");

function httpError(status: number, headers?: Record<string, string>): Error {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: { status, headers },
  });
}

/**
 * Load `gapi` with a stubbed `googleapis` module. The retry helper is exercised
 * via real calls to `updateContactPhoto`; a `Retry-After: 0` header keeps the
 * transient cases instant.
 */
function loadGapiWith(updateContactPhoto: UpdatePhoto): GapiModule {
  return loadGapiWithGoogle({
    people: () => ({ people: { updateContactPhoto } }),
  });
}

function loadGapiWithGoogle(google: object): GapiModule {
  const googleapisPath = require.resolve("googleapis");
  require.cache[googleapisPath] = {
    exports: { google },
  } as NodeModule;

  delete require.cache[require.resolve("./gapi")];
  return require("./gapi") as GapiModule;
}

function restoreGoogleapis(original: NodeModule | undefined): void {
  const googleapisPath = require.resolve("googleapis");
  if (original) {
    require.cache[googleapisPath] = original;
  } else {
    delete require.cache[googleapisPath];
  }
  delete require.cache[require.resolve("./gapi")];
}

test("restoreOAuth2Client validates saved Google tokens", async (t) => {
  const original = require.cache[require.resolve("googleapis")];
  const loadWithRefresh = (getAccessToken: () => Promise<unknown>) =>
    loadGapiWithGoogle({
      auth: {
        OAuth2: class {
          credentials: Record<string, unknown> = {};
          setCredentials(tokens: Record<string, unknown>) {
            this.credentials = tokens;
          }
          async getAccessToken() {
            // Like google-auth-library, trust a set access token without
            // contacting Google (expiry checks omitted).
            if (this.credentials.access_token) return;
            await getAccessToken.call(this);
          }
        },
      },
    });

  try {
    await t.test("returns a client with refreshed credentials", async () => {
      const { restoreOAuth2Client } = loadWithRefresh(async function (this: any) {
        this.credentials = { ...this.credentials, access_token: "new" };
      });

      const client = await restoreOAuth2Client({ refresh_token: "r" });
      assert.deepEqual(client?.credentials, {
        refresh_token: "r",
        access_token: "new",
      });
    });

    await t.test("returns undefined when Google rejects the login", async () => {
      const { restoreOAuth2Client } = loadWithRefresh(async () => {
        throw httpError(400);
      });

      assert.equal(await restoreOAuth2Client({ refresh_token: "r" }), undefined);
    });

    await t.test("checks with Google despite an unexpired saved access token", async () => {
      const { restoreOAuth2Client } = loadWithRefresh(async () => {
        throw httpError(400);
      });

      const restored = await restoreOAuth2Client({
        refresh_token: "r",
        access_token: "revoked",
        expiry_date: Date.now() + 60 * 60 * 1000,
      });
      assert.equal(restored, undefined);
    });

    await t.test("rethrows transient failures", async () => {
      const error = Object.assign(new Error("socket hang up"), {
        code: "ECONNRESET",
      });
      const { restoreOAuth2Client } = loadWithRefresh(async () => {
        throw error;
      });

      await assert.rejects(restoreOAuth2Client({ refresh_token: "r" }), error);
    });
  } finally {
    restoreGoogleapis(original);
  }
});

test("updateContactPhoto retries transient Google failures", async (t) => {
  const googleapisPath = require.resolve("googleapis");
  const originalGoogleapis = require.cache[googleapisPath];

  try {
    await t.test("succeeds after a transient 503", async () => {
      let calls = 0;
      const { updateContactPhoto } = loadGapiWith(async () => {
        calls++;
        if (calls === 1) throw httpError(503, { "retry-after": "0" });
        return {};
      });

      await updateContactPhoto({} as any, "people/1", "cGhvdG8=");
      assert.equal(calls, 2);
    });

    await t.test("retries rate limiting (429)", async () => {
      let calls = 0;
      const { updateContactPhoto } = loadGapiWith(async () => {
        calls++;
        if (calls === 1) throw httpError(429, { "retry-after": "0" });
        return {};
      });

      await updateContactPhoto({} as any, "people/1", "cGhvdG8=");
      assert.equal(calls, 2);
    });

    await t.test("does not retry non-transient failures", async () => {
      const error = httpError(400);
      let calls = 0;
      const { updateContactPhoto } = loadGapiWith(async () => {
        calls++;
        throw error;
      });

      await assert.rejects(
        updateContactPhoto({} as any, "people/1", "cGhvdG8="),
        error
      );
      assert.equal(calls, 1);
    });

    await t.test("gives up after repeated transient failures", async () => {
      let calls = 0;
      const { updateContactPhoto } = loadGapiWith(async () => {
        calls++;
        throw httpError(503, { "retry-after": "0" });
      });

      await assert.rejects(updateContactPhoto({} as any, "people/1", "cGhvdG8="));
      assert.equal(calls, 5);
    });
  } finally {
    if (originalGoogleapis) {
      require.cache[googleapisPath] = originalGoogleapis;
    } else {
      delete require.cache[googleapisPath];
    }
    delete require.cache[require.resolve("./gapi")];
  }
});
