import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the signature statement, archive and separate ledger match the catalog agreement", () => {
  const agreement = read("CLA.md");
  const hash = createHash("sha256").update(agreement).digest("hex");
  const statement = `I have read and agree to the OpenMapX Community Extensions CLA v1 (${hash.slice(0, 12)}).`;
  const archive = "https://github.com/OpenMapX/community-extensions/blob/a243efa61e356d48f105999e867411855cad9323/agreements/v1.md";
  const workflow = read(".github/workflows/cla.yml");
  const guide = read("CONTRIBUTING.md");
  assert.ok(workflow.includes(`path-to-document: ${archive}\n`));
  assert.ok(workflow.includes(`path-to-signatures: signatures/cla/v1-${hash}.json\n`));
  assert.ok(workflow.includes(`custom-pr-sign-comment: ${statement}\n`));
  assert.ok(workflow.includes(`github.event.comment.body == '${statement}'`));
  assert.ok(guide.includes(`\n${statement}\n`));
  assert.ok(guide.includes(archive));
});

test("validation and signature workflows keep different trust boundaries", () => {
  const cla = read(".github/workflows/cla.yml");
  const validation = read(".github/workflows/validate.yml");
  assert.match(cla, /github\.event\.issue\.pull_request &&/);
  assert.doesNotMatch(cla, /actions\/checkout|PERSONAL_ACCESS_TOKEN|\brun:/);
  assert.match(validation, /pull_request:/);
  assert.doesNotMatch(validation, /pull_request_target|: write/);
  assert.match(validation, /persist-credentials: false/);
  for (const workflow of [cla, validation]) {
    const actions = [...workflow.matchAll(/uses:\s*(\S+)/g)];
    assert.ok(actions.length);
    for (const [, ref] of actions) assert.match(ref, /@[a-f0-9]{40}$/);
  }
});

test("the assistant locks only merged PRs and its Node 24 fork is updated manually", () => {
  const workflow = read(".github/workflows/cla.yml");
  assert.ok(workflow.includes("github.event.action != 'closed' || github.event.pull_request.merged"));
  assert.match(read(".github/dependabot.yml"), /ignore:\s+- dependency-name: "OpenMapX\/cla-assistant-action"/);
});
