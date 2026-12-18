# Alcovia Assistant Tools

A lightweight, dependency-free Node.js HTTP service implementing eight assistant tools for student mentoring workflows. It uses the supplied synthetic JSON dataset and exposes role-based access control, session management, progress tracking, FAQ search, coach escalation, and feedback logging.

All date comparisons use `data/meta.json` (`2026-12-21T10:00:00+05:30`) rather than the system clock. No external AI model or UI is included.

## Run and Test

**Requirements:** Node.js 18+

```bash
npm install
npm start
npm test
```

The service starts on port `3000` by default. Set the `PORT` environment variable to use a different port.

## Available Tools

| Tool | Description |
|---|---|
| `list_students` | List students accessible to the caller. |
| `get_roadmap` | Retrieve a student's goals and milestones. |
| `list_sessions` | List upcoming or past sessions. |
| `get_progress` | Retrieve progress logs with optional date filters. |
| `search_faqs` | Search relevant FAQs with role-based visibility. |
| `reschedule_session` | Reschedule an eligible upcoming session. |
| `escalate_to_coach` | Create a task for the assigned coach. |
| `log_feedback` | Record student feedback. |

## API

- `GET /tools` — Returns all eight tools with model-facing descriptions and JSON argument schemas.
- `POST /tools/<tool_name>` — Executes a tool.
- `POST /reset` — Restores the original dataset and clears the action log.

Example request:

```json
{
  "caller_id": "P001",
  "role": "parent",
  "args": {
    "student_id": "ST001"
  }
}
```

Supported roles: `teen`, `parent`, and `coach`.

**Success response:**

```json
{
  "ok": true,
  "data": {}
}
```

**Error response:**

```json
{
  "ok": false,
  "error": {
    "code": "forbidden",
    "message": "You do not have access to this student."
  }
}
```

Supported error codes: `forbidden`, `not_found`, `invalid_request`, and `needs_clarification`.

## Access Control and Data Protection

- Teens can access only their own records.
- Parents can access only linked students.
- Coaches can access only students in their assigned caseload.
- Unknown student IDs return `not_found`; known but inaccessible students return `forbidden`.
- Internal notes, contact details, and other students' data are not exposed to families.
- Actions record changes locally; no external messages are sent.

## Implementation Decisions

- **FAQ conflicts:** F017 is newer than the conflicting rescheduling FAQ, so its 12-hour notice and three-reschedules-per-month limits are applied.
- **FAQ visibility:** Results are relevance-ranked; internal FAQs are visible only to coaches.
- **Data normalization:** Student IDs are matched case-insensitively. Progress entries with unparseable dates are excluded from date filtering.
- **Session handling:** Duplicate session S057 is returned once. Cancelled sessions and internal notes are excluded from family responses.
- **Rescheduling:** Rejects past times, overlapping sessions, invalid time zones, and requests that violate notice or monthly limits. Date ranges are inclusive.
- **State management:** Original data files act as the reset baseline. Runtime session changes persist in `state/sessions.json`, and successful actions are appended to `actions_log.jsonl`.
- **Testing:** Uses Node.js built-in `node:test` with functional, authorization, regression, and sample-call coverage.