---
"@panaversity/ksor": patch
---

`docs/upgrading.md` now covers line endings. `.gitattributes` joins the list of files `ksor migrate` does not carry, and a new section says what a record scaffolded before the LF pin must do: copy the new `.gitattributes` in, then re-check-out the tree once on each existing Windows checkout. Git applies line-ending rules only when it writes a file, so a checkout made earlier keeps its CRLF YAML after pulling the change, `git status` shows nothing, and `build_id` keeps differing between platforms until it does.
