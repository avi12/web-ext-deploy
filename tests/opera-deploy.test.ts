import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deployToOpera } from "@/stores/opera/opera-deploy.js";

const { httpClient } = vi.hoisted(() => ({
  httpClient: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn()
  }
}));

vi.mock("@/http/client.js", () => ({ createHttpClient: () => httpClient }));

vi.mock("@/utils/zip.js", () => ({
  getExtJson: () =>
    Promise.resolve({
      name: "Example extension",
      version: "4.0.1"
    })
}));

const TWO_CHUNKS_IN_BYTES = 2 * 1024 * 1024;

const packageResponse = {
  data: {
    id: 123,
    slug: "example",
    name: "Example extension",
    type: "extension",
    versions: [],
    published_versions: [],
    developer: "Example developer",
    is_editable: true,
    app_id: "sanitized-app-id",
    category: {
      slug: "example",
      name: "Example"
    },
    warnings: [],
    unlisted: false,
    details_url: "https://example.invalid/details",
    is_published: true,
    available_auto_moderation: false,
    dev_promotional_image: null,
    is_extension: true,
    retirejs_warnings: []
  },
  status: 200,
  statusText: "OK"
};

// Ends the deployment right after the upload, which is all these tests look at
const verificationResponse = {
  data: {
    detail: "stopped by the test"
  },
  status: 400,
  statusText: "Bad Request"
};

describe("deployToOpera sticky session", () => {
  let directory: string;
  let zip: string;

  beforeEach(() => {
    vi.resetAllMocks();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "opera-deploy-"));
    zip = path.join(directory, "example.zip");
    fs.writeFileSync(zip, Buffer.alloc(TWO_CHUNKS_IN_BYTES));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true });
  });

  it.each(["INGRESSCOOKIE_API", "INGRESSCOOKIE_API_V2"])(
    "sends %s from the first chunk with every later upload request",
    async cookieName => {
      httpClient.get.mockResolvedValue(packageResponse);
      httpClient.post
        .mockResolvedValueOnce({
          data: "",
          status: 200,
          statusText: "OK",
          setCookies: ["unrelated=1; Path=/", `${cookieName}=pod-a; Path=/; Secure; HttpOnly`]
        })
        .mockResolvedValueOnce({
          data: "",
          status: 200,
          statusText: "OK"
        })
        .mockResolvedValueOnce(verificationResponse);

      const deployment = deployToOpera({
        options: {
          sessionid: "session",
          csrftoken: "token",
          packageId: 123,
          zip
        }
      });

      await expect(deployment).rejects.toThrow("stopped by the test");
      const sentRequests = httpClient.post.mock.calls.map(([endpoint, , options]) => [
        endpoint,
        options.headers.Cookie
      ]);
      const authCookies = "csrftoken=token; sessionid=session";
      expect(sentRequests).toEqual([
        ["file-upload/", authCookies],
        ["file-upload/", `${authCookies}; ${cookieName}=pod-a`],
        ["developer/package-versions/", `${authCookies}; ${cookieName}=pod-a`]
      ]);
    }
  );
});
