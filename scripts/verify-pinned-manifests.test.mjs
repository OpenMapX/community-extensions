import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fetchManifestText, verifyPinnedManifests } from "./verify-pinned-manifests.mjs";

const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const manifestText = (services) =>
  JSON.stringify({ id: "pinned-ext", name: "Pinned", version: "1.2.3", platform: "1.0", services });
const pinnedFor = (text) => ({
  id: "pinned-ext",
  name: "Pinned",
  version: "1.2.3",
  manifest: "https://example.test/extension.json",
  manifestSha256: sha(text),
});

test("checks every pinned entry and skips moving and inline ones", async () => {
  const good = manifestText([
    { repo: "https://github.com/you/a", ref: "a".repeat(40), service: "svc" },
  ]);
  const tagged = manifestText([
    { repo: "https://github.com/you/b", ref: "v1.0.0", service: "svc" },
  ]).replace("pinned-ext", "tagged-ext");
  const catalogText = JSON.stringify({
    schemaVersion: 1,
    extensions: [
      { ...pinnedFor(good), manifest: "https://example.test/good.json" },
      {
        id: "tagged-ext",
        name: "Tagged",
        version: "1.2.3",
        manifest: "https://example.test/tagged.json",
        manifestSha256: sha(tagged),
      },
      {
        id: "moving-ext",
        name: "Moving",
        manifest: "https://github.com/you/c/releases/latest/download/extension.json",
      },
      {
        id: "inline-ext",
        name: "Inline",
        version: "1.0.0",
        integrations: [
          { artifact: "https://example.test/a.tar.gz", sha256: "b".repeat(64), id: "inline-a" },
        ],
      },
    ],
  });
  const fetched = [];
  const errors = await verifyPinnedManifests(catalogText, async (url) => {
    fetched.push(url);
    return url.endsWith("good.json") ? good : tagged;
  });
  assert.deepEqual(fetched, [
    "https://example.test/good.json",
    "https://example.test/tagged.json",
  ]);
  assert.deepEqual(errors, [
    'tagged-ext: service "svc" must pin ref to a 40-character commit, not "v1.0.0"',
  ]);
});

test("reports a manifest that cannot be fetched", async () => {
  const text = manifestText([]);
  const catalogWithOnePinnedEntry = JSON.stringify({
    schemaVersion: 1,
    extensions: [pinnedFor(text)],
  });
  const errors = await verifyPinnedManifests(catalogWithOnePinnedEntry, async () => {
    throw new Error("HTTP 404");
  });
  assert.deepEqual(errors, ["pinned-ext: manifest could not be fetched: HTTP 404"]);
});

test("checks both stable and pre-release pinned entries for an id", async () => {
  const stableText = manifestText([
    { repo: "https://github.com/you/a", ref: "a".repeat(40), service: "svc" },
  ]);
  const preText = JSON.stringify({
    id: "pinned-ext",
    name: "Pinned",
    version: "1.3.0-rc.1",
    platform: "1.0",
    services: [{ repo: "https://github.com/you/a", ref: "b".repeat(40), service: "svc" }],
  });
  const catalogText = JSON.stringify({
    schemaVersion: 1,
    extensions: [
      { ...pinnedFor(stableText), manifest: "https://example.test/v1.2.3/extension.json" },
      {
        id: "pinned-ext",
        name: "Pinned",
        version: "1.3.0-rc.1",
        prerelease: true,
        manifest: "https://example.test/v1.3.0-rc.1/extension.json",
        manifestSha256: sha(preText),
      },
    ],
  });
  const fetched = [];
  const errors = await verifyPinnedManifests(catalogText, async (url) => {
    fetched.push(url);
    return url.includes("v1.2.3") ? stableText : preText;
  });
  assert.deepEqual(fetched, [
    "https://example.test/v1.2.3/extension.json",
    "https://example.test/v1.3.0-rc.1/extension.json",
  ]);
  assert.deepEqual(errors, []);
});

test("rejects invalid catalog JSON without fetching", async () => {
  let called = false;
  const errors = await verifyPinnedManifests("{bad json", async () => {
    called = true;
    return "";
  });
  assert.equal(called, false);
  assert.match(errors.join("\n"), /not valid JSON/);
});

test("fetchManifestText rejects non-https and invalid URLs", async () => {
  await assert.rejects(
    fetchManifestText("http://example.test/extension.json"),
    /https/,
  );
  await assert.rejects(
    fetchManifestText("file:///etc/passwd"),
    /https/,
  );
  await assert.rejects(
    fetchManifestText("not a url"),
    /https|Invalid URL/i,
  );
});

test("fetchManifestText follows https redirects and preserves exact UTF-8 text", async () => {
  const expected = '{\n  "name": "Straße"\n}\n';
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, redirect: init.redirect });
    if (url === "https://github.com/org/repo/releases/download/v1.0.0/extension.json") {
      return new Response(null, {
        status: 302,
        headers: { location: "https://objects.githubusercontent.com/file/extension.json" },
      });
    }
    return new Response(expected, { status: 200 });
  };

  const result = await fetchManifestText(
    "https://github.com/org/repo/releases/download/v1.0.0/extension.json",
    { fetchImpl: fakeFetch },
  );
  assert.equal(result, expected);
  assert.deepEqual(calls, [
    {
      url: "https://github.com/org/repo/releases/download/v1.0.0/extension.json",
      method: "GET",
      redirect: "manual",
    },
    {
      url: "https://objects.githubusercontent.com/file/extension.json",
      method: "GET",
      redirect: "manual",
    },
  ]);
});

test("fetchManifestText rejects non-2xx statuses, http redirect downgrades and redirect loops", async () => {
  await assert.rejects(
    fetchManifestText("https://example.test/missing.json", {
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    }),
    /HTTP 404/,
  );

  await assert.rejects(
    fetchManifestText("https://example.test/start.json", {
      fetchImpl: async () =>
        new Response(null, { status: 302, headers: { location: "http://example.test/downgraded.json" } }),
    }),
    /https/,
  );

  await assert.rejects(
    fetchManifestText("https://example.test/loop.json", {
      fetchImpl: async () =>
        new Response(null, { status: 302, headers: { location: "https://example.test/loop.json" } }),
    }),
    /too many redirects/,
  );
});

test("fetchManifestText enforces the 1 MiB response size limit", async () => {
  const limit = 1024 * 1024;
  const exactPayload = "a".repeat(limit);
  const okResult = await fetchManifestText("https://example.test/exact.json", {
    fetchImpl: async () => new Response(exactPayload, { status: 200 }),
  });
  assert.equal(okResult.length, limit);

  await assert.rejects(
    fetchManifestText("https://example.test/header-too-big.json", {
      fetchImpl: async () =>
        new Response("small", {
          status: 200,
          headers: { "content-length": String(limit + 1) },
        }),
    }),
    /exceeds/,
  );

  const oversizedStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(600 * 1024));
      controller.enqueue(new Uint8Array(600 * 1024));
      controller.close();
    },
  });
  await assert.rejects(
    fetchManifestText("https://example.test/stream-too-big.json", {
      fetchImpl: async () => new Response(oversizedStream, { status: 200 }),
    }),
    /exceeds/,
  );
});

test("fetchManifestText aborts requests that exceed the timeout", async () => {
  await assert.rejects(
    fetchManifestText("https://example.test/slow.json", {
      timeoutMs: 25,
      fetchImpl: async (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(init.signal.reason ?? new Error("aborted"));
          });
        }),
    }),
    /timed out/,
  );
});
