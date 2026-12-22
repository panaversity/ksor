---
"@panaversity/ksor": patch
---

**`ksor approve <document> --by <actor>`** writes an approval: the actor and the instant, `draft` to `stable`, and a new `generated.at` when the text changed since it was committed. It refuses an actor `.ksor/governance.yaml` does not name, never guesses who approved, and writes nothing if any document is refused.

**`ksor build --json`** prints one JSON object for a program: the `build_id` and what was written, or every refusal as `{ slug, path, why, fix }`. Exit codes are unchanged.
