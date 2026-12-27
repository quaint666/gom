# Test audit (prompt)

A prompt that tries to prove the code wrong, not to show that it runs. Run it before a release or after a large round of
building. `docs/repo-review.md` reviews the whole project; this one is only about tests and the code they guard. The rules
in `CLAUDE.md` (Tests) hold throughout.

## The oracle

Expected results come from `docs/requirements.md`, the decisions in `docs/decisions.md` and the standard a format follows
(an RFC, a test vector), never from the code. For each area, before writing any test, write down:

- what must be true of the input (preconditions), of the result (postconditions), and what never changes (invariants);
- every rule that is missing or unclear: limits, ties, empty values, clocks, error kinds. A behaviour no line covers gets
  a proposed requirement line for the owner to approve, not a test that pins what the code does today.

## Every code file gets one verdict

| Verdict | Meaning |
|---|---|
| covered | name the tests that fail when it breaks |
| test added | there was a gap under an existing requirement line |
| needs a line | behaviour with no requirement: propose the line |
| no test needed | say why in a few words (plain data, generated, wiring the build already checks, a screen only a person can judge) |

Read the existing tests with the same doubt: a wrong or missing requirement ID, an expected value worked out the way the
code works it out, a test that cannot fail, one that depends on order, time or the network, and two tests of one thing.

## What to try, where it applies

1. **Boundaries:** every limit at one below, at, and one above, with the limit written out in the test.
2. **Partitions:** each valid and each refused kind of input, and the refusal a person sees.
3. **Conditions:** where a wrong answer leaks, loses or lets someone in (sign-in, membership, delivery, keys, deletion),
   show each condition alone changes the outcome. Elsewhere both outcomes are enough.
4. **Combinations:** three or more settings that act together are tried in every pair.
5. **Order and time:** repeats, duplicates, steps out of order, retries, a restart in the middle, two at the same moment.
6. **Properties:** round trips, nothing lost or reordered, a filter only narrows, the order of input does not matter. Use
   parameterized tests; a new test package is the owner's decision.
7. **Hostile input:** empty, blank, NUL, broken Unicode, emoji sequences, -1, 0, the largest number, duplicates, a full
   disk, a dropped connection, a server that answers wrongly or lies.

Mock only what is outside: network, clock, randomness, a failing file system. The database is real (PostgreSQL per class).

## Prove the tests bite

For each area make at least five subtle breaks, more where rule 3 applies: an off-by-one, `&&` for `||`, a dropped guard,
swapped arguments, a skipped state update. **Run them**, one at a time, name the test that failed, and undo the break. A
break that no test catches is a finding: add the test.

## Order

Work by risk: auth and sessions; messages, sockets and delivery; keys and encryption (server, web, Android, and whether
the web and the app read each other); files and uploads; groups, contacts and privacy; notifications and calls; owner
tools and deletion; the rest of the web pages; the rest of Android; the Linux app; scripts and tools.

## Report and changes

- Keep the report outside the repository, one file per area, written as each area finishes, so another run can carry on.
  A security fault is never described in this public repository before it is fixed.
- Tests that pass on today's code go in pull requests, one per area, about 1,500 lines at most.
- A test that fails because of a real bug stays out of them: record the bug, with the test, in the report. Change no
  product code without the owner's word.
- Mark claims `[verified]`, `[stated]` or `[inferred]`, and say what was not run.
