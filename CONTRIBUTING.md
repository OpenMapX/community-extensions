# Contributing to the OpenMapX community catalog

A merge to `main` changes the default catalog or revocation feed that OpenMapX instances read. For suspected compromise or a security-sensitive removal, [report privately](SECURITY.md) before proposing a public change.

## Propose a change

1. Fork the repository and create a branch. Keep each listing or advisory separate from unrelated changes to validation or automation.
2. Follow the [catalog format](README.md#catalog-format). Link the publisher and release and show how the publisher controls the extension. Write original descriptions. Do not copy upstream text or artwork unless you can release it on the [catalog terms](LICENSING.md).
3. For a pinned release, verify the release manifest's exact bytes, identity, version, service commit pins and artifact hashes. A successful check alone cannot establish publisher control or the safety of the code. For [revocations](README.md#revocations), explain the affected versions, how you determined the range and the action operators should take. Check that unrelated denials remain intact.
4. Run the checks below and open a PR with a Conventional Commit title. Include the results and any checks you could not run. External workflows need maintainer approval, including for returning contributors.

## Run the checks

From the repository root with Node.js 24, run the following commands. The last one contacts the release hosts listed in the catalog. Review those URLs first. It fetches manifests and does not execute extension code.

```sh
node --test scripts/*.test.mjs
node scripts/validate-catalog.mjs catalog.json
node scripts/validate-revocations.mjs revocations.json
node scripts/verify-pinned-manifests.mjs catalog.json
```

All commands should exit successfully. Investigate unavailable or changed releases with the publisher before updating a hash.

## Licensing and the CLA

Read the [individual Contributor License Agreement v1](CLA.md) before signing. You retain your rights in code and documentation. The project steward can license it under other terms, including proprietary ones. Recipients get no separate copyright license from the CLA’s Section 2. For your original catalog and revocation metadata, Section 11 applies CC0, which waives rights to the extent possible and provides a fallback license.

When CLA Assistant asks, open the [archived terms](https://github.com/OpenMapX/community-extensions/blob/a243efa61e356d48f105999e867411855cad9323/agreements/v1.md). If you agree and have permission to contribute, post the following sentence as a comment on the PR, on its own.

```text
I have read and agree to the OpenMapX Community Extensions CLA v1 (53710743acdc).
```

Your comment and signature record are public. Sign once per repository and version. This covers your contributions in open PRs and later submissions under the same version. Signing the OpenMapX application CLA does not cover this repository. If the check stays red, comment `recheck` or ask the maintainer for help.

List co-authors and identify third-party material, its source, license and attribution. If your employer holds rights, obtain permission first. Contact the maintainer before submitting work that needs a corporate agreement.

## Maintainer review

Inspect the diff and all scripts before approving a fork run. Verify ownership independently, check that each contributor has signed the catalog agreement and review the effect on existing installations. The assistant looks at the first 100 commits and the first page of comments. Check co-authors and unlinked identities manually. Keep privileged jobs separate from validation and never check out contributor code in the CLA workflow.

Require a current branch, successful `validate` run and resolved discussions before squash merging through a PR. Once the CLA workflow is on `main`, confirm `check / record signature` on a fresh PR and require that GitHub Actions check alongside `validate`. Request a new commit on older PRs to obtain the current check. Ask authors to resubmit work that was closed when they signed. If the assistant retries the wrong fork with a matching branch name, verify the signature record and rerun the failed check on the correct head. Reserve administrator bypass for a documented incident with a named follow-up.

For any change in terms, archive the new agreement under a new version on `cla-signatures`. Start an empty signature file keyed by the SHA-256 of those exact bytes. Update the pinned document link, signing sentence, workflow and tests together. Preserve previous records. Follow the [organization recovery and stewardship procedure](https://github.com/OpenMapX/openmapx/blob/main/docs/docs/developer/repository-governance.md).
