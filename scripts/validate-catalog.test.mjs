import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { pinnedManifestErrors, validateCatalog } from "./validate-catalog.mjs";

const entry = {
  id: "my-extension",
  name: "My Extension",
  manifest: "https://github.com/you/my-extension/releases/latest/download/extension.json",
};
const catalog = (value) => ({ schemaVersion: 1, extensions: [entry], ...value });
const ok = (value) => assert.deepEqual(validateCatalog(JSON.stringify(value)), []);
const bad = (value, pattern) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const errors = validateCatalog(text);
  assert.ok(errors.length > 0, `expected ${text} to be rejected`);
  assert.match(errors.join("\n"), pattern);
};

test("accepts a manifest entry, an inline entry and control lists", () => {
  ok(catalog({}));
  ok(catalog({ removed: [], critical: [{ id: "bad-ext", maxVersion: "1.2.0" }] }));
  ok(
    catalog({
      extensions: [
        {
          id: "inline-ext",
          name: "Inline",
          version: "1.0.0",
          integrations: [
            { artifact: "https://example.test/a.tar.gz", sha256: "a".repeat(64), id: "inline-a" },
          ],
        },
      ],
    }),
  );
});

test("accepts a pinned manifest entry with its version and digest", () => {
  const pinned = {
    id: "pinned-ext",
    name: "Pinned",
    version: "1.2.3",
    manifest: "https://github.com/you/pinned-ext/releases/download/v1.2.3/extension.json",
    manifestSha256: "c".repeat(64),
  };
  ok(catalog({ extensions: [pinned] }));
  bad(catalog({ extensions: [{ ...pinned, version: undefined }] }), /version is required for a pinned/);
  bad(catalog({ extensions: [{ ...pinned, manifestSha256: "c".repeat(63) }] }), /64-character/);
  bad(
    catalog({
      extensions: [
        {
          ...pinned,
          manifest: "https://github.com/you/pinned-ext/releases/latest/download/extension.json",
        },
      ],
    }),
    /releases\/latest/,
  );
  bad(catalog({ extensions: [{ ...entry, version: "1.0.0" }] }), /without manifestSha256/);
  bad(catalog({ extensions: [{ ...pinned, minPlatform: "1.0" }] }), /minPlatform/);
});

test("accepts only the versioned object form", () => {
  bad([entry], /JSON object/);
  bad({ extensions: [entry] }, /schemaVersion/);
  bad({ schemaVersion: 2, extensions: [entry] }, /schemaVersion/);
  bad(catalog({ extentions: [] }), /unknown top-level key/);
});

test("applies the component id grammar and semantic versions", () => {
  bad(catalog({ extensions: [{ ...entry, id: "my--ext" }] }), /id must be/);
  bad(catalog({ extensions: [{ ...entry, id: "x".repeat(49) }] }), /id must be/);
  bad(
    catalog({
      extensions: [
        {
          id: "inline-ext",
          name: "Inline",
          version: "1.0",
          services: [{ repo: "https://github.com/you/repo", service: "svc-" }],
        },
      ],
    }),
    /semantic version[\s\S]*service id/,
  );
  bad(catalog({ critical: [{ id: "bad-ext", maxVersion: "latest" }] }), /maxVersion/);
});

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

test("accepts a pinned manifest whose services name full commits", () => {
  const text = manifestText([
    { repo: "https://github.com/you/pinned-ext", ref: "a".repeat(40), service: "svc" },
  ]);
  assert.deepEqual(pinnedManifestErrors(pinnedFor(text), text), []);
  assert.deepEqual(
    pinnedManifestErrors({ ...pinnedFor(text), manifestSha256: sha(text).toUpperCase() }, text),
    [],
  );
});

test("rejects a tag, a short hash and a missing ref", () => {
  for (const ref of ["v1.2.3", "a".repeat(7), "A".repeat(40), "a".repeat(41), undefined]) {
    const text = manifestText([
      { repo: "https://github.com/you/pinned-ext", ...(ref ? { ref } : {}), service: "svc" },
    ]);
    assert.match(
      pinnedManifestErrors(pinnedFor(text), text).join("\n"),
      /service "svc" must pin ref to a 40-character commit/,
    );
  }
  const secondUnpinned = manifestText([
    { repo: "https://github.com/you/pinned-ext", ref: "a".repeat(40), service: "svc-one" },
    { repo: "https://github.com/you/pinned-ext", ref: "v1.2.3", service: "svc-two" },
  ]);
  assert.match(
    pinnedManifestErrors(pinnedFor(secondUnpinned), secondUnpinned).join("\n"),
    /service "svc-two" must pin ref to a 40-character commit/,
  );
  const nonArrayServices = manifestText("not-an-array");
  assert.match(
    pinnedManifestErrors(pinnedFor(nonArrayServices), nonArrayServices).join("\n"),
    /manifest services must be an array/,
  );
  const missingRefText = manifestText([{ repo: "https://github.com/you/pinned-ext", service: "svc" }]);
  assert.match(
    pinnedManifestErrors(pinnedFor(missingRefText), missingRefText).join("\n"),
    /not undefined/,
  );
});

test("rejects bytes that differ from the pinned digest, and a different id or version", () => {
  const text = manifestText([]);
  assert.match(
    pinnedManifestErrors({ ...pinnedFor(text), manifestSha256: "c".repeat(64) }, text).join("\n"),
    /do not match manifestSha256/,
  );
  assert.match(
    pinnedManifestErrors({ ...pinnedFor(text), id: "other" }, text).join("\n"),
    /manifest id "pinned-ext" does not match/,
  );
  assert.match(
    pinnedManifestErrors({ ...pinnedFor(text), version: "1.2.4" }, text).join("\n"),
    /manifest version "1.2.3" does not match/,
  );
  assert.deepEqual(
    pinnedManifestErrors({ ...pinnedFor("[]"), manifestSha256: sha("[]") }, "[]"),
    ["manifest is not a JSON object"],
  );
  assert.deepEqual(
    pinnedManifestErrors({ ...pinnedFor("null"), manifestSha256: sha("null") }, "null"),
    ["manifest is not a JSON object"],
  );
  const badJson = "{not json";
  assert.deepEqual(
    pinnedManifestErrors({ ...pinnedFor(badJson), manifestSha256: "c".repeat(64) }, badJson),
    [
      `manifest bytes do not match manifestSha256 (got ${sha(badJson)})`,
      "manifest is not a JSON object",
    ],
  );
});

test("hashes the exact UTF-8 manifest text without trimming or re-serialising", () => {
  const text = `${JSON.stringify(
    {
      id: "pinned-ext",
      name: "Straße",
      version: "1.2.3",
      platform: "1.0",
      services: [],
    },
    null,
    2,
  )}\n`;
  const trimmedSha = sha(text.trim());
  const compactSha = sha(JSON.stringify(JSON.parse(text)));
  const latin1Sha = createHash("sha256").update(text, "latin1").digest("hex");
  assert.notEqual(sha(text), trimmedSha);
  assert.notEqual(sha(text), compactSha);
  assert.notEqual(sha(text), latin1Sha);
  assert.deepEqual(pinnedManifestErrors(pinnedFor(text), text), []);
  for (const wrongDigest of [trimmedSha, compactSha, latin1Sha]) {
    assert.match(
      pinnedManifestErrors({ ...pinnedFor(text), manifestSha256: wrongDigest }, text).join("\n"),
      /do not match manifestSha256/,
    );
  }
});

test("allows one stable and one pre-release entry for an id, and no more", () => {
  const stable = {
    id: "pinned-ext",
    name: "Pinned",
    version: "1.2.3",
    manifest: "https://github.com/you/pinned-ext/releases/download/v1.2.3/extension.json",
    manifestSha256: "c".repeat(64),
  };
  const pre = {
    ...stable,
    version: "1.3.0-rc.1",
    manifest: stable.manifest.replace("v1.2.3", "v1.3.0-rc.1"),
    prerelease: true,
  };
  ok(catalog({ extensions: [stable, pre] }));
  bad(catalog({ extensions: [stable, stable] }), /duplicate stable entry/);
  bad(catalog({ extensions: [pre, pre] }), /duplicate pre-release entry/);
  bad(catalog({ extensions: [{ ...pre, prerelease: "yes" }] }), /prerelease must be true or false/);
});

test("accepts an https changelog link only", () => {
  ok(
    catalog({
      extensions: [{ ...entry, changelog: "https://github.com/you/my-extension/releases" }],
    }),
  );
  ok(
    catalog({
      extensions: [
        { ...entry, changelog: "https://github.com/you/my-extension/releases?page=1#v1.0.0" },
      ],
    }),
  );
  bad(
    catalog({ extensions: [{ ...entry, changelog: "http://example.test/changes" }] }),
    /changelog must be an https URL/,
  );
  bad(
    catalog({ extensions: [{ ...entry, changelog: "https://user:pass@example.test/changes" }] }),
    /changelog must be an https URL/,
  );
  bad(
    catalog({ extensions: [{ ...entry, changelog: 123 }] }),
    /changelog must be an https URL/,
  );
  bad(
    catalog({ extensions: [{ ...entry, changelog: `https://example.test/${"a".repeat(2048)}` }] }),
    /at most 2048 characters/,
  );
  bad(
    catalog({ extensions: [{ ...entry, changelog: `https://example.test/${"é".repeat(700)}` }] }),
    /at most 2048 characters/,
  );
});

test("checks the protocol numbers of an entry against its manifest", () => {
  const text = JSON.stringify({
    id: "pinned-ext",
    name: "Pinned",
    version: "1.2.3",
    platform: "1.0",
    webPlatform: "1.0",
    services: [],
  });
  assert.deepEqual(
    pinnedManifestErrors({ ...pinnedFor(text), platform: "1.0", webPlatform: "1.0" }, text),
    [],
  );
  assert.match(
    pinnedManifestErrors({ ...pinnedFor(text), platform: "2.0" }, text).join("\n"),
    /manifest platform "1.0" does not match the entry/,
  );
  assert.match(
    pinnedManifestErrors({ ...pinnedFor(text), webPlatform: "2.0" }, text).join("\n"),
    /manifest webPlatform "1.0" does not match the entry/,
  );
  bad(catalog({ extensions: [{ ...entry, webPlatform: "1" }] }), /webPlatform must be major\.minor/);
  bad(catalog({ extensions: [{ ...entry, platform: "01.0" }] }), /platform must be major\.minor/);
  bad(
    catalog({ extensions: [{ ...pinnedFor(text), platform: "9007199254740992.0" }] }),
    /platform must be major\.minor/,
  );
  bad(
    catalog({ extensions: [{ ...pinnedFor(text), platform: 1 }] }),
    /platform must be major\.minor/,
  );
  ok(catalog({ extensions: [{ ...pinnedFor(text), platform: "1.0", webPlatform: "1.0" }] }));
  bad(catalog({ extensions: [{ ...entry, platform: "1.0" }] }), /platform needs manifestSha256/);
  bad(
    catalog({
      extensions: [
        {
          id: "inline-ext",
          name: "Inline",
          version: "1.0.0",
          webPlatform: "1.0",
          integrations: [
            { artifact: "https://example.test/a.tar.gz", sha256: "a".repeat(64), id: "inline-a" },
          ],
        },
      ],
    }),
    /webPlatform needs manifestSha256/,
  );
});

test("rejects manifest URLs with query, fragment, credentials or excess length", () => {
  bad(
    catalog({ extensions: [{ ...entry, manifest: `${entry.manifest}?raw=1` }] }),
    /manifest must not carry a query string/,
  );
  bad(
    catalog({ extensions: [{ ...entry, manifest: `${entry.manifest}#v1` }] }),
    /manifest must not carry a fragment/,
  );
  bad(
    catalog({
      extensions: [
        {
          ...entry,
          manifest: "https://user:pass@github.com/you/my-extension/releases/latest/download/extension.json",
        },
      ],
    }),
    /manifest must not embed credentials/,
  );
  bad(
    catalog({
      extensions: [
        { ...entry, manifest: "http://github.com/you/my-extension/releases/latest/download/extension.json" },
      ],
    }),
    /manifest must be an https URL/,
  );
  bad(
    catalog({
      extensions: [{ ...entry, manifest: `https://example.test/${"a".repeat(2048)}` }],
    }),
    /at most 2048 characters/,
  );
  bad(catalog({ extensions: [{ ...entry, manifest: "" }] }), /manifest must be an https URL/);
  bad(catalog({ extensions: [{ ...entry, manifest: 42 }] }), /manifest must be an https URL/);
});

test("refuses inline services whose repo or shape OpenMapX rejects", () => {
  const inlineWith = (services) =>
    catalog({
      extensions: [{ id: "inline-ext", name: "Inline", version: "1.0.0", services }],
    });
  for (const host of ["github.com", "gitlab.com", "codeberg.org", "bitbucket.org", "git.sr.ht"]) {
    ok(inlineWith([{ repo: `https://${host}/you/repo`, ref: "v1.0.0", service: "svc" }]));
  }
  for (const repo of [
    "http://github.com/you/repo",
    "git://github.com/you/repo.git",
    "ssh://git@github.com/you/repo.git",
  ]) {
    bad(inlineWith([{ repo, service: "svc" }]), /service repo must be an https URL/);
  }
  bad(
    inlineWith([{ repo: "https://github.com/you/repo?ref=main", service: "svc" }]),
    /service repo must not carry a query string/,
  );
  bad(
    inlineWith([{ repo: "https://github.com/you/repo#readme", service: "svc" }]),
    /service repo must not carry a fragment/,
  );
  bad(
    inlineWith([{ repo: "https://user:pass@github.com/you/repo", service: "svc" }]),
    /service repo must not embed credentials/,
  );
  bad(
    inlineWith([{ repo: "https://github.com:8443/you/repo", service: "svc" }]),
    /default https port/,
  );
  bad(
    inlineWith([{ repo: "https://example.test/you/repo", service: "svc" }]),
    /repository allowlist/,
  );
  bad(inlineWith("not-an-array"), /services must be an array/);
  bad(inlineWith([null]), /service must be an object/);
  bad(
    inlineWith([{ repo: "https://github.com/you/repo", ref: "", service: "svc" }]),
    /invalid service ref/,
  );
  bad(
    inlineWith([{ repo: "https://github.com/you/repo", optional: "yes", service: "svc" }]),
    /service optional must be true or false/,
  );
});

test("refuses inline integrations without sha256 or with an unusable artifact URL", () => {
  const inlineWith = (integrations) =>
    catalog({
      extensions: [{ id: "inline-ext", name: "Inline", version: "1.0.0", integrations }],
    });
  bad(
    inlineWith([{ artifact: "https://example.test/a.tar.gz", id: "inline-a" }]),
    /integration sha256 must be a 64-character hex SHA-256/,
  );
  bad(
    inlineWith([{ artifact: "https://example.test/a.tar.gz", sha256: "", id: "inline-a" }]),
    /integration sha256 must be a 64-character hex SHA-256/,
  );
  bad(
    inlineWith([{ artifact: "https://example.test/a.tar.gz", sha256: 123, id: "inline-a" }]),
    /integration sha256 must be a 64-character hex SHA-256/,
  );
  bad(
    inlineWith([
      { artifact: "https://example.test/a.tar.gz?token=1", sha256: "a".repeat(64), id: "inline-a" },
    ]),
    /integration artifact must not carry a query string/,
  );
  bad(
    inlineWith([
      { artifact: "https://example.test/a.tar.gz#v1", sha256: "a".repeat(64), id: "inline-a" },
    ]),
    /integration artifact must not carry a fragment/,
  );
  bad(
    inlineWith([
      { artifact: "https://u:p@example.test/a.tar.gz", sha256: "a".repeat(64), id: "inline-a" },
    ]),
    /integration artifact must not embed credentials/,
  );
  bad(inlineWith("not-an-array"), /integrations must be an array/);
  bad(inlineWith([null]), /integration must be an object/);
});

test("accepts the README pinned entry and manifest example pair", () => {
  const readmeManifest = `${JSON.stringify(
    {
      id: "my-extension",
      name: "My Extension",
      version: "1.2.3",
      platform: "1.0",
      services: [
        {
          repo: "https://github.com/you/my-extension",
          ref: "0123456789abcdef0123456789abcdef01234567",
          service: "my-service",
        },
      ],
    },
    null,
    2,
  )}\n`;
  const readmeEntry = {
    id: "my-extension",
    name: "My Extension",
    summary: "One line for the card.",
    description: "A paragraph for the detail view.",
    author: "You",
    homepage: "https://github.com/you/my-extension",
    changelog: "https://github.com/you/my-extension/releases/tag/v1.2.3",
    categories: ["data-source"],
    tags: ["example"],
    featured: false,
    version: "1.2.3",
    platform: "1.0",
    manifest: "https://github.com/you/my-extension/releases/download/v1.2.3/extension.json",
    manifestSha256: sha(readmeManifest),
  };
  ok(catalog({ extensions: [readmeEntry] }));
  assert.deepEqual(pinnedManifestErrors(readmeEntry, readmeManifest), []);
});
