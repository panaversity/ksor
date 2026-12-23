import path from "node:path";

import { describe, expect, it } from "vitest";

import { localCommand, namesCommand } from "./local-command.js";

const project = path.resolve("/work/acme");
const installed = path.join(project, "node_modules", "@panaversity", "ksor", "dist", "cli.mjs");
const stored = path.join(project, "node_modules", ".pnpm", "x", "node_modules", "k", "cli.mjs");

describe("localCommand", () => {
  it.each([
    ["npm/11.0.0 node/v24.0.0", installed, "npx ksor"],
    ["pnpm/11.0.0 npm/? node/v24.0.0", stored, "pnpm exec ksor"],
    ["bun/1.3.6", installed, "bunx ksor"],
    ["yarn/1.22.22 npm/? node/v24.0.0", installed, "npx ksor"],
    [undefined, installed, "npx ksor"],
  ])("%s", (agent, cli, expected) => {
    expect(localCommand(cli, project, agent)).toBe(expected);
    expect(localCommand(cli, path.join(project, "knowledge"), agent)).toBe(expected);
  });

  it("is `ksor` itself where that is a command: installed globally, or run once by npx", () => {
    const cached = path.resolve("/home/a/.npm/_npx/1f/node_modules/@panaversity/ksor/dist/cli.mjs");
    expect(localCommand(cached, project, "npm/11.0.0")).toBeNull();
    expect(localCommand(installed, path.resolve("/work/acme-two"), "npm/11.0.0")).toBeNull();
    expect(localCommand(path.resolve("/src/ksor/dist/cli.mjs"), project, undefined)).toBeNull();
  });
});

describe("namesCommand", () => {
  it.each([
    ["  fix: run `ksor build`, which regenerates every index", true],
    ["  fix: ksor build && ksor ingest --instance instance.md --flip", true],
    ["ksor build: 1 problem(s) — nothing written:", false],
    ["ksor serve · acme", false],
    ["  fix: put KSOR_DB_URL=postgresql://... in .env and run it again", false],
  ])("%s", (text, expected) => {
    expect(namesCommand(text)).toBe(expected);
  });
});
