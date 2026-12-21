---
"@panaversity/ksor": patch
---

The MCP door is now built as a plain request handler that a host binds, instead
of being built inside the code that opens the port. `ksor serve` behaves exactly
as before: same answers, same refusals, same boot report, same drain.

What changed underneath, for anyone embedding the gateway:

- `createDoor(composition, options)` returns `{ fetch, close, … }` with no
  listener. `runHttp` is now that door plus a Node socket.
- `composeFrom({ instanceText, registration, version })` composes from values;
  `compose(path, version)` is the wrapper that reads the two files.
- The schema version the boot gate requires is a constant held equal to
  `schema.sql` by a test, so the gate no longer reads a file on every check.

One ordering difference: a broken `system/gateways/content.ts` is now reported
before a missing database variable, where it used to be reported after.

This is the first step toward running the door on hosts that have no
filesystem and no listening socket (Cloudflare Workers is the goal). No such
host ships in this release.
