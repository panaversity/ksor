---
"@panaversity/ksor": patch
---

**`ksor migrate --write-site` keeps your changes.** It used to offer every file of the site whole. It now compares with the version your site came from: files ksor did not change are left alone, the rest are updated or merged, and lines you both changed are marked for you to settle (`ksor-site-conflicts`, exit 1). It needs the network to fetch the old version, and will not write over uncommitted work in `system/site`. `--site-from <version>` names the old version when the project does not.

**`ksor rollback` undoes a publish.** It shows what readers would gain and lose; `--apply --actor human:<you>` serves the previous version from the next request on. The version you took back is not published again until the record changes, so a nightly job cannot undo it. It refuses to show a document to readers it has since been taken away from. The website still follows git.

**`KSOR_READER_LIMIT_PER_MINUTE` limits each signed-in reader.** Past it the server answers `429` with `retry-after`, before spending an embedding call. Each running instance counts for itself.

**`budgets.log_retention_days` in `instance.md` deletes old reader history** when `ksor gc` runs. Who published or withdrew what is never deleted. This one needs `ksor schema --instance instance.md --apply` first; everything else works on the database you have.

**Smaller fixes for new projects:** a source cited more than once numbers every arrow back to the text, the first included; a build stages the record once instead of up to three times; and the pnpm lockfile no longer holds a `parse5` with a published advisory.

The docs gain "Publishing without GitHub": what any scheduler has to do to keep the agent server current.
