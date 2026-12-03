#!/usr/bin/env node
// Inclusion gate: validate catalog.json structure before merge. Self-contained
// (no deps) so it runs on a bare Node. Exits non-zero with a clear message on
// the first batch of errors.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  controlListErrors,
  ID_MAX_LENGTH,
  isId,
  SEMVER,
  schemaVersionErrors,
} from "./validate-revocations.mjs";

const REF_RE = /^[a-zA-Z0-9._\-/]+$/;
const COMMIT_SHA_RE = /^[a-f0-9]{40}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const PLATFORM_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const MAX_URL_LENGTH = 2048;
const ALLOWED_GIT_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "gitlab.com",
  "www.gitlab.com",
  "codeberg.org",
  "bitbucket.org",
  "git.sr.ht",
]);
const TOP_LEVEL = ["schemaVersion", "extensions", "removed", "critical"];

function isPlatformVersion(value) {
  return (
    typeof value === "string" &&
    PLATFORM_VERSION_RE.test(value) &&
    value.split(".").map(Number).every(Number.isSafeInteger)
  );
}

function changelogError(value) {
  if (typeof value !== "string") return "changelog must be an https URL";
  if (value.length > MAX_URL_LENGTH) {
    return `changelog must be an https URL of at most ${MAX_URL_LENGTH} characters`;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return "changelog must be an https URL";
  }
  if (url.protocol !== "https:") return "changelog must be an https URL";
  if (url.username !== "" || url.password !== "") {
    return "changelog must be an https URL without credentials";
  }
  if (url.href.length > MAX_URL_LENGTH) {
    return `changelog must be an https URL of at most ${MAX_URL_LENGTH} characters`;
  }
  return null;
}

function extensionLocatorError(label, value) {
  if (typeof value !== "string") return `${label} must be an https URL`;
  if (value.length > MAX_URL_LENGTH) {
    return `${label} must be an https URL of at most ${MAX_URL_LENGTH} characters`;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return `${label} must be an https URL`;
  }
  if (url.protocol !== "https:") return `${label} must be an https URL`;
  if (url.username !== "" || url.password !== "") return `${label} must not embed credentials`;
  if (url.search !== "") return `${label} must not carry a query string`;
  if (url.hash !== "") return `${label} must not carry a fragment`;
  return null;
}

function serviceRepoError(value) {
  const error = extensionLocatorError("service repo", value);
  if (error) return error;
  const url = new URL(value);
  const hostname = url.hostname.toLowerCase();
  if (url.port !== "") {
    return `service repo host "${hostname}" must use the default https port`;
  }
  if (!ALLOWED_GIT_HOSTS.has(hostname)) {
    return `service repo host "${hostname}" is not in the repository allowlist`;
  }
  return null;
}

/** Errors for one pinned entry, given the exact text its manifest URL served. Pure; no network. */
export function pinnedManifestErrors(entry, manifestText) {
  const errors = [];
  const got = createHash("sha256").update(manifestText, "utf8").digest("hex");
  if (typeof entry.manifestSha256 !== "string" || got !== entry.manifestSha256.toLowerCase()) {
    errors.push(`manifest bytes do not match manifestSha256 (got ${got})`);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    errors.push("manifest is not a JSON object");
    return errors;
  }
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
    errors.push("manifest is not a JSON object");
    return errors;
  }
  if (manifest.id !== entry.id) {
    errors.push(`manifest id "${manifest.id}" does not match the entry`);
  }
  if (manifest.version !== entry.version) {
    errors.push(`manifest version "${manifest.version}" does not match the entry`);
  }
  if (manifest.services !== undefined && !Array.isArray(manifest.services)) {
    errors.push("manifest services must be an array");
  } else {
    for (const service of manifest.services ?? []) {
      if (!service || typeof service !== "object" || Array.isArray(service)) continue;
      if (typeof service.ref !== "string" || !COMMIT_SHA_RE.test(service.ref)) {
        const ref = service.ref === undefined ? "undefined" : `"${service.ref}"`;
        errors.push(
          `service "${service.service}" must pin ref to a 40-character commit, not ${ref}`,
        );
      }
    }
  }
  for (const field of ["platform", "webPlatform"]) {
    if (entry[field] !== undefined && manifest[field] !== entry[field]) {
      errors.push(`manifest ${field} "${manifest[field]}" does not match the entry`);
    }
  }
  return errors;
}

export function validateCatalog(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return [`not valid JSON: ${e.message}`];
  }
  // OpenMapX reads only the object form; a bare list of entries is refused.
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    return ["the catalog must be a JSON object with `schemaVersion` and an `extensions` list"];
  }
  const errors = [...schemaVersionErrors(doc)];
  for (const key of Object.keys(doc)) {
    if (!TOP_LEVEL.includes(key)) errors.push(`unknown top-level key "${key}"`);
  }
  errors.push(...controlListErrors(doc));

  const entries = doc.extensions ?? [];
  if (!Array.isArray(entries)) {
    errors.push("`extensions` must be an array");
    return errors;
  }

  const invalidId = `must be a lowercase, hyphen-separated id of at most ${ID_MAX_LENGTH} characters`;
  const seen = new Set();
  for (const [i, e] of entries.entries()) {
    const at = `extensions[${i}]${e?.id ? ` (${e.id})` : ""}`;
    if (!e || typeof e !== "object" || Array.isArray(e)) {
      errors.push(`${at}: must be an object`);
      continue;
    }
    if (!isId(e.id)) errors.push(`${at}: id ${invalidId}`);
    if (e.prerelease !== undefined && typeof e.prerelease !== "boolean") {
      errors.push(`${at}: prerelease must be true or false`);
    } else {
      const prerelease = e.prerelease === true;
      const slot = `${prerelease ? "prerelease" : "stable"}:${e.id}`;
      if (seen.has(slot)) {
        errors.push(`${at}: duplicate ${prerelease ? "pre-release" : "stable"} entry`);
      }
      seen.add(slot);
    }
    if (!e.name) errors.push(`${at}: name is required`);
    if (e.changelog !== undefined) {
      const error = changelogError(e.changelog);
      if (error) errors.push(`${at}: ${error}`);
    }
    // A moving manifest entry reads version and platform live from the manifest,
    // so it must not carry them. A pinned manifest entry authorizes exact manifest
    // bytes: it names their SHA-256 and the version they declare, which OpenMapX
    // needs to treat the entry as verified. Inline entries declare their version.
    const pinned = e.manifestSha256 !== undefined;
    for (const field of ["platform", "webPlatform"]) {
      if (e[field] !== undefined) {
        if (!pinned) errors.push(`${at}: ${field} needs manifestSha256`);
        if (!isPlatformVersion(e[field])) errors.push(`${at}: ${field} must be major.minor`);
      }
    }
    if (pinned && !e.manifest) {
      errors.push(`${at}: manifestSha256 needs a manifest URL`);
    }
    if (pinned && (typeof e.manifestSha256 !== "string" || !SHA256_RE.test(e.manifestSha256))) {
      errors.push(`${at}: manifestSha256 must be a 64-character hex SHA-256`);
    }
    if (pinned && typeof e.manifest === "string" && /\/releases\/latest\//.test(e.manifest)) {
      errors.push(`${at}: a pinned manifest must use a release tag URL, not releases/latest`);
    }
    if (!e.manifest && !e.version) {
      errors.push(`${at}: version is required for inline entries (no manifest)`);
    }
    if (pinned && e.manifest && !e.version) {
      errors.push(`${at}: version is required for a pinned manifest entry`);
    }
    if (e.version !== undefined && (typeof e.version !== "string" || !SEMVER.test(e.version))) {
      errors.push(`${at}: version must be a semantic version such as 1.0.0`);
    }
    if (e.manifest && !pinned && e.version) {
      errors.push(
        `${at}: a manifest entry without manifestSha256 must not carry version — it comes from the manifest`,
      );
    }
    if (e.manifest && (e.minPlatform || e.lastUpdated)) {
      errors.push(
        `${at}: a manifest entry must not carry minPlatform/lastUpdated — those come from the manifest`,
      );
    }

    if (e.services !== undefined && !Array.isArray(e.services)) {
      errors.push(`${at}: services must be an array`);
    }
    if (e.integrations !== undefined && !Array.isArray(e.integrations)) {
      errors.push(`${at}: integrations must be an array`);
    }
    const services = Array.isArray(e.services) ? e.services : [];
    const integrations = Array.isArray(e.integrations) ? e.integrations : [];
    const hasComponents = services.length + integrations.length > 0;
    if (!e.manifest && !hasComponents) {
      errors.push(`${at}: must declare a manifest URL or inline service/integration components`);
    }
    if (e.manifest !== undefined) {
      const error = extensionLocatorError("manifest", e.manifest);
      if (error) errors.push(`${at}: ${error}`);
    }
    for (const s of services) {
      if (!s || typeof s !== "object" || Array.isArray(s)) {
        errors.push(`${at}: service must be an object`);
        continue;
      }
      const repoError = serviceRepoError(s.repo);
      if (repoError) errors.push(`${at}: ${repoError}`);
      if (s.ref !== undefined && (typeof s.ref !== "string" || !REF_RE.test(s.ref))) {
        errors.push(`${at}: invalid service ref "${s.ref}"`);
      }
      if (s.optional !== undefined && typeof s.optional !== "boolean") {
        errors.push(`${at}: service optional must be true or false`);
      }
      if (!isId(s.service)) errors.push(`${at}: service id "${s.service}" ${invalidId}`);
    }
    for (const ig of integrations) {
      if (!ig || typeof ig !== "object" || Array.isArray(ig)) {
        errors.push(`${at}: integration must be an object`);
        continue;
      }
      const artifactError = extensionLocatorError("integration artifact", ig.artifact);
      if (artifactError) errors.push(`${at}: ${artifactError}`);
      if (typeof ig.sha256 !== "string" || !SHA256_RE.test(ig.sha256)) {
        errors.push(`${at}: integration sha256 must be a 64-character hex SHA-256`);
      }
      if (!isId(ig.id)) errors.push(`${at}: integration id "${ig.id}" ${invalidId}`);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? "catalog.json";
  let text;
  try {
    text = readFileSync(file, "utf-8");
  } catch (e) {
    console.error(`✗ ${file}: ${e.message}`);
    process.exit(1);
  }
  const errors = validateCatalog(text);
  if (errors.length) {
    console.error(`✗ ${errors.length} catalog error(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`✓ ${file} OK — ${JSON.parse(text).extensions?.length ?? 0} extension(s).`);
}
