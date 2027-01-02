# Lessons for the next project

What building Gom taught, written for a project that starts from nothing. Each lesson says where it showed. **[verified]** means a
test, a code comment or a decision in this repository records it; **[judgement]** is how we read it.

## Server and C#

1. **Check a library's defaults against production before shipping.** Npgsql's default pool (100) equals PostgreSQL's default
   connection limit, so a pile-up behind one lock took every connection; its default also tried Kerberos encryption first and
   crashed inside `libgssapi_krb5`. Both are pinned by tests now (`ConfigTests.cs`) **[verified]**.
2. **Bound every write that touches many rows.** One transaction trimming 400,000 messages held the conversation lock for 26 s and
   kept sends waiting; batches of 5,000 fixed it, and disbanding a group got the same design (`MessageTrim.cs`, `GroupPurge.cs`)
   **[verified]**.
3. **Keep secrets sealed at rest from the first commit.** The two-step key was stored raw until 1.8; fixing it took a startup pass,
   a refusal to start without the key, and a coordinated key rollout (#290) **[verified]**.
4. **Load-test at the real memory limit.** PostgreSQL ran out of memory at 256 MB in a 10-million-message test, so staging and
   production run 512 MB **[verified: decisions]**.
5. **Name every response.** Many answers are anonymous objects (about 90 places) and no endpoint declares its response, so the
   page's types are written by hand. Use named records and `Produces<T>()` from the start, so a client can be generated or
   checked **[verified: counted 2027-01-02]**.

## Browser and TypeScript

6. **Check the client's types against the server from the start.** The page reads a response as `response.json() as T`, which TypeScript
   never verifies. Error codes (`ErrorCodeTests`) and 15 record shapes (`ApiShapeTests`) are checked by tests; the rest is not
   **[verified]**.
7. **`strict` TypeScript, `tsc` in CI and tests from the first commit.** That, not the language, is most of the safety a typed server
   language gives **[judgement]**.
8. **Count what each runtime dependency buys.** The pages shipped two until encryption; they now ship ten, most of them for
   cryptography, pictures and video, which should not be written by hand **[verified: `package.json`, 2027-01-02]**.
9. **Browser media APIs set the product's limits.** Converting video in the page is why a video must fit 45 MB; the browser's own
   recorder makes audio with no seekable length, so voice is WAV, about ten times the size **[verified: next-session.md]**. Converting
   on the server would remove both limits and cost its memory; decide that on purpose.
10. **Test in more than Chrome.** The hover grace on the reactions card works in Chrome and not in Firefox, so it is an enhancement
    and not a feature **[verified: decisions]**.
11. **Give a list row one key for its whole life.** A message was keyed `p:<clientId>` while sending and `m:<id>` once sent, so the
    page drew its row again at the moment of confirmation, and a tap on play went to a card that was thrown away (#289)
    **[verified]**.

19. **Preact is not lit-html under a different name; three places differ.** (a) It draws a moment after a change, so a flag read from
    state is stale in the same instant: two quick submits sent twice until the guard became a plain flag (`useBusy`). Tests that draw
    at once (`setup.ts`) cannot see this, so `view-scheduling.test.tsx` runs with the browser's timing **[verified: it failed four ways
    before the fix]**. (b) It writes a name the element has as a property, so `spellcheck="false"` and `autocorrect="off"` become true
    words-as-booleans; set them as attributes with a ref (`view/attrs.ts`) **[verified: from Preact's source, not seen in a browser]**.
    (c) Two pages in one place are one tree: a `key` per step makes it draw the other one new, as lit-html's two templates did
    **[verified]**. (d) Preact has a dev mode, `preact/debug`: it throws for a plain mistake and logs the quiet ones (a key used twice,
    a button inside a button, an update to a part that is gone). It is in the tests (`setup.ts` makes each log fail its test) and in
    `npm run watch` (`Scripts/dev.ts`), never in the production bundle (`build.mjs` fails if it finds it there) **[verified: a repeated
    key failed 7 tests; production has none of its text]**.
    (e) With `@preact/signals`, a part is drawn again only when a signal it reads changes, not whenever its parent is. A box the person
    flips by hand (a switch) is therefore not put back by an error shown elsewhere on the page: the part must change the value it reads
    and change it back (`owner/store.ts`, `setOpen`) **[verified: owner-parts.test.ts failed first; lit-html left the same box turned,
    so this was already wrong before the move]**.
20. **For a port, spot checks are not enough: compare the old page with the new one.** The old tests and a few mutations passed 1,631
    tests while 13 of 14 ported pages differed from the lit-html ones. Recording what the old code did in a scenario (the page after
    each step, each call, the focus) and replaying it on the new code found two real differences: buttons that came on again while the
    page was leaving, where a second tap does the thing twice **[verified]**. Such records are a net for the port only, and were not
    kept: what a test checks from then on is `docs/requirements.md`.

## Architecture and decisions

12. **The database is the truth; live delivery is a convenience.** Sockets drop; a client resyncs from its cursor. This held up
    everywhere **[verified: architecture.md]**.
13. **Write each decision as one line, including what was dropped.** Why R8 shrinking, link cards, a webhook and a licence other than
    AGPL were not done is in `decisions.md`, so the question is not asked twice **[verified]**.
14. **Weigh a feature by what a person gains against what it costs to keep.** R8 halved the download (14.3 to 7.45 MB) and was
    declined because keeping WebRTC working needed keep rules and a call test on every build **[verified: decisions]**.

## Process

15. **A file every pull request appends to will conflict.** `docs/decisions.md` conflicted twice in one session when two PRs each added a
    last line **[verified]**; one file per topic, or collecting the lines at release, would avoid it **[judgement]**.
16. **Break a new test on purpose, and rebuild before trusting the next run.** Every test here was shown to fail first. Once, a build
    left over from a broken version was run after the code was restored, and a refusal check passed for the wrong reason; a rebuild
    exposed it **[verified: 2026-12-02]**.
17. **A class name in a global stylesheet reaches every element that uses it.** The row that takes your own reaction back was called
    `me`; a bare `.me` rule in another page's stylesheet (the profile card) stacked and boxed it, in every browser. No test saw it:
    jsdom draws no CSS, and the mockup had no other stylesheet. A look at the real page in three browsers did **[verified: 2026-12-02]**.
    Name a new class for what it is, scoped to its place, and look at every new element in the real app and not only a mockup.
18. **Give each part its own file and state while it is small.** Gom did this late, more than once. `chat.ts` grew to 2,762 lines,
    one function with 55 shared variables, which could not be split by moves alone and became `createX(page)` features in
    `Scripts/chat/` **[verified: git history, redesign.md]**. One 1,131-line stylesheet made every style change a hunt and every
    merge a conflict **[verified: decisions]**. On the server, six places wrote the conversation lock by hand although `LockGroup`
    held it (bbb63f1), and shared code had to be moved out of the endpoint files (f464ca2) **[verified: git history]**. Before
    adding to a long file, ask what the new thing owns and give that its own part; before writing a block a second time, make it
    one function or component **[judgement]**.
19. **A rollback puts the code back, not the data.** Whatever one release stores, the one before it must be able to read. Our CI
    ran the old build on the new build's database, but wrote only what someone had listed, so a release that added threads, a
    kind the old build does not know (`docs/decisions.md`, 2026-12-28), had nothing in CI to stop it **[verified: read from
    `upgrade-test.sh`]**. So:
    - Teach reading a new value in one release and write it in the next.
    - Decide at the start what a build does with a value it does not know. Ignoring suits something cosmetic; refuse loudly
      where it controls access or money **[judgement]**.
    - Declare the allowed values where a machine can read them (a `CHECK` list, a schema file) and have CI compare them with
      the previous release's. Sample data only covers what someone remembered.
    - A list of values covers only values. For columns and tables, have CI check that everything the old schema had is still
      there with the same type, and that an added column may be left out on insert. For stored JSON, only add fields, and pin
      the shape in a test. For encrypted or binary formats, write a version number inside and have a reader refuse one it does
      not know **[judgement]**.
20. **Settle early only what is expensive to change.** Use cases cannot all be known on day one. Ask of each choice: if we change
    our mind in a year, is it one file, or every table, client and test? Who may read the words, which clients there will be and
    what an old version must still understand are the second kind. Gom added encryption to a working chat, and its readable
    mode and the tests that send readable words stayed beside it **[verified]**. Write each such choice with what would change
    it, and keep every other choice cheap to undo **[judgement]**.
21. **A rule that two clients follow is written once, or tested by shared cases.** The web and the Android app each have about
    4,200 lines of encryption logic, on two different MLS libraries. Share expected results as data from the second client's
    first day, for decisions (may this be sent readable?) as well as byte formats **[judgement; the rest verified]**.
