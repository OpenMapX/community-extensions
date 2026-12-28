# OpenMapX Community Extensions

The **curated catalog** for the OpenMapX unified extension store. Only a **pinned** entry
(`version` and `manifestSha256`) in this catalog is surfaced to self-hosted OpenMapX instances as
**`verified`**, and its manifest must pin every service to a 40-character commit SHA. A
moving-manifest or inline entry is listed with **`community`** trust.

> **Verified ≠ audited.** Inclusion here means the entry passed validation and an
> identity/ownership review (the inclusion PR). It is *not* a security audit. Extensions run
> third-party code: integration code runs inside OpenMapX (and, when it ships browser code, in
> visitors' browsers) with full access to the instance and its users' data; services run as
> containers with the permissions the administrator approved at install. Install only what you
> trust.

By default, an OpenMapX instance reads `catalog.json` from this repository's `main` branch
(`https://raw.githubusercontent.com/openmapx/community-extensions/main/catalog.json`), so a merge
to `main` decides what instances show as `verified` at their next catalog read (up to 24 hours
later, or on refresh). An instance can instead be set (`extensions.catalogSource`) to read
`catalog.json` at the commit recorded in its OpenMapX release, and falls back to that pinned commit
when `main` cannot be reached or serves a document the instance cannot use. The revocation feed
(`revocations.json`) is read from `main` as well, in both catalog source modes.

Operators can also add their own catalog sources in **Admin → Extensions → Sources**; entries from
custom sources always appear with `community` trust.

## Contributing and licensing

Read the [contributor guide](CONTRIBUTING.md) and [catalog CLA](CLA.md) before submitting a listing. Report suspected security issues [privately](SECURITY.md). Original catalog and revocation metadata use CC0-1.0. The validators and documentation use Apache-2.0. [Licensing details](LICENSING.md) explain what stays under upstream terms.

## Catalog format

`catalog.json` is an object:

```jsonc
{
  "schemaVersion": 1,                                            // document format; required
  "extensions": [ /* ExtensionCatalogEntry[] */ ],
  "removed":    [ { "id": "...", "reason": "..." } ],            // stops installs and updates
  "critical":   [ { "id": "...", "reason": "...", "maxVersion": "1.2.0" } ]  // blocks installs and updates up to maxVersion
}
```

`schemaVersion` must be `1`. OpenMapX refuses a catalog with a missing or different format version,
and it refuses a bare list of entries. Extension, service and integration ids are lowercase slugs
of at most 48 characters (`^[a-z0-9]+(-[a-z0-9]+)*$`), and every `version` and `maxVersion` is a
semantic version.

Optional fields shared across entry forms:

- `prerelease`: boolean. Set `"prerelease": true` on a separate entry for the same `id` to offer a
  pre-release alongside the stable entry. An `id` may appear at most once as a stable entry and
  once with `"prerelease": true`. OpenMapX shows a pre-release entry only where the administrator
  turns on pre-releases for that extension and its version is higher than the stable entry's; an
  extension with only a pre-release entry is not listed without that opt-in.
- `changelog`: an `https://` URL (without credentials) pointing to release notes.

### Pinned manifest (verified trust)

Point `manifest` at a release tag URL (not `releases/latest`), and add the `version` that manifest
declares and the SHA-256 of its exact bytes in `manifestSha256`. Optional `platform` and
`webPlatform` fields (`major.minor`, for example `"1.0"`) apply to pinned entries only: OpenMapX
reads them to mark an entry incompatible before fetching its manifest, and they must match what the
manifest declares. OpenMapX refuses a manifest whose bytes, `id`, or `version` differ, and requires
the manifest to pin every service `ref` to a full 40-character commit SHA and every integration
artifact to a `sha256`. Only a pinned entry in this default catalog is installed with `verified`
trust. Each release needs a catalog PR:

```jsonc
{
  "id": "my-extension",                    // ^[a-z0-9]+(-[a-z0-9]+)*$, at most 48 characters
  "name": "My Extension",
  "summary": "One line for the card.",
  "description": "A paragraph for the detail view.",
  "author": "You",
  "homepage": "https://github.com/you/my-extension",
  "changelog": "https://github.com/you/my-extension/releases/tag/v1.2.3",
  "categories": ["data-source"],
  "tags": ["example"],
  "featured": false,
  "version": "1.2.3",
  "platform": "1.0",
  "manifest": "https://github.com/you/my-extension/releases/download/v1.2.3/extension.json",
  "manifestSha256": "<64-character hex sha256 of the extension.json bytes>"
}
```

The `extension.json` at that URL must pin each service `ref` to a 40-character commit SHA (not a
tag or branch):

```jsonc
{
  "id": "my-extension",
  "name": "My Extension",
  "version": "1.2.3",
  "platform": "1.0",
  "services": [
    {
      "repo": "https://github.com/you/my-extension",
      "ref": "0123456789abcdef0123456789abcdef01234567",
      "service": "my-service"
    }
  ]
}
```

Compute `manifestSha256` with `curl -fsSL <manifest url> | shasum -a 256`.

### Moving manifest (community trust)

Point `manifest` at a moving "latest release" URL without `manifestSha256` so updates flow from
your releases without a catalog PR:

```jsonc
{
  "id": "my-extension",
  "name": "My Extension",
  "summary": "One line for the card.",
  "description": "A paragraph for the detail view.",
  "author": "You",
  "homepage": "https://github.com/you/my-extension",
  "categories": ["data-source"],
  "tags": ["example"],
  "featured": false,
  "manifest": "https://github.com/you/my-extension/releases/latest/download/extension.json"
}
```

The store reads `version`, `platform`, and components live from that manifest; a moving-manifest
entry must **not** carry `version`, `minPlatform`, or `lastUpdated` (the validator rejects them).
Moving-manifest entries are listed and installed with `community` trust.

### Inline components (community trust)

Instead of a `manifest` URL, an entry can declare `version` and inline its `services` and/or
`integrations` directly. Inline entries are listed with `community` trust, and every release needs
a catalog PR:

```jsonc
{
  "id": "my-extension",
  "name": "My Extension",
  "summary": "…",
  "categories": ["data-source"],
  "version": "1.0.0",
  "services": [
    { "repo": "https://github.com/you/my-extension", "ref": "v1.0.0", "service": "my-service" }
  ],
  "integrations": [
    { "artifact": "https://…/my-integration.tar.gz", "sha256": "<hex>", "id": "my-integration" }
  ]
}
```

Services are pinned by git `ref`; integrations by `sha256`. See the OpenMapX `extension.json` spec
for the authoritative schema.

## Submitting an extension

1. Build your extension with `@openmapx/extension-cli`: `openmapx-ext package` builds each
   integration archive, and `openmapx-ext bundle` emits `extension.json`.
2. Open a pull request adding your entry to `catalog.json`.
3. CI validates the structure of `catalog.json` and `revocations.json`
   (`scripts/validate-catalog.mjs` and `scripts/validate-revocations.mjs`) and, for each pinned
   entry, downloads the manifest (`scripts/verify-pinned-manifests.mjs`) and compares its SHA-256,
   `id`, `version`, `platform`/`webPlatform`, and 40-character service commit pins; integration
   archives are not downloaded. A maintainer confirms ownership and merges.

Once merged to `main`, a pinned entry is `verified` for instances reading the latest catalog at
their next catalog read (up to 24 hours later, or on refresh).

## Revocations

`revocations.json` is a deny-only feed that OpenMapX instances fetch from `main`
(`https://raw.githubusercontent.com/openmapx/community-extensions/main/revocations.json`). It can
block new operations and warn operators. It cannot stop running copies, add an extension, change a manifest, raise trust, uninstall anything or delete data.

```json
{
  "schemaVersion": 1,
  "removed": [{ "id": "gone-ext", "reason": "abandoned" }],
  "critical": [{ "id": "bad-ext", "reason": "advisory", "maxVersion": "1.2.0" }]
}
```

A complete valid feed replaces the previous one. Omitting a denial lifts that feed entry. Check both this file and the catalog for restrictions before lifting an advisory.

- `removed` blocks installs and updates and warns operators. Withdrawal alone does not block enabling.
- `critical` blocks installing, updating to or enabling the affected versions. Set `maxVersion` to the newest affected version, inclusive. Omit it to cover every version, for example when a publisher can no longer be trusted. There is no acknowledgement override.

**Running copies keep running until the operator acts.** On the host, run `openmapx ext disable <id>` or update to a safe version. Verify that services stopped and affected code unloaded. See [OpenMapX's operator guide](https://github.com/OpenMapX/openmapx/blob/main/docs/docs/administration/community-extensions.md#revocations-and-installed-extensions).

Format and validation rules:

- `schemaVersion` must be `1`. The format is frozen as additive-only: new optional keys may be
  added while `schemaVersion` stays `1`, and an incompatible successor is published at a new URL.
  Instances already ignore unknown keys, while `scripts/validate-revocations.mjs` rejects them, so
  adding a new key means adding it to `LISTS` or the top-level check in
  `scripts/validate-revocations.mjs` in the same pull request.
- Instances keep their last good copy without expiry. If the feed cannot be reached or serves an
  invalid document (such as a missing or different `schemaVersion`, or a malformed entry), instances
  keep enforcing their last good copy and mark it stale.
- CI rejects `revocations.json` if instances could not read it, or if a mistake would be silently
  ignored, such as a misspelled list name.
