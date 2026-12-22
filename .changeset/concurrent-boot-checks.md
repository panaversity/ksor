---
"@panaversity/ksor": patch
---

`ksor serve` starts faster when its database is a network hop away. The six start-up checks (schema, text-search configuration, governance, serving policy, published generation, embedding space) ran one after another, so a fresh process waited about sixteen database round trips before answering. They now run together. Every check still runs, and when more than one fails the same one is reported as before.

Measured with the real CLI through a 50 ms round trip: about 1,320 ms from launch to serving before, about 600 ms after. Beside the database the difference is small.

While the checks run, start-up briefly uses up to six pooled connections where it used one.
