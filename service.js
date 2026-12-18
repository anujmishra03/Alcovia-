
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const STATE = path.join(ROOT, 'state');
const ACTIONS = path.join(ROOT, 'actions_log.jsonl');

const file = (name) => path.join(DATA, `${name}.json`);

const readJson = (name) =>
  JSON.parse(
    fs.readFileSync(file(name), 'utf8').replace(/^\uFEFF/, '')
  );

const clone = (value) => JSON.parse(JSON.stringify(value));

const baseline = Object.fromEntries(
  [
    'students',
    'parents',
    'coaches',
    'roadmaps',
    'sessions',
    'progress_logs',
    'faqs',
    'meta'
  ].map((name) => [name, readJson(name)])
);

let store;

function loadStore() {
  store = clone(baseline);

  const saved = path.join(STATE, 'sessions.json');

  if (fs.existsSync(saved)) {
    store.sessions = JSON.parse(fs.readFileSync(saved, 'utf8'));
  }
}

function saveSessions() {
  fs.mkdirSync(STATE, { recursive: true });

  fs.writeFileSync(
    path.join(STATE, 'sessions.json'),
    JSON.stringify(store.sessions, null, 2) + '\n'
  );
}

loadStore();


class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new ToolError(code, message);
};

const norm = (s) => String(s).trim().toLowerCase();

const iso = (s) => new Date(s);

const now = () => iso(store.meta.now);
const STOP_WORDS = new Set([
  'a','an','the','is','are','was','were','be','been','being','am',
  'i','me','my','we','our','you','your','he','she','it','its','they','them','their',
  'what','when','where','who','why','how','do','does','did','will','would','can','could','should','may','might','shall',
  'to','of','in','for','on','with','at','by','from','as','into','about','like','through','after','over','between','out','up','down','off',
  'than','too','very','just','also','and','or','but','if','then','so','that','this','these','those','there','here',
  'have','has','had','get','got','tell','please','want','need','know'
]);
const queryWords = (s) => [...new Set(norm(s).match(/[\p{L}\p{N}]+/gu) || [])].filter((w) => w.length > 1 && !STOP_WORDS.has(w));


function actor(callerId, role) {
  if (
    typeof callerId !== 'string' ||
    !callerId.trim() ||
    !['teen', 'parent', 'coach'].includes(role)
  ) {
    fail(
      'forbidden',
      'A valid caller identity and role are required.'
    );
  }

  let person;

  if (role === 'teen') {
    person = store.students.find(
      (x) => norm(x.student_id) === norm(callerId)
    );
  }

  if (role === 'parent') {
    person = store.parents.find(
      (x) => norm(x.parent_id) === norm(callerId)
    );
  }

  if (role === 'coach') {
    person = store.coaches.find(
      (x) => norm(x.coach_id) === norm(callerId)
    );
  }

  if (!person) {
    fail(
      'forbidden',
      'This caller identity is not valid for the supplied role.'
    );
  }

  return { role, person };
}


function visibleStudentIds(who) {
  if (who.role === 'teen') {
    return [who.person.student_id];
  }

  if (who.role === 'parent') {
    return who.person.student_ids;
  }

  return who.person.student_ids;
}


function requireStudent(id, who) {
  if (typeof id !== 'string' || !id.trim()) {
    fail('invalid_request', 'student_id is required.');
  }

  const student = store.students.find(
    (x) => norm(x.student_id) === norm(id)
  );

  if (!student) {
    fail('not_found', 'No student has that ID.');
  }

  if (
    !visibleStudentIds(who).some(
      (x) => norm(x) === norm(student.student_id)
    )
  ) {
    fail(
      'forbidden',
      'You do not have access to this student.'
    );
  }

  return student;
}


function requireText(value, field, max = 2000) {
  if (typeof value !== 'string' || !value.trim()) {
    fail(
      'invalid_request',
      `${field} must be a non-empty string.`
    );
  }

  if (value.trim().length > max) {
    fail(
      'invalid_request',
      `${field} must be ${max} characters or fewer.`
    );
  }

  return value.trim();
}


function dateOnly(value, field) {
  if (value === undefined) {
    return undefined;
  }

  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  ) {
    fail(
      'invalid_request',
      `${field} must be a valid YYYY-MM-DD date.`
    );
  }

  return value;
}


function familySession(s) {
  return {
    session_id: s.session_id,
    student_id: s.student_id,
    type: s.type,
    mentor_name: s.mentor_name,
    start: s.start,
    duration_min: s.duration_min,
    status: s.status,
    summary: s.summary_for_family || null
  };
}

function studentSummary(s) {
  return {
    student_id: s.student_id,
    name: s.name,
    grade: s.grade,
    coach_id: s.coach_id,
    status: s.status
  };
}

function canonicalCallerId(who) {
  return who.person[
    who.role === 'teen'
      ? 'student_id'
      : who.role === 'parent'
        ? 'parent_id'
        : 'coach_id'
  ];
}


function appendAction(action) {
  fs.appendFileSync(
    ACTIONS,
    JSON.stringify({
      ...action,
      created_at: store.meta.now
    }) + '\n'
  );
}


const tools = [
  {
    name: 'list_students',
    description: 'List only students the signed-in teen, parent, or coach is authorized to act for. Use when you need to confirm which students are in scope before taking another action. Do not use it to discover or infer access to unrelated students. Use name as an optional case-insensitive substring filter; an empty list means no matching accessible student.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Optional name fragment to filter accessible students.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_roadmap',
    description: 'Return goals and milestone statuses for one authorized student. Call only when the caller is allowed to view that student and you have the exact student_id; if the student is ambiguous, use list_students or ask for clarification. Unknown IDs return not_found and another family’s student returns forbidden.',
    parameters: {
      type: 'object',
      required: ['student_id'],
      properties: {
        student_id: {
          type: 'string',
          description: 'The exact student ID to retrieve the roadmap for.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'list_sessions',
    description: 'List a student’s family-visible sessions, ordered by start time. Call only for an authorized student. status=upcoming includes scheduled sessions after the dataset clock; status=past includes completed sessions at or before it. Omit status to list all non-cancelled sessions. Cancelled sessions and internal notes are never returned.',
    parameters: {
      type: 'object',
      required: ['student_id'],
      properties: {
        student_id: {
          type: 'string',
          description: 'The exact student ID whose sessions to list.'
        },
        status: {
          type: 'string',
          enum: ['upcoming', 'past'],
          description: 'Optional filter: upcoming or past.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_progress',
    description: 'Return progress log entries for one authorized student, optionally bounded by inclusive YYYY-MM-DD from/to dates. Call only when the caller is allowed to view that student. Entries with malformed dates are excluded because they cannot be safely placed in a range. Do not invent missing progress.',
    parameters: {
      type: 'object',
      required: ['student_id'],
      properties: {
        student_id: {
          type: 'string',
          description: 'The exact student ID whose progress to read.'
        },
        from: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive start date (YYYY-MM-DD).'
        },
        to: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive end date (YYYY-MM-DD).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'search_faqs',
    description: 'Search current FAQ text for a direct answer. Use for policy/program questions answerable from FAQs; do not guess or fabricate answers. Results are relevance ranked; internal FAQs are visible only to coaches. An empty result means the FAQ data does not support an answer.',
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
          description: 'A concise natural-language question or topic.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'reschedule_session',
    description: 'Move an upcoming scheduled session belonging to an authorized student. Call only after confirming the correct session_id and a new ISO-8601 datetime with timezone. Do not use for completed/cancelled/past sessions, for unavailable slots, or without authorization. Requires at least 12 hours before the existing session and permits at most 3 successful reschedules per student in the destination calendar month; conflicts and invalid times are refused.',
    parameters: {
      type: 'object',
      required: ['session_id', 'new_datetime'],
      properties: {
        session_id: {
          type: 'string',
          description: 'The session ID to reschedule.'
        },
        new_datetime: {
          type: 'string',
          format: 'date-time',
          description: 'New session start as ISO-8601 with timezone (e.g. 2026-12-28T17:30:00+05:30).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'escalate_to_coach',
    description: 'Create a coach task for an authorized student. Use only when the caller is asking to escalate an issue to the assigned coach. Provide a concise reason and factual summary; do not include secrets or data about other students. This records a task and does not send a message.',
    parameters: {
      type: 'object',
      required: ['student_id', 'reason', 'summary'],
      properties: {
        student_id: {
          type: 'string',
          description: 'The exact student ID the escalation is about.'
        },
        reason: {
          type: 'string',
          description: 'Short reason/category for the escalation.'
        },
        summary: {
          type: 'string',
          description: 'Factual summary of the issue for the coach.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'log_feedback',
    description: 'Record feedback or a complaint for an authorized student. Use only when the caller explicitly provides feedback to store. Do not use it to message anyone or to record data about unauthorized students. This stores the text for operations and does not send it to anyone.',
    parameters: {
      type: 'object',
      required: ['student_id', 'text'],
      properties: {
        student_id: {
          type: 'string',
          description: 'The exact student ID the feedback is about.'
        },
        text: {
          type: 'string',
          description: 'The feedback text to record.'
        }
      },
      additionalProperties: false
    }
  }
];


function runTool(name, request) {
  if (
    !request ||
    typeof request !== 'object' ||
    Array.isArray(request)
  ) {
    fail(
      'invalid_request',
      'Request body must be a JSON object.'
    );
  }

  const who = actor(request.caller_id, request.role);
  const args = request.args === undefined ? {} : request.args;

  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    fail('invalid_request', 'args must be a JSON object.');
  }

  switch (name) {
    case 'list_students': {
      if (args.name !== undefined && typeof args.name !== 'string') {
        fail('invalid_request', 'name must be a string.');
      }

      let ids = visibleStudentIds(who).map(norm);

      let list = store.students.filter(
        (s) => ids.includes(norm(s.student_id))
      );

      if (args.name?.trim()) {
        list = list.filter(
          (s) => norm(s.name).includes(norm(args.name))
        );
      }

      return { students: list.map(studentSummary) };
    }

    case 'get_roadmap': {
      const s = requireStudent(args.student_id, who);

      const roadmap = store.roadmaps.find(
        (r) => norm(r.student_id) === norm(s.student_id)
      );

      if (!roadmap) {
        fail('not_found', 'No roadmap is available for this student.');
      }

      return clone(roadmap);
    }

    case 'list_sessions': {
      const s = requireStudent(args.student_id, who);

      if (
        args.status !== undefined &&
        !['upcoming', 'past'].includes(args.status)
      ) {
        fail(
          'invalid_request',
          'status must be upcoming, past, or omitted.'
        );
      }

      const uniqueSessions = [
        ...new Map(
          store.sessions.map((x) => [norm(x.session_id), x])
        ).values()
      ];

      const list = uniqueSessions
        .filter(
          (x) =>
            norm(x.student_id) === norm(s.student_id) &&
            x.status !== 'cancelled'
        )
        .filter((x) => {
          const t = iso(x.start);

          if (Number.isNaN(t.valueOf())) {
            return false;
          }

          if (args.status === 'upcoming') {
            return x.status === 'scheduled' && t > now();
          }

          if (args.status === 'past') {
            return x.status === 'completed' && t <= now();
          }

          return true;
        })
        .sort((a, b) => iso(a.start) - iso(b.start));

      return { sessions: list.map(familySession) };
    }

    case 'get_progress': {
      const s = requireStudent(args.student_id, who);

      const from = dateOnly(args.from, 'from');
      const to = dateOnly(args.to, 'to');

      if (from && to && from > to) {
        fail('invalid_request', 'from must be on or before to.');
      }

      const entries = store.progress_logs
        .filter(
          (e) => norm(e.student_id) === norm(s.student_id)
        )
        .filter(
          (e) =>
            /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
            !Number.isNaN(Date.parse(`${e.date}T00:00:00Z`))
        )
        .filter(
          (e) => (!from || e.date >= from) && (!to || e.date <= to)
        )
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            a.log_id.localeCompare(b.log_id)
        )
        .map(({ log_id, student_id, date, text }) => ({
          log_id,
          student_id: s.student_id,
          date,
          text
        }));

      return { entries };
    }

    case 'search_faqs': {
      const q = requireText(args.query, 'query', 500);
      const words = queryWords(q);
      if (!words.length) fail('needs_clarification', 'Please provide a question or topic to search.');
      const ranked = store.faqs.filter((f) => f.audience !== 'internal' || who.role === 'coach').map((f) => {
        const hay = norm(`${f.question} ${f.answer} ${f.category}`).match(/[\p{L}\p{N}]+/gu) || [];
        const score = words.reduce((sum, w) => sum + (hay.includes(w) ? 1 : 0), 0);
        const questionWords = [...new Set((norm(f.question).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 && !STOP_WORDS.has(w)))];
        const exactBonus = questionWords.length > 0 && questionWords.every((w) => words.includes(w)) ? 2 : 0;
        return { faq: f, score: score + exactBonus, overlap: words.filter((w) => hay.includes(w)).length };
      }).filter((r) => r.overlap > 0).sort((a, b) => b.score - a.score || b.faq.updated_at.localeCompare(a.faq.updated_at) || a.faq.faq_id.localeCompare(b.faq.faq_id)).slice(0, 5);
      return { results: ranked.map(({ faq: f }) => ({ faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at })) };
    }
    case 'reschedule_session': {
      if (
        typeof args.session_id !== 'string' ||
        !args.session_id.trim()
      ) {
        fail('invalid_request', 'session_id is required.');
      }

      const raw = args.new_datetime;

      if (
        typeof raw !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw) ||
        Number.isNaN(Date.parse(raw))
      ) {
        fail(
          'invalid_request',
          'new_datetime must be a valid ISO-8601 datetime with timezone.'
        );
      }

      const wall = raw.match(
        /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/
      );

      const [year, monthPart, day, hour, minute, second = '0'] =
        wall.slice(1).map(Number);

      const checkDate = new Date(
        Date.UTC(year, monthPart - 1, day)
      );

      if (
        checkDate.getUTCFullYear() !== year ||
        checkDate.getUTCMonth() + 1 !== monthPart ||
        checkDate.getUTCDate() !== day ||
        hour > 23 ||
        minute > 59 ||
        second > 59
      ) {
        fail(
          'invalid_request',
          'new_datetime must be a valid ISO-8601 datetime with timezone.'
        );
      }

      const session = store.sessions.find(
        (x) => norm(x.session_id) === norm(args.session_id)
      );

      if (!session) {
        fail('not_found', 'No session has that ID.');
      }

      const student = requireStudent(session.student_id, who);

      if (
        session.status !== 'scheduled' ||
        iso(session.start) <= now()
      ) {
        fail(
          'invalid_request',
          'Only upcoming scheduled sessions can be rescheduled.'
        );
      }

      const target = iso(raw);

      if (target.getTime() === iso(session.start).getTime()) {
        return { session: familySession(session) };
      }

      if (target <= now()) {
        fail(
          'invalid_request',
          'The new session time must be in the future.'
        );
      }

      if (iso(session.start) - now() < 12 * 60 * 60 * 1000) {
        fail(
          'invalid_request',
          'Rescheduling requires at least 12 hours before the current session time.'
        );
      }

      const month = raw.slice(0, 7);

      const moves = fs.existsSync(ACTIONS)
        ? fs.readFileSync(ACTIONS, 'utf8')
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => {
              try {
                return JSON.parse(l);
              } catch {
                return null;
              }
            })
            .filter(
              (x) =>
                x?.action === 'reschedule_session' &&
                norm(x.student_id) === norm(student.student_id) &&
                String(x.new_datetime).slice(0, 7) === month
            ).length
        : 0;

      if (moves >= 3) {
        fail(
          'invalid_request',
          'This student has reached the limit of 3 reschedules in that calendar month.'
        );
      }

      const collision = store.sessions.some(
        (x) =>
          norm(x.student_id) === norm(student.student_id) &&
          norm(x.session_id) !== norm(session.session_id) &&
          x.status === 'scheduled' &&
          target < iso(x.start).getTime() + x.duration_min * 60000 &&
          iso(x.start).getTime() < target.getTime() + session.duration_min * 60000
      );

      if (collision) {
        fail(
          'invalid_request',
          'The new time overlaps another scheduled session for this student.'
        );
      }

      session.start = raw;

      saveSessions();

      appendAction({
        action: 'reschedule_session',
        caller_id: canonicalCallerId(who),
        role: who.role,
        session_id: session.session_id,
        student_id: student.student_id,
        new_datetime: raw
      });

      return { session: familySession(session) };
    }

    case 'escalate_to_coach': {
      const student = requireStudent(args.student_id, who);

      const reason = requireText(args.reason, 'reason', 100);
      const summary = requireText(args.summary, 'summary');

      const prior = fs.existsSync(ACTIONS)
        ? fs.readFileSync(ACTIONS, 'utf8')
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => {
              try {
                return JSON.parse(l);
              } catch {
                return null;
              }
            })
            .filter((x) => x?.action === 'escalate_to_coach').length
        : 0;

      const task = {
        task_id: `T-${String(prior + 1).padStart(4, '0')}`,
        student_id: student.student_id,
        coach_id: student.coach_id,
        reason
      };

      appendAction({
        action: 'escalate_to_coach',
        caller_id: canonicalCallerId(who),
        role: who.role,
        ...task,
        summary
      });

      return { task };
    }

    case 'log_feedback': {
      const student = requireStudent(args.student_id, who);

      const text = requireText(args.text, 'text');

      const prior = fs.existsSync(ACTIONS)
        ? fs.readFileSync(ACTIONS, 'utf8')
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => {
              try {
                return JSON.parse(l);
              } catch {
                return null;
              }
            })
            .filter((x) => x?.action === 'log_feedback').length
        : 0;

      const feedback = {
        feedback_id: `FB-${String(prior + 1).padStart(4, '0')}`,
        student_id: student.student_id
      };

      appendAction({
        action: 'log_feedback',
        caller_id: canonicalCallerId(who),
        role: who.role,
        ...feedback,
        text
      });

      return { feedback };
    }

    default:
      fail('not_found', 'Unknown tool.');
  }
}


function reset() {
  store = clone(baseline);

  if (fs.existsSync(STATE)) {
    fs.rmSync(STATE, { recursive: true, force: true });
  }

  if (fs.existsSync(ACTIONS)) {
    fs.unlinkSync(ACTIONS);
  }
}


module.exports = { runTool, tools, reset, baseline };
