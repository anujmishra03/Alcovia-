# Alcovia Assistant Tools

Small, dependency-free Node.js HTTP service for the eight assistant tools. It uses the supplied synthetic JSON dataset; all date comparisons use `data/meta.json` (`2026-12-21T10:00:00+05:30`), never the system clock. No model or UI is included.

## Run and test

Requires Node.js 18+.

```bash
npm install   # no dependencies, but safe to run
npm start     # starts on port 3000 (set PORT to change it)
npm test      # runs the built-in node:test suite
```

## API

- `GET /tools` — returns model-facing tool descriptions and JSON argument schemas.
- `POST /tools/<name>` — runs a tool. Request body:
  ```json
  { "caller_id": "P001", "role": "parent", "args": { "student_id": "ST001" } }
  ```
  `role` must be `teen`, `parent`, or `coach`, and `caller_id` must match a record for that role.
- Success response: `{ "ok": true, "data": ... }`
- Error response: `{ "ok": false, "error": { "code": "forbidden|not_found|invalid_request|needs_clarification", "message": "..." } }`
- `POST /reset` — restores runtime session state and clears `actions_log.jsonl`.

## Data notes and decisions

- The data includes two conflicting rescheduling FAQs; F017 is newer, so rescheduling uses its 12-hour notice and three-per-month limit.
- FAQ results are relevance ranked and internal entries are coach-only.
- Progress includes a lowercase `st003` ID and a `17/12/2026` date; IDs are matched case-insensitively, while entries with unparseable dates are omitted from date filtering.
- Session S057 is duplicated and is returned once. Family session responses intentionally omit `internal_note`; cancelled sessions are excluded.
- Rescheduling also rejects past times and overlapping sessions. Date ranges are inclusive.
- Reset uses the original files as immutable baseline; runtime session moves persist in `state/sessions.json` and successful actions append to `actions_log.jsonl`.

## Access control

Access is resolved from the identity's record: teens see only themselves, parents see linked students, and coaches see their listed caseload. Unknown student IDs return `not_found`; known but inaccessible IDs return `forbidden`. No action sends a message. The service never exposes internal notes, contact details, or other students' data.
