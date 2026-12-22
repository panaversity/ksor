---
"@panaversity/ksor": patch
---

**Keep a frontmatter key of your own private.** A document's frontmatter is published whole, including keys ksor does not know — so an internal `editors:` reached the website, `llms-full.txt` and every agent. Name it in `.ksor/governance.yaml`:

```yaml
private_keys: [editors]
```

The site, `ksor build --bundles` and the MCP server now carry the document without that key, with a comment saying it was withheld. Only your own keys may be private; status, sources and approval are always published. Anyone who can clone the repository still reads the key. After naming one, run `pnpm refresh`: generations ingested before that keep the value until `ksor gc` collects them.

Existing projects need the site half too: run `ksor migrate --write-site`. A site without it refuses the new policy key rather than publishing the value.
