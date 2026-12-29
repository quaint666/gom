# Gom
A small web chat for family and friends, joined by invite or with the owner's approval, replacing Zalo, with message history on the server. ASP.NET Core 10 (Kestrel) with raw WebSockets (no SignalR), PostgreSQL 19, EF Core 10 + Npgsql; in the browser, TypeScript with Preact (hooks, signals for state shared across a page), multi-page (`docs/decisions.md`, 2026-12-17). UI text is Vietnamese, with English as each person's choice (`Scripts/strings/`); code, docs and chat are English.

## Local setup
See `docs/development.md`. `dotnet test` needs `ConnectionStrings__Default` pointing at a PostgreSQL 19 server.

## Rules
- This repo is public: no secrets, hostnames, IPs, home-lab details or real people's data in any file or commit.
- Every environment-specific value (connection string, base URL, keys, allowed origins, storage path) comes from configuration; no hardcoded value.
- One source per value (a constant, a setting, the page shell's limits, one shared function); never repeat a hardcoded value. A limit the server holds reaches the page through `data-limits` and the app through `/api/client`, never as a copy. The one exception: tests write expected values out, so a changed value fails a test.
- Small, clear parts: a new feature gets its own file with its state private (the chat page: `createX(page)` in `Scripts/chat/`; styles: a part in `Styles/`), not more lines in a long one; reuse or extract a shared piece before writing a second copy (lesson 18 in `docs/lessons.md`).
- Warnings that mean a bug are build errors (`Directory.Build.props`). A new warning is fixed, not suppressed.
- Messages: one `last_seq` counter per conversation, bumped by `UPDATE ... RETURNING` in the same transaction as the insert; unique `(sender_id, client_id)` for idempotent sends; acknowledge and fan out only after COMMIT. A duplicate send must roll back its counter bump or look up first. The database is the truth; live delivery is a convenience.
- Sockets: one bounded queue and one writer loop per socket; a slow client is closed and resyncs from its cursor.
- Auth: cookie `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Lax`; an Origin check on every state-changing request and on the WebSocket upgrade; no state change on GET; membership checked on every send and on delivery.
- Queries: LINQ by default; interpolated `FromSql` / `ExecuteSql` only for atomic steps; never string-built SQL.
- No direct edits to `main`: one branch and one pull request per change, about 1,500 changed lines or fewer, not counting images and fonts (say why if more). Decisions are one line in `docs/decisions.md`.

## Tests
- A test checks `docs/requirements.md`, never what the code happens to do. A behaviour no line covers gets its line first, and H approves it.
- One clear behaviour per test, checked as a person or a client sees it (words on screen, requests sent, where they end up), not class names or internal state.
- The title starts with the requirement's ID (`it('ACC-6: …')`; on the server `[Trait("Requirement", "ACC-6")]`), only when that line says what the test checks; otherwise no ID.
- See a new test fail: break the behaviour on purpose.
- A bug fix starts with a test that fails because of that bug.
- Cover the refusal too: a failure, a signed-out visitor, a second tap.
- Same result every run: no real clock or network, no dependence on test order.
- A mutation score is for finding gaps, never a target.

## Docs
- `docs/architecture.md`: how it fits together (C4 diagrams, the main journeys) and why each choice; change it in the same PR as the code it describes.
- `docs/decisions.md`: what was decided, and why.
- `docs/next-session.md`: where things stand and what comes next.
- `docs/repo-review.md`: the prompt for a whole-repository review.
- `docs/test-audit.md`: the prompt for trying to break the code through its tests.
- `design/`: the mockups (images and HTML sources) and `design-notes.md`, the look and the product rules the screens assume.
