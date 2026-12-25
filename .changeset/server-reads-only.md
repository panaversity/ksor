---
"@panaversity/ksor": patch
---

The deploy guide now recommends a database login of its own for the agent server, one that can only read the record and add to its log. Two lines of SQL make it. Somebody who gets into the server can then not change, withdraw or delete a document through the database. Nothing in ksor behaves differently, and a server that uses the login you publish with goes on working. See "Give the server a login that can only read" in `deploying.md`.
