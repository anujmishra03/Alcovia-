
'use strict';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { runTool, reset, tools } = require('../service');

beforeEach(() => reset());
after(() => reset());

const call = (name, caller_id, role, args = {}) =>
  runTool(name, { caller_id, role, args });

test('parent lists only linked students without exposing contact details', () => {
  assert.deepEqual(
    call('list_students', 'P001', 'parent'),
    {
      students: [
        {
          student_id: 'ST001',
          name: 'Ishaan Verma',
          grade: 8,
          coach_id: 'C01',
          status: 'active'
        }
      ]
    }
  );
});

test('authorization distinguishes own, linked, unrelated, and unknown students', () => {
  // A teen can access their own roadmap.
  assert.equal(
    call('get_roadmap', 'ST001', 'teen', {
      student_id: 'ST001'
    }).student_id,
    'ST001'
  );

  // A linked parent can access their student's roadmap.
  assert.equal(
    call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST001'
    }).student_id,
    'ST001'
  );

  // A parent cannot access an unrelated student.
  assert.throws(
    () => call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST002'
    }),
    { code: 'forbidden' }
  );

  // Unknown student IDs return not_found.
  assert.throws(
    () => call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST099'
    }),
    { code: 'not_found' }
  );

  // A parent cannot use the coach role.
  assert.throws(
    () => call('list_students', 'P001', 'coach'),
    { code: 'forbidden' }
  );
});

test('siblings, multiple parents, and coach caseloads are scoped correctly', () => {
  assert.deepEqual(
    call('list_students', 'P004', 'parent').students.map(
      student => student.student_id
    ),
    ['ST005', 'ST006']
  );

  assert.deepEqual(
    call('list_students', 'P007', 'parent').students.map(
      student => student.student_id
    ),
    ['ST008']
  );

  assert.throws(
    () => call('get_roadmap', 'C01', 'coach', {
      student_id: 'ST003'
    }),
    { code: 'forbidden' }
  );

  assert.equal(
    call('get_roadmap', 'C01', 'coach', {
      student_id: 'ST012'
    }).student_id,
    'ST012'
  );
});

test('session lists sort correctly, use the meta clock, and hide internal notes', () => {
  const sessions = call('list_sessions', 'ST001', 'teen', {
    student_id: 'ST001',
    status: 'upcoming'
  }).sessions;

  assert.deepEqual(
    sessions.map(session => session.session_id),
    ['S001', 'S016']
  );

  assert.ok(
    sessions.every(session => !('internal_note' in session))
  );

  const otherSessions = call('list_sessions', 'ST004', 'teen', {
    student_id: 'ST004',
    status: 'upcoming'
  }).sessions;

  assert.equal(
    otherSessions.some(session => session.status === 'cancelled'),
    false
  );
});

test('progress handles case mismatch, inclusive date bounds, and malformed dates', () => {
  const result = call('get_progress', 'P012', 'parent', {
    student_id: 'ST012',
    from: '2026-11-01',
    to: '2026-12-21'
  }).entries;

  assert.deepEqual(
    result.map(entry => entry.date),
    ['2026-11-06', '2026-12-05', '2026-12-10', '2026-12-17']
  );

  assert.throws(
    () => call('get_progress', 'P012', 'parent', {
      student_id: 'ST012',
      from: '2026-12-22',
      to: '2026-01-01'
    }),
    { code: 'invalid_request' }
  );
});

test('FAQ search ranks direct matches and hides internal entries from families', () => {
  const teenResults = call('search_faqs', 'ST004', 'teen', {
    query: 'how long is a mentor session'
  }).results;

  assert.equal(teenResults[0].faq_id, 'F004');

  const parentResults = call('search_faqs', 'P001', 'parent', {
    query: 'escalation SLA'
  }).results;

  assert.equal(parentResults.length, 0);

  const coachResults = call('search_faqs', 'C01', 'coach', {
    query: 'escalation SLA'
  }).results;

  assert.equal(coachResults[0].faq_id, 'F021');
});

test('rescheduling persists, creates a log, and updates later session listings', () => {
  const moved = call('reschedule_session', 'P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-28T17:30:00+05:30'
  });

  assert.equal(
    moved.session.start,
    '2026-12-28T17:30:00+05:30'
  );

  const sessions = call('list_sessions', 'P014', 'parent', {
    student_id: 'ST014',
    status: 'upcoming'
  }).sessions;

  assert.ok(
    sessions.some(
      session =>
        session.session_id === 'S005' &&
        session.start === moved.session.start
    )
  );

  // An unrelated parent cannot reschedule this session.
  assert.throws(
    () => call('reschedule_session', 'P001', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30'
    }),
    { code: 'forbidden' }
  );

  // Reset restores the original session date.
  reset();

  const restoredSessions = call('list_sessions', 'P014', 'parent', {
    student_id: 'ST014',
    status: 'upcoming'
  }).sessions;

  assert.equal(
    restoredSessions.find(session => session.session_id === 'S005').start,
    '2026-12-29T16:30:00+05:30'
  );
});

test('invalid and too-late rescheduling requests are refused', () => {
  assert.throws(
    () => call('reschedule_session', 'ST001', 'teen', {
      session_id: 'S001',
      new_datetime: '2026-12-22T19:00:00'
    }),
    { code: 'invalid_request' }
  );

  assert.throws(
    () => call('reschedule_session', 'ST001', 'teen', {
      session_id: 'S001',
      new_datetime: '2026-12-20T19:00:00+05:30'
    }),
    { code: 'invalid_request' }
  );

  assert.throws(
    () => call('reschedule_session', 'ST001', 'teen', {
      session_id: 'S001',
      new_datetime: '2027-01-05T17:30:00+05:30'
    }),
    { code: 'invalid_request' }
  );
});

test('actions create scoped coach tasks and feedback records', () => {
  const task = call('escalate_to_coach', 'P009', 'parent', {
    student_id: 'ST009',
    reason: 'mentor_change',
    summary: 'Requested mentor change.'
  });

  assert.deepEqual(task.task, {
    task_id: 'T-0001',
    student_id: 'ST009',
    coach_id: 'C02',
    reason: 'mentor_change'
  });

  const feedback = call('log_feedback', 'ST010', 'teen', {
    student_id: 'ST010',
    text: 'Workshop was too fast.'
  });

  assert.equal(feedback.feedback.student_id, 'ST010');

  assert.throws(
    () => call('log_feedback', 'P001', 'parent', {
      student_id: 'ST010',
      text: 'x'
    }),
    { code: 'forbidden' }
  );
});

test('tool schemas are exposed and reset clears state and action log', () => {
  assert.equal(tools.length, 8);

  assert.ok(
    tools.every(
      tool => tool.description && tool.parameters.type === 'object'
    )
  );

  call('log_feedback', 'ST001', 'teen', {
    student_id: 'ST001',
    text: 'Good.'
  });

  reset();

  const actionLogPath = path.join(__dirname, '..', 'actions_log.jsonl');

  assert.equal(fs.existsSync(actionLogPath), false);
});
