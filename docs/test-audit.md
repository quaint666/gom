# Test audit (prompt)

A prompt that tries to prove the code wrong, not to show that it runs. Run it before a release or after a large round of
building. `docs/repo-review.md` reviews the whole project; this one is only about tests and the code they guard. The rules
in `CLAUDE.md` (Tests) hold throughout.

## The oracle

Expected results come from `docs/requirements.md`, the decisions in `docs/decisions.md` and the standard a format follows
(an RFC, a test vector), never from the code. For each area, before writing any test, write down:

- what must be true of the input (preconditions), of the result (postconditions), and what never changes (invariants);
- every rule that is missing or unclear: limits, rounding, ties, empty and missing values, clocks and time zones, error
  kinds, each with the assumption taken, said out loud. A behaviour no line covers gets a proposed requirement line for
  the owner to approve, not a test that pins what the code does today.

## Every code file gets one verdict

| Verdict | Meaning |
|---|---|
| covered | name the tests that fail when it breaks |
| test added | there was a gap under an existing requirement line |
| needs a line | behaviour with no requirement: propose the line |
| no test needed | say why in a few words (plain data, generated, wiring the build already checks, a screen only a person can judge) |

Read the existing tests with the same doubt: a wrong or missing requirement ID, an expected value worked out the way the
code works it out, a test that cannot fail, one that depends on order, time or the network, and two tests of one thing.

## The test matrix

Before writing tests, each area's report gets a short matrix: the rules down the side, the seven kinds below across, and
the cases in the cells. A kind is left out only when it cannot apply, with one line saying why. The tests are written
from the matrix.

## What to try

1. **Boundaries:** every limit at one below, at, and one above, with the limit written out in the test.
2. **Partitions:** every valid and every refused kind of input, and the refusal a person sees.
3. **Conditions:** for every rule with more than one condition, a small truth table (MC/DC): each condition on its own
   flips the outcome while the others stay the same. Sign-in, membership, delivery, keys and deletion come first.
4. **Combinations:** three or more settings that act together are tried in every pair.
5. **State and time:** every allowed move and every forbidden or out-of-order one; doing a thing twice is the same as
   doing it once; duplicate events, retries, timeouts just before and after, clock and time-zone edges, a restart in the
   middle, two at the same moment.
6. **Properties:** round trips (`decode(encode(x)) == x`), nothing lost or reordered, a filter only narrows, the order of
   input does not matter. Property-based tests where the test stack already has them, parameterized tests over the matrix
   otherwise; a new test package is the owner's decision, so say where one would pay.
7. **Hostile input:** empty collections, blank strings, null and undefined, NUL, broken Unicode, emoji sequences, 0, -0,
   -1, NaN, Infinity, the largest number, duplicates, a full disk, a dropped connection, a server that answers wrongly or
   lies.

Mock only what is outside: network, clock, randomness, the file system. Never mock the project's own helpers. The
database is real (PostgreSQL per class).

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
