// Its own file because next.config.mjs cannot be imported by a test.

export function basePathFrom(value) {
  if (value === undefined || value === "") return "";
  const parts = value.replace(/^\//, "").replace(/\/$/, "").split("/");
  if (parts.some((part) => !/^[\w.~-]+$/.test(part) || /^\.{1,2}$/.test(part))) {
    throw new Error(
      `KSOR_BASE_PATH is ${JSON.stringify(value)}: write the path the site is served under, like repo or /repo, ` +
        "and leave it unset for a site at the root of its address",
    );
  }
  return `/${parts.join("/")}`;
}
