import { describe, expect, it } from "vitest";

import { parsePolicy, type Policy } from "../record/policy.js";
import { checkRollbackActor } from "./rollback.js";

const policy = (approval: string): Policy => {
  const parsed = parsePolicy(
    `version: "0.1"\napproval_authorities:\n${approval}takedown_authorities:\n  actors: [human:ciso]\n`,
    ".ksor/governance.yaml",
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.refusals));
  return parsed.policy;
};

describe("who may roll back: whoever the policy lets act on any page of the record", () => {
  const wide = policy("  - actors: [human:kim, ksor-starter/0.0.78]\n");

  it("an approver of the whole record, and whoever may withdraw", () => {
    expect(checkRollbackActor("human:kim", wide)).toBeNull();
    expect(checkRollbackActor("human:ciso", wide)).toBeNull();
    const rooted = policy('  - scope: { paths: ["/"] }\n    actors: [human:kim]\n');
    expect(checkRollbackActor("human:kim", rooted)).toBeNull();
  });

  it("nobody else, and it names who may", () => {
    const refused = checkRollbackActor("human:stranger", wide);
    expect(refused?.slug).toBe("ksor-rollback-unauthorised");
    expect(refused?.why).toContain("human:ciso, human:kim");
  });

  it("says so when the policy names only teams, and offers no empty list", () => {
    const teams = parsePolicy(
      'version: "0.1"\napproval_authorities:\n  - actors: [team:legal]\ntakedown_authorities:\n  actors: [team:secops]\n',
      ".ksor/governance.yaml",
    );
    if (!teams.ok) throw new Error(JSON.stringify(teams.refusals));
    const refused = checkRollbackActor("human:kim", teams.policy);
    expect(refused?.why).toContain("It names nobody who may: a team cannot act");
    expect(refused?.fix).toMatch(/^add this one to `takedown_authorities`/);
  });

  it("not somebody who approves one folder: a rollback moves every page", () => {
    const scoped = policy(
      '  - actors: [human:kim]\n  - scope: { paths: ["drafts/"] }\n    actors: [human:intern]\n',
    );
    expect(checkRollbackActor("human:intern", scoped)?.why).toContain("human:ciso, human:kim");
  });
});
