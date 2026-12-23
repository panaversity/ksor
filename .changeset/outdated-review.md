---
"@panaversity/ksor": patch
---

**A review older than the text is no longer silent.** A reviewed document that was edited and approved again kept its `human-reviewed` label with nothing saying the review was of an earlier text.

- `ksor build`, `ksor ingest` and `ksor approve` name each such document, with the reviewer and both dates. It is a notice, not a refusal, and `ksor build --json` lists it under `notices`.
- The page says "before the latest edit" beside the review's date.
- The markdown copies and `llms-full.txt` carry `review_outdated: true`. A document may not declare that key itself.
- On the agent server, `verified` is now the review that set the trust tier. A later automated check used to take its place, which hid an outdated human review from an agent comparing the dates.

The trust tier, and what `min_trust_tier` admits, are unchanged. Existing projects get the page and markdown changes with `ksor migrate --write-site --write`.
