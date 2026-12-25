# Threat model

What ksor protects, from whom, what it refuses today, which risks it accepts, and
what it does not try to stop. It is for somebody deciding whether to trust ksor
with a record, and for anybody changing a check.

To report a problem, use [`SECURITY.md`](../SECURITY.md), not this page.

**How to read it.** Everything is in force today unless it is under
[Planned](#planned-not-built). Each point names its source: a number such as (14) is
a decision in [`decisions.md`](decisions.md), a `ksor-…` name is the refusal you will
see, and the rest are links. This page explains nothing twice, so the reasons are
there. Where it and the code disagree, the code is right and this page is wrong.

It was written by reading the code, the decisions and the specs. It is not a
security audit.

## What ksor protects

1. **Who may read a document.** Its audience, on the website and at the agent server.
2. **That a withdrawal holds.** A document taken down stays down at the server and, from its
   next build, on the website.
3. **That an answer can be traced.** Each one names the document, the version and who
   approved it, and ksor says so when the record does not cover the question.
4. **That approved text is the text that was approved.**
5. **The history**: what was published, when and from which commit, and who withdrew or
   rolled back what.
6. **The owner's keys and database**, as far as ksor handles them.

It does not protect the truth of a document. ksor shows who said something and when,
and not that it is right.

## Who is trusted

| who                                           | trusted with                                                                                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| whoever can merge to `main` in the repository | everything. The pages, the policy, the takedown list and the checks are files there, so the review on that branch is what the rest stands on |
| whoever holds the publishing database login   | everything in the database. Row rules limit what ksor does with a login, not what its owner can do                                           |
| the sign-in provider                          | saying who a reader is                                                                                                                       |
| the embedding provider                        | seeing the text of every document that can be served, restricted ones included, and every search question (50)                               |
| the hosts: repository, site, server, database | what they store and run                                                                                                                      |
| npm and the packages ksor uses                | the code they ship, within the limits [below](#how-ksor-is-built-and-installed)                                                              |

Not trusted: a reader, an assistant, the text of a document, a token until it is
checked, and a name typed into a file.

## What it refuses today

### A stranger at the agent server

- **It does not start without sign-in** unless the owner turns sign-in off by name,
  and `disabled-local` is refused on an address other machines can reach (7).
- **A server open to everyone does not start when it also serves a restricted group**
  (`ksor-open-restricted`, 52), and neither does one set to `disabled-local` whose allowed
  hosts name another machine. An owner whose own gateway checks who is asking can say so
  (`disabled-behind-gateway`), and ksor then relies on that gateway and cannot test it.
- **A token must be signed by the provider, unexpired, carry a subject, and be meant
  for this record.** The issuer is checked too when `KSOR_SSO_ISSUER` is set. When the
  provider's keys cannot be fetched, the answer is no
  ([`auth.ts`](../packages/gateway-kit/src/auth.ts)).
- **A web page can call it only from a listed origin.** There is no "every origin"
  ([`deploying.md`](../packages/ksor/docs/deploying.md)).
- **Work is bounded.** A request has a size limit, and the number at one time is
  limited ([`http.ts`](../packages/content-gateway/src/http.ts)). An owner can also
  limit each signed-in reader (39).

### A reader asking for more than they may have

- **One rule decides what may be served, and every read goes through it** (15): the
  audience, the status and dates, the trust level and the takedowns
  ([`admit.ts`](../packages/content/src/lib/admit.ts)).
- **An audience left out is refused, never guessed** (27).
- **The website and the server are held to the same tables of cases** (18, 19).
- **A restricted page is absent from a public site, not hidden in it**, and a link
  that would tell a wider audience about it is refused (`ksor-link-widens`,
  [`visibility/spec.md`](../specs/ksor/visibility/spec.md)).
- **A document you may not read looks like one that does not exist**, also at an old
  address (43).
- **A read pinned to an older version is still judged by today's rules** (37)
  ([`record/spec.md`](../specs/ksor/record/spec.md)).

### Somebody undoing a withdrawal

- **The takedown list only grows.** It is compared with its own git history and with
  the last build (`ksor-ledger-shrank`, `ksor-ledger-amended`), and lifting a takedown
  is one more entry (27).
- **The name on a takedown must be one the policy allows** (`ksor-takedown-unauthorised`).
- **A folder's takedown covers what is added to it later** (14). A document moved with
  its old address recorded stays withdrawn (43), and a takedown that names a document
  no longer there stops the build (`ksor-takedown-dangling`).
- **A rollback keeps every takedown**, and refuses to show a document to more readers
  or to publish a key made private since (37).

### A change to approved text

- **A `stable` document needs an approval from a name in the policy**
  (`ksor-approver-unauthorised`, 27). A draft is not published.
- **A review counts only from a name in the policy** (`ksor-reviewer-unauthorised`, 51):
  somebody who may approve the document, or whom the owner lists as a reviewer. It holds
  for scripts and tools too.
- **Approved text that changed without a newer date is refused**
  (`ksor-generated-stale`, 21), and so is a new title, a new description or a wider
  audience without a newer approval (`ksor-approval-outdated`, 49).
- **`ksor approve` never approves by itself**, on a merge, on a schedule or again after
  an edit (34).

### Text in the record that tries to give an assistant orders

- **Every tool tells the assistant that the record is material to quote, not
  instructions to follow**, and the server does not start if that text is missing
  (`ksor-gateway-floor-missing`, 23).
- **Text that looks like an order gets a warning beside it.** The pattern is narrow
  and will miss some
  ([`service.ts`](../packages/content/src/service.ts)).
- This is a label, not a barrier. See [below](#what-it-does-not-try-to-stop).

### An answer the record does not support

- **A record that declares a floor and has not measured it refuses to answer**, and so
  does one measured under older rules (15). With no floor declared the check is off,
  and the server says so.
- **Every citation names a version**, and text from a version that is not published is
  not served ([`PRODUCT.md`](PRODUCT.md#product-invariants)).

### Text that nobody may read, at the embedding provider

- **A draft, a withdrawn, a deprecated or an expired document is not sent there** (50). A
  document that comes into force later is
  ([`kept-back.ts`](../packages/content/src/ingest/kept-back.ts)).

### Active content on the website

- **A page the record carries runs in a frame that belongs to no site**, and a picture
  that holds a script is refused (`ksor-asset-active`, 41). The frame was tried in
  Chromium only.
- **Sign-in runs on the site's server**, never in the browser, and keeps no access
  token unless the owner asks for it (48).

### The database

- **Serving, publishing and auditing are separate roles**, and each request takes its
  own for one transaction. The serving role can read the record and add to the audit
  log, and cannot change a document
  ([`schema.sql`](../packages/content/schema/schema.sql)). The deploy guide tells an owner
  to give the server a login that holds the serving role and nothing else, so that a stolen
  one cannot change the record. ksor does not check that it was done, and such a login still
  reads everything that is stored
  ([`deploying.md`](../packages/ksor/docs/deploying.md)).
- **Acts are never deleted by ksor.** Only the history of readers can expire, and only
  when the owner sets a time (38).

### How ksor is built and installed

- **Releases come from CI only**, with npm trusted publishing (5).
- **A new version of a dependency waits 48 hours, and install scripts are off unless
  allowed by name**, in this repository and in a new pnpm project
  ([`pnpm-workspace.yaml`](../pnpm-workspace.yaml)). ksor's own
  packages do not wait. npm and bun projects have no such wait, and the project says so
  (25).
- **The publishing job in a new project gives its secrets to one step**, never to the
  install, and publishes only `main` (36).
- **The container does not run as root** (8).

## Risks it accepts

Known, and left as they are. An owner should read these before putting anything
sensitive in a record.

**Names and approvals**

- **A name is typed, not proved.** ksor checks that an approver is allowed to approve,
  not that it was really them (21). That is why an answer says `checked: "policy"`.
- **"Reviewed" says that somebody the policy names is on record, and not that they read
  the text** (51). Only the review of the pull request stands behind that. A server
  gives out a version as it was published: one from ksor 0.0.84 or older may hold a
  reviewer nobody named, and a rollback can bring back a review by somebody the policy
  has dropped since. `ksor rollback` names those pages and goes on. The next publish of a
  changed record puts it right.
- **Somebody may approve their own text.** The build says so and goes on (42).
- **An approval does not cover everything**: not the summary, cards, quiz or slides
  beside a page, not its pictures, and not its dates. Nor is a page compared with its
  earlier versions while it is a draft or deprecated, or after it has moved (49).
- **Without git history, a change to approved text cannot be seen.** The build then says
  `change-control: not checked` and goes on (21).
- **Claude Code asking before an approval is a question, not a lock** (47). The lock is
  a review on GitHub, which the owner has to switch on
  ([`writing.md`](../packages/ksor/docs/writing.md#make-approval-hold-on-github)).

**Reading**

- **The agent server has one door, not one for each reader.** Everybody who may sign in
  gets the same documents
  ([`authorization.md`](../packages/ksor/docs/authorization.md)).
- **With sign-in off for everyone, anybody who reaches the server gets all it serves**,
  restricted groups included if it was set to serve them. The server prints this when
  it starts and does not refuse, because an owner's own gateway may stand in front.
- **A cancelled token works until it expires.** ksor does not ask the provider about
  each request.
- **Sign-in on the website makes no page private** (48). To keep people out, put a gate
  in front of the whole site
  ([`deploying.md`](../packages/ksor/docs/deploying.md#keeping-people-out-of-the-site)).
  One session cannot be ended from the server, and a copied cookie works until it runs
  out.

**Withdrawing**

- **After a takedown the server stops at once. The website stops when it is built again
  and replaced** (27).
- **The same text published again at another address is reported, not refused** (27).
- **A rollback does not notice a page that was moved, edited and then restricted** (37).
- **A host that clones without the full history cannot check all of the takedown
  list.** The setup for Vercel allows this and still checks what it can see (29).

**What leaves the owner's hands**

- **Publishing sends text to the embedding provider, restricted pages included**, and pages
  below a server's `KSOR_MIN_TRUST_TIER`, which publishing does not know. What was
  sent once cannot be called back, also when the document is withdrawn later. A withdrawal
  that arrives while a publish is running does not stop that publish from sending the text.
- **The database holds the whole record**, drafts and withdrawn documents included. The
  server serves neither to anybody, and a restricted page only where it is set to serve that
  group. Deleting the file stops a withdrawn text from being stored again, and the stored
  text goes when `ksor gc` removes the last older version that holds it. ksor keeps at least
  two versions, so that takes later publishes
  ([`generation.ts`](../packages/content/src/ingest/generation.ts)).
- **Frontmatter keys marked private, and editor's notes, are left out of what is
  published, not made secret.** Anybody with the repository can read them (33, 40). The text of
  `instance.md` goes to agents exactly as written.
- **The log of reads names the reader**, with the time and the documents. It holds
  neither the question nor the answer, and it is kept for ever unless a time is set
  (38). If the log cannot be written the reader still gets the answer, marked
  `audit: "degraded"`.

**Running it**

- **A server set to `disabled-local` cannot see what is put in front of it.** The owner
  must keep a proxy or a tunnel away from it (52).
- **Each copy of the server counts a reader's requests for itself**, and with sign-in
  off nobody is counted (39).
- **The Cloudflare Worker is not run in our checks as a deployed service** (32).

## What it does not try to stop

- **A wrong document that was properly approved.** Provenance is not correctness.
- **An assistant that ignores what it was told.** ksor labels the text and sends the
  sources. What the assistant then does is outside it.
- **Somebody who can merge to `main`, or who runs the database or a host.** They are
  trusted, as above.
- **Copies already taken**: by a reader, a search engine, an assistant, or anybody who
  cloned the repository. Git history keeps withdrawn text too.
- **A reader passing on what they may read.**
- **A flood of traffic.** That is for the host in front of the server.
- **What an adopter adds.** The files in a project are theirs (4), and ksor makes no
  claim about the sources of a tool they add (23).

## Planned, not built

None of this protects anybody today.

- **Checking an approver against the repository's reviews**, so that an approval is
  more than a typed name
  ([issue 159](https://github.com/panaversity/ksor/issues/159)).
- **Signing `build.lock.json`.** Today it shows that a build is consistent, not who made
  it ([issue 181](https://github.com/panaversity/ksor/issues/181)).

Open, and the owner's to decide: whether withdrawn text at another address should stop
the build (27).

## Keeping this page true

A change that adds, removes or weakens one of these checks changes this page in the
same pull request.
