---
"@panaversity/ksor": patch
---

A review counts only from somebody your policy names. Until now any name in a page's `verified` made the page `human-reviewed`, or `machine-confirmed` for a script or a tool. Now `pnpm check`, `ksor build`, `ksor ingest`, `ksor approve` and the site build refuse a name that `.ksor/governance.yaml` does not allow, with `ksor-reviewer-unauthorised`.

- **Whoever may approve a page may also review it.** If your reviewers are your approvers, you have nothing to do.
- **To let others review and not approve**, scripts and tools included, add them to the policy: `verification_authorities: [{ actors: [human:omar] }]`. Put every name in one `actors` list: two rules of the same scope admit only the names they share. It takes a `scope`, as `approval_authorities` does.
- **When you upgrade, the build may stop** and name each reviewer it does not know. Add the name if they may review, or take the entry out of the page. `ksor migrate` does not add names for you.
- **`ksor rollback` says when it brings back an old review**, by somebody the policy no longer names. It does not refuse.
- **Publish again after the upgrade.** Until then a server goes on giving out what the older version published.

An older ksor refuses a policy that has `verification_authorities`, so upgrade everywhere you build before you add it.

What a tool tells an assistant about the trust tier says this too. ksor checks that the name is allowed, and not that the person read the text.
