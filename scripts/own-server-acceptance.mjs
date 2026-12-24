/**
 * The files of "Your own server" and "Sign-in on your own server"
 * (packages/ksor/docs/deploying.md), given to the programs that read them on that
 * server: `docker compose config` and `caddy validate`. Nothing is started and no port is opened. That they fit a new
 * project is `packages/ksor/src/own-server.integration.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const page = readFileSync(new URL("../packages/ksor/docs/deploying.md", import.meta.url), "utf8");
const recipe = /\n## Your own server\n([\s\S]*?)\n## /.exec(page)[1];
const signIn = /\n### Sign-in on your own server\n([\s\S]*?)\n### /.exec(page)[1];
const block = (holding, text = recipe) =>
  [...text.matchAll(/```\w*\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .find((code) => code.includes(holding));

const compose = block("image: caddy:");
const work = mkdtempSync(path.join(tmpdir(), "ksor-own-server-"));
const docker = (...args) => execFileSync("docker", args, { cwd: work, stdio: "inherit" });
try {
  mkdirSync(path.join(work, "caddy"));
  writeFileSync(path.join(work, "caddy", "Caddyfile"), block("reverse_proxy"));
  writeFileSync(path.join(work, "caddy", "sign-in"), block("reverse_proxy site", signIn));
  writeFileSync(path.join(work, "compose.yaml"), compose);
  writeFileSync(path.join(work, "database.yaml"), block("image: pgvector/"));
  writeFileSync(path.join(work, "sign-in.yaml"), block("build: ./site", signIn));
  for (const name of ["agent.env", "db.env", "site.env"]) writeFileSync(path.join(work, name), "");

  docker("compose", "-f", "compose.yaml", "config", "--quiet");
  for (const added of ["database.yaml", "sign-in.yaml"])
    docker("compose", "-f", "compose.yaml", "-f", added, "config", "--quiet");

  // The Caddy the recipe runs, reading the file where the recipe puts it.
  const image = /image: (caddy:\S+)/.exec(compose)[1];
  const mount = `${path.join(work, "caddy")}:/etc/caddy:ro`;
  for (const file of ["Caddyfile", "sign-in"]) {
    const read = ["--adapter", "caddyfile", "--config", `/etc/caddy/${file}`];
    docker("run", "--rm", "-v", mount, image, "caddy", "validate", ...read);
  }
  console.log("own server: Docker and Caddy accept every file");
} finally {
  rmSync(work, { recursive: true, force: true });
}
