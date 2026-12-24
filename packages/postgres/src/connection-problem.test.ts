import { describe, expect, it } from "vitest";

import { connectionProblem, databaseIn, dsnProblem } from "./connection-problem.js";

const coded = (message: string, code: string): Error => Object.assign(new Error(message), { code });

describe("what a person can do about a database that was not reached", () => {
  it("a database without TLS: the setting, and when it is acceptable", () => {
    const problem = connectionProblem(new Error("The server does not support SSL connections"));
    expect(problem?.said).toBe("The server does not support SSL connections");
    expect(problem?.fix).toContain("?sslmode=disable");
    expect(problem?.fix, "never offered for a database across the internet").toMatch(
      /private network[^]*over the internet/i,
    );
  });

  it("nothing listening on this machine: says what localhost means in a container", () => {
    const problem = connectionProblem(coded("connect ECONNREFUSED 127.0.0.1:5432", "ECONNREFUSED"));
    expect(problem?.said).toBe("connect ECONNREFUSED 127.0.0.1:5432");
    expect(problem?.fix).toContain("host.docker.internal");
  });

  it("reads the addresses out of a name that was tried twice", () => {
    // Node tries ::1 and 127.0.0.1 for `localhost` and reports an
    // AggregateError whose own message is EMPTY.
    const both = Object.assign(
      new AggregateError([
        coded("connect ECONNREFUSED ::1:5432", "ECONNREFUSED"),
        coded("connect ECONNREFUSED 127.0.0.1:5432", "ECONNREFUSED"),
      ]),
      { code: "ECONNREFUSED" },
    );
    const problem = connectionProblem(both);
    expect(problem?.said).toBe(
      "connect ECONNREFUSED ::1:5432, connect ECONNREFUSED 127.0.0.1:5432",
    );
    expect(problem?.fix).toContain("host.docker.internal");
  });

  it("a refusal from another host is not about containers", () => {
    const problem = connectionProblem(coded("connect ECONNREFUSED 10.0.0.7:5432", "ECONNREFUSED"));
    expect(problem).toEqual({ said: "connect ECONNREFUSED 10.0.0.7:5432", fix: null });
  });

  it("any other failure to connect is said, with nothing invented beside it", () => {
    const problem = connectionProblem(coded("getaddrinfo ENOTFOUND db.example.com", "ENOTFOUND"));
    expect(problem).toEqual({ said: "getaddrinfo ENOTFOUND db.example.com", fix: null });
  });

  it("a refused login: what to correct, and how a password is written in a URL", () => {
    const said = 'password authentication failed for user "app"';
    const problem = connectionProblem(coded(said, "28P01"));
    expect(problem?.said).toBe(said);
    expect(problem?.fix).toMatch(/user name or the password[^]*%40/);
  });

  it("a statement the database answered is not a connection problem", () => {
    expect(connectionProblem(coded('relation "x" does not exist', "42P01"))).toBeNull();
    expect(connectionProblem(new Error("anything else"))).toBeNull();
    expect(connectionProblem(null)).toBeNull();
  });
});

describe("a connection string that cannot work", () => {
  it("quotation marks are part of the value, and are what to remove", () => {
    for (const quoted of ['"postgres://u:secret@h/db"', "'postgres://u:secret@h/db'"]) {
      const problem = dsnProblem(quoted);
      expect(problem).toMatch(/quotation marks/);
      expect(problem, "the value is never repeated").not.toContain("secret");
    }
  });

  it("a value with no scheme is not a connection string", () => {
    expect(dsnProblem("db.example.com:5432/app")).toMatch(/postgresql:\/\//);
  });

  it("leaves every form the driver accepts alone", () => {
    for (const dsn of [
      "postgres://u:p@h/db",
      "postgresql://u:p@h/db?sslmode=disable",
      "socket:/var/run/postgresql?db=app",
      "/var/run/postgresql app",
      "",
    ]) {
      expect(dsnProblem(dsn), dsn).toBeNull();
    }
  });
});

describe("the database a connection string names", () => {
  it.each([
    ["postgres://u:p@localhost:5432/app", "app on localhost"],
    [
      "postgresql://u:p%40ss@ep-x.aws.example.com/my%20app?sslmode=require&options=endpoint%3Dx",
      "my app on ep-x.aws.example.com",
    ],
    ["postgres://u:p@[::1]:5432/app", "app on [::1]"],
    ["postgres://u:p@localhost/app?host=/var/run/postgresql", "app on /var/run/postgresql"],
    // The driver takes the last one, and the name in the address when it is empty.
    ["postgres://u:p@c.example/app?host=a.example&host=b.example", "app on b.example"],
    ["postgres://u:p@c.example/app?host=", "app on c.example"],
    ["postgres:///app", "app"],
    // The driver then takes the one called like its user, which can be anybody's.
    ["postgres://u:p@localhost", "<called like its user> on localhost"],
    ["postgres://u:p@localhost:5432/", "<called like its user> on localhost"],
  ])("%s", (dsn, named) => {
    expect(databaseIn(dsn)).toBe(named);
  });

  it.each(["/var/run/postgresql app", "postgres://u:p#w@h/db", ""])(
    "says nothing for %s",
    (dsn) => {
      expect(databaseIn(dsn)).toBeNull();
    },
  );
});
