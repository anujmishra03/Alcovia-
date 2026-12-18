# Alcovia Assistant Tools

A lightweight, dependency-free Node.js HTTP service implementing eight tools for student mentoring workflows using the supplied synthetic JSON dataset.

All date-sensitive operations use `data/meta.json` as the reference clock. No external AI model or UI is required.

## Run and Test

**Requirements:** Node.js 18+

```bash
npm install
npm start
npm test
```

Runs on port `3000` by default. Configure another port using `PORT`.

## Available Tools

`list_students`, `get_roadmap`, `list_sessions`, `get_progress`, `search_faqs`, `reschedule_session`, `escalate_to_coach`, `log_feedback`.

## API

- `GET /tools` — Returns tool descriptions and JSON schemas.
- `POST /tools/<tool_name>` — Executes a tool.
- `POST /reset` — Restores original data and clears the action log.

Requests use `{ "caller_id": "...", "role": "...", "args": {} }`.

Supported roles: `teen`, `parent`, `coach`.

Responses use `{ "ok": true, "data": {} }` on success and `{ "ok": false, "error": { "code": "...", "message": "..." } }` on failure.

Error codes: `forbidden`, `not_found`, `invalid_request`, `needs_clarification`.

## Data Findings and Decisions

- Teens, parents, and coaches have distinct access scopes based on student relationships and coach caseloads.
- F017 is newer than the conflicting rescheduling FAQ; its 12-hour notice and three-reschedules-per-month limits take precedence.
- Internal FAQs and session notes are restricted to authorized roles.
- Duplicate session S057 is returned once; student IDs are matched case-insensitively.
- Invalid progress dates are excluded from date filtering; date ranges are inclusive.
- Rescheduling rejects past times, conflicts, invalid time zones, and requests violating scheduling limits.
- `data/meta.json` provides the reference clock instead of the system clock.
- Original data files are the reset baseline. Session changes persist in `state/sessions.json`; successful actions are appended to `actions_log.jsonl`.
- Actions create local records only; no external messages are sent.

## Access Control and Testing

- Teens access only their own records, parents only linked students, and coaches only assigned students.
- Unknown and inaccessible student IDs return distinct errors without exposing private data.
- Tests use Node.js built-in `node:test` and cover sample calls, functionality, authorization, privacy, edge cases, and regressions.

**Test result:** 25 tests passing, 0 failing.