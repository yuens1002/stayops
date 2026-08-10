/**
 * Portfolio import — rehostPhotos unit invariants (amendment 2026-08-09).
 *
 * Fully offline: @vercel/blob `put` is mocked and global `fetch` is stubbed, so
 * NO real network is touched. Two behaviors are pinned:
 *   1. no BLOB_READ_WRITE_TOKEN → returns [] without throwing, and never calls
 *      `put`/`fetch` (an import must succeed before Blob is provisioned).
 *   2. token set → each source URL is fetched and re-uploaded to Blob under the
 *      `unit-photos/<ref>/…` key with public access, returning the Blob URLs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { putMock, readFileMock } = vi.hoisted(() => ({
  putMock: vi.fn(),
  readFileMock: vi.fn(),
}));
vi.mock("@vercel/blob", () => ({ put: putMock }));
vi.mock("node:fs/promises", () => ({ readFile: readFileMock }));

import { rehostLocalPhotos, rehostPhotos } from "@/lib/portfolio/rehostPhotos";

const TOKEN_KEY = "BLOB_READ_WRITE_TOKEN";
const SOURCE_URLS = [
  "https://cdn.example.com/listing/photo-1.jpg",
  "https://cdn.example.com/listing/photo-2.jpg",
];

let savedToken: string | undefined;

beforeEach(() => {
  savedToken = process.env[TOKEN_KEY];
  putMock.mockReset();
  readFileMock.mockReset();
  vi.unstubAllGlobals();
});

afterEach(() => {
  if (savedToken === undefined) {
    delete process.env[TOKEN_KEY];
  } else {
    process.env[TOKEN_KEY] = savedToken;
  }
  vi.unstubAllGlobals();
});

describe("rehostPhotos", () => {
  it("returns [] without throwing (and never uploads) when the token is unset", async () => {
    delete process.env[TOKEN_KEY];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await rehostPhotos(SOURCE_URLS, "unit-ref-a");

    expect(result).toEqual([]);
    expect(putMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches and rehosts each source URL into Blob when the token is set", async () => {
    process.env[TOKEN_KEY] = "vercel_blob_rw_test_token";

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: { get: () => "image/jpeg" },
        blob: async () => new Blob(["fake-image-bytes"], { type: "image/jpeg" }),
      })),
    );
    putMock.mockImplementation(async (pathname: string) => ({
      url: `https://blob.example.com/${pathname}`,
    }));

    const result = await rehostPhotos(SOURCE_URLS, "unit-ref-a");

    expect(result).toHaveLength(2);
    expect(putMock).toHaveBeenCalledTimes(2);
    // Every stored photo is a Blob URL derived from our key prefix.
    for (const photo of result) {
      expect(photo.url).toContain("unit-photos/unit-ref-a/");
    }
    // put is called with public access under the unit-photos/<ref>/ prefix.
    const [pathname, , options] = putMock.mock.calls[0];
    expect(pathname).toMatch(/^unit-photos\/unit-ref-a\//);
    expect(options).toMatchObject({ access: "public", contentType: "image/jpeg" });
  });

  it("skips a source that fails to fetch without aborting the rest", async () => {
    process.env[TOKEN_KEY] = "vercel_blob_rw_test_token";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("photo-1.jpg")) {
          return { ok: false, status: 404, headers: { get: (): string | null => null } };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: (): string | null => "image/jpeg" },
          blob: async () => new Blob(["ok"], { type: "image/jpeg" }),
        };
      }),
    );
    putMock.mockImplementation(async (pathname: string) => ({
      url: `https://blob.example.com/${pathname}`,
    }));

    const result = await rehostPhotos(SOURCE_URLS, "unit-ref-a");

    // Only the reachable photo is rehosted; the 404 is skipped, not thrown.
    expect(result).toHaveLength(1);
    expect(putMock).toHaveBeenCalledTimes(1);
  });
});

describe("rehostLocalPhotos (content-addressed dedup)", () => {
  const asBlobUrl = async (pathname: string) => ({
    url: `https://blob.example.com/${pathname}`,
  });

  it("returns [] and never reads/uploads when the token is unset", async () => {
    delete process.env[TOKEN_KEY];
    const result = await rehostLocalPhotos(["/p/a.jpg"], new Map());
    expect(result).toEqual([]);
    expect(putMock).not.toHaveBeenCalled();
    expect(readFileMock).not.toHaveBeenCalled();
  });

  it("uploads each unique image once under a content-addressed public key", async () => {
    process.env[TOKEN_KEY] = "vercel_blob_rw_test_token";
    readFileMock.mockImplementation(async (p: string) =>
      Buffer.from(p.endsWith("b.avif") ? "bee-bytes" : "aaa-bytes"),
    );
    putMock.mockImplementation(asBlobUrl);

    const result = await rehostLocalPhotos(["/p/a.avif", "/p/b.avif"], new Map());

    expect(result).toHaveLength(2);
    expect(putMock).toHaveBeenCalledTimes(2);
    // key is unit-photos/<sha256>.<ext>, uploaded public
    const [pathname, , options] = putMock.mock.calls[0];
    expect(pathname).toMatch(/^unit-photos\/[a-f0-9]{64}\.avif$/);
    expect(options).toMatchObject({ access: "public", contentType: "image/avif" });
  });

  it("skips a byte-identical copy within one folder (no second upload)", async () => {
    process.env[TOKEN_KEY] = "vercel_blob_rw_test_token";
    readFileMock.mockImplementation(async () => Buffer.from("identical"));
    putMock.mockImplementation(asBlobUrl);

    const result = await rehostLocalPhotos(["/p/a.jpg", "/p/copy-of-a.jpg"], new Map());

    expect(result).toHaveLength(1); // the duplicate is not listed twice
    expect(putMock).toHaveBeenCalledTimes(1);
  });

  it("dedupes a photo shared across units via the caller-owned cache", async () => {
    process.env[TOKEN_KEY] = "vercel_blob_rw_test_token";
    readFileMock.mockImplementation(async () => Buffer.from("shared-across-units"));
    putMock.mockImplementation(asBlobUrl);

    const cache = new Map<string, string>();
    const a = await rehostLocalPhotos(["/unitA/x.jpg"], cache);
    const b = await rehostLocalPhotos(["/unitB/x.jpg"], cache);

    // Same content in two units → one Blob object, both point at the same URL.
    expect(putMock).toHaveBeenCalledTimes(1);
    expect(a[0].url).toBe(b[0].url);
    expect(cache.size).toBe(1);
  });
});
