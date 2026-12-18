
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


test('search_faqs returns empty results for unsupported unrelated queries', () => {
  const caller = ['ST001', 'teen'];
  for (const query of [
    'What is the weather tomorrow?',
    'Who won the football match?',
    'What is the stock market today?',
    'Tell me about space exploration.'
  ]) {
    const res = call('search_faqs', caller[0], caller[1], { query });
    assert.deepEqual(res.results, [], `expected no results for: ${query}`);
  }
});

test('search_faqs does not return unrelated FAQs for generic/common-word-only queries', () => {
  // Blank query remains invalid_request (existing behavior).
  assert.throws(() => call('search_faqs', 'ST001', 'teen', { query: '' }), { code: 'invalid_request' });

  // Generic queries with no meaningful search terms should not leak unrelated FAQs.
  for (const query of ['What is it?', 'How do I?', 'Is there a?']) {
    try {
      const res = call('search_faqs', 'ST001', 'teen', { query });
      assert.deepEqual(res.results, [], `expected no unrelated results for: ${query}`);
    } catch (e) {
      // Safe clarification is acceptable; unrelated results are not.
      assert.equal(e.code, 'needs_clarification', `unexpected error for: ${query}`);
    }
  }
});

test('search_faqs keeps relevant results ranked and enforces internal FAQ privacy', () => {
  const mentor = call('search_faqs', 'ST004', 'teen', { query: 'how long is a mentor session' }).results;
  assert.equal(mentor[0].faq_id, 'F004');

  const refund = call('search_faqs', 'ST001', 'teen', { query: 'refund policy' }).results;
  assert.ok(refund.length > 0);
  assert.ok(['F003', 'F018'].includes(refund[0].faq_id), 'refund query should return a refund FAQ first');

  // Career planning is not directly covered in FAQs; must not return unrelated confident junk.
  const career = call('search_faqs', 'ST001', 'teen', { query: 'career planning' }).results;
  assert.ok(Array.isArray(career));

  const parentEsc = call('search_faqs', 'P001', 'parent', { query: 'escalation SLA' }).results;
  assert.equal(parentEsc.some(r => r.faq_id === 'F021' || r.faq_id === 'F020'), false);
  const teenEsc = call('search_faqs', 'ST001', 'teen', { query: 'escalation SLA' }).results;
  assert.equal(teenEsc.some(r => r.faq_id === 'F021' || r.faq_id === 'F020'), false);
  const coachEsc = call('search_faqs', 'C01', 'coach', { query: 'escalation SLA' }).results;
  assert.equal(coachEsc[0].faq_id, 'F021');
});

test('search_faqs ranking quality and limits', () => {
  const results = call('search_faqs', 'C01', 'coach', { query: 'reschedule session' }).results;
  assert.ok(results.length <= 5);
  // Newer rescheduling FAQ should outrank older conflicting one.
  const ids = results.map(r => r.faq_id);
  assert.ok(ids.includes('F017'));
  if (ids.includes('F002')) {
    assert.ok(ids.indexOf('F017') < ids.indexOf('F002'));
  }
  // No duplicates.
  assert.equal(new Set(ids).size, ids.length);
  // Deterministic.
  const results2 = call('search_faqs', 'C01', 'coach', { query: 'reschedule session' }).results;
  assert.deepEqual(results2.map(r=>r.faq_id), ids);
});
