#!/usr/bin/env node
// Fetches each pinned manifest in catalog.json and checks its SHA-256 digest,
// metadata match, and 40-character service commit pins.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { pinnedManifestErrors } from "./validate-catalog.mjs";

const FETCH_TIMEOUT_MS = 15_000;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function parseHttpsUrl(rawUrl, label, base) {
  if (typeof rawUrl !== "string") {
    throw new Error(`${label} must use https`);
  }
  let parsed;
  try {
    parsed = base ? new URL(rawUrl, base) : new URL(rawUrl);
  } catch {
    throw new Error(`${label} must use https`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https`);
  }
  return parsed;
}

/** GET over https, redirects followed, 15 s timeout, at most 1 MiB; throws on any other outcome. */
export async function fetchManifestText(url, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    timeoutMs = FETCH_TIMEOUT_MS,
    maxBytes = MAX_MANIFEST_BYTES,
  } = options;
  let currentUrl = parseHttpsUrl(url, "manifest URL");
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`request timed out after ${timeoutMs} ms`));
  }, timeoutMs);
  timer.unref?.();

  try {
    let redirects = 0;
    while (true) {
      const response = await fetchImpl(currentUrl.href, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": "openmapx-community-extensions",
        },
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) {
          throw new Error(`HTTP ${response.status}`);
        }
        if (redirects >= MAX_REDIRECTS) {
          throw new Error("too many redirects");
        }
        currentUrl = parseHttpsUrl(location, "redirect", currentUrl);
        redirects += 1;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }

      const contentLength = response.headers.get("content-length");
      if (contentLength !== null) {
        const declared = Number(contentLength);
        if (Number.isFinite(declared) && declared > maxBytes) {
          await response.body?.cancel();
          throw new Error(`manifest exceeds ${maxBytes} bytes`);
        }
      }

      if (!response.body) {
        return "";
      }

      const reader = response.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new Error(`manifest exceeds ${maxBytes} bytes`);
        }
        chunks.push(value);
      }

      const bytes = Buffer.concat(chunks, totalBytes);
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    }
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason instanceof Error) {
      throw controller.signal.reason;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** For every entry with manifestSha256: fetch its manifest and return "<id>: <error>" lines. */
export async function verifyPinnedManifests(catalogText, fetchText = fetchManifestText) {
  let doc;
  try {
    doc = JSON.parse(catalogText);
  } catch (error) {
    return [`not valid JSON: ${error.message}`];
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    return ["the catalog must be a JSON object with `schemaVersion` and an `extensions` list"];
  }
  const entries = doc.extensions ?? [];
  if (!Array.isArray(entries)) {
    return ["`extensions` must be an array"];
  }

  const errors = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    if (entry.manifestSha256 === undefined) continue;
    const id = typeof entry.id === "string" && entry.id.length > 0 ? entry.id : "(unknown)";
    if (typeof entry.manifest !== "string" || entry.manifest.length === 0) {
      errors.push(`${id}: manifest could not be fetched: missing manifest URL`);
      continue;
    }
    let manifestText;
    try {
      manifestText = await fetchText(entry.manifest);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${id}: manifest could not be fetched: ${message}`);
      continue;
    }
    for (const error of pinnedManifestErrors(entry, manifestText)) {
      errors.push(`${id}: ${error}`);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? "catalog.json";
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    console.error(`${file}: ${error.message}`);
    process.exit(1);
  }
  const errors = await verifyPinnedManifests(text, fetchManifestText);
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exit(1);
  }
  const doc = JSON.parse(text);
  const pinnedCount = Array.isArray(doc?.extensions)
    ? doc.extensions.filter(
        (entry) =>
          entry && typeof entry === "object" && !Array.isArray(entry) && entry.manifestSha256 !== undefined,
      ).length
    : 0;
  console.log(`${file}: ${pinnedCount} pinned manifest(s) match`);
}
