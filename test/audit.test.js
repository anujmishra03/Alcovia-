
'use strict';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const { runTool, reset, tools } = require('../service');

beforeEach(() => reset());
after(() => reset());

const call = (name, caller_id, role, args = {}) =>
  runTool(name, { caller_id, role, args });

const expectErr = (fn, code) => {
  try {
    fn();
    assert.fail('expected error');
  } catch (e) {
    assert.equal(e.code, code);
    return e;
  }
};

const logPath = path.join(__dirname, '..', 'actions_log.jsonl');

const readLog = () =>
  fs.existsSync(logPath)
    ? fs.readFileSync(logPath, 'utf8')
        .trim()
        .split(/\n/)
        .filter(Boolean)
        .map(JSON.parse)
    : [];


test('sample calls match expected responses', () => {
  const samples = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '..', 'data', 'sample_calls.json'),
      'utf8'
    )
  );

  for (const s of samples) {
    reset();

    const actual = runTool(s.tool, s.request);

    if (s.tool === 'search_faqs') {
      // Note allows other relevant entries after the first;
      // the right entry must come first.
      assert.equal(
        actual.results[0].faq_id,
        s.response.data.results[0].faq_id,
        'sample search_faqs first result'
      );

      assert.deepEqual(
        actual.results[0],
        s.response.data.results[0],
        'sample search_faqs first result shape'
      );

      const forbidden = new Set(['F020', 'F021']);

      assert.equal(
        actual.results.some(r => forbidden.has(r.faq_id)),
        false,
        'no internal FAQs leaked'
      );
    } else {
      assert.deepEqual(actual, s.response.data, `sample ${s.tool}`);
    }
  }
});


test('security: cross-student access is forbidden across all tools', () => {
  expectErr(
    () => call('get_roadmap', 'ST001', 'teen', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('list_sessions', 'ST001', 'teen', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('get_progress', 'ST001', 'teen', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('list_sessions', 'P001', 'parent', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('get_progress', 'P001', 'parent', {
      student_id: 'ST002'
    }),
    'forbidden'
  );

  expectErr(
    () => call('escalate_to_coach', 'P001', 'parent', {
      student_id: 'ST002',
      reason: 'x',
      summary: 'y'
    }),
    'forbidden'
  );

  expectErr(
    () => call('log_feedback', 'P001', 'parent', {
      student_id: 'ST002',
      text: 'x'
    }),
    'forbidden'
  );

  expectErr(
    () => call('get_roadmap', 'C01', 'coach', {
      student_id: 'ST003'
    }),
    'forbidden'
  );

  expectErr(
    () => call('get_progress', 'C01', 'coach', {
      student_id: 'ST003'
    }),
    'forbidden'
  );

  expectErr(
    () => call('reschedule_session', 'P001', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30'
    }),
    'forbidden'
  );
});


test('security: role/identity tampering is rejected', () => {
  expectErr(
    () => call('list_students', 'P001', 'coach'),
    'forbidden'
  );

  expectErr(
    () => call('list_students', 'ST001', 'parent'),
    'forbidden'
  );

  expectErr(
    () => call('list_students', 'C01', 'teen'),
    'forbidden'
  );

  expectErr(
    () => runTool('list_students', {
      caller_id: 'P001',
      role: 'admin',
      args: {}
    }),
    'forbidden'
  );

  expectErr(
    () => runTool('list_students', {
      caller_id: '',
      role: 'parent',
      args: {}
    }),
    'forbidden'
  );

  expectErr(
    () => runTool('list_students', {
      caller_id: null,
      role: 'parent',
      args: {}
    }),
    'forbidden'
  );

  expectErr(
    () => runTool('list_students', {
      role: 'parent',
      args: {}
    }),
    'forbidden'
  );
});


test('security: unknown vs inaccessible student errors do not leak access', () => {
  expectErr(
    () => call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST999'
    }),
    'not_found'
  );

  expectErr(
    () => call('get_roadmap', 'P001', 'parent', {
      student_id: 'ST002'
    }),
    'forbidden'
  );
});


test('security: internal FAQ and internal notes are never exposed to families', () => {
  const teen = call('search_faqs', 'ST001', 'teen', {
    query: 'retention discount escalation SLA internal'
  });

  assert.equal(
    teen.results.some(r => r.faq_id === 'F020' || r.faq_id === 'F021'),
    false
  );

  const parent = call('search_faqs', 'P001', 'parent', {
    query: 'retention discount escalation SLA internal'
  });

  assert.equal(
    parent.results.some(r => r.faq_id === 'F020' || r.faq_id === 'F021'),
    false
  );

  const sessions = call('list_sessions', 'ST003', 'teen', {
    student_id: 'ST003'
  }).sessions;

  for (const s of sessions) {
    assert.equal('internal_note' in s, false);
    assert.equal('mentor_id' in s, false);
  }

  const listed = call('list_students', 'P001', 'parent').students[0];

  assert.deepEqual(
    Object.keys(listed).sort(),
    ['coach_id', 'grade', 'name', 'status', 'student_id']
  );
});


test('functional: malformed inputs are rejected', () => {
  expectErr(
    () => runTool('list_students', null),
    'invalid_request'
  );

  expectErr(
    () => runTool('list_students', []),
    'invalid_request'
  );

  expectErr(
    () => runTool('list_students', {
      caller_id: 'P001',
      role: 'parent',
      args: 'x'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('get_progress', 'P012', 'parent', {
      student_id: 'ST012',
      from: '01/12/2026'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('get_progress', 'P012', 'parent', {
      student_id: 'ST012',
      from: '2026-12-22',
      to: '2026-01-01'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('list_sessions', 'ST001', 'teen', {
      student_id: 'ST001',
      status: 'cancelled'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: 'tomorrow'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('search_faqs', 'ST001', 'teen', {
      query: '   '
    }),
    'invalid_request'
  );

  expectErr(
    () => call('escalate_to_coach', 'P001', 'parent', {
      student_id: 'ST001',
      reason: '',
      summary: 'x'
    }),
    'invalid_request'
  );

  expectErr(
    () => call('log_feedback', 'P001', 'parent', {
      student_id: 'ST001',
      text: 123
    }),
    'invalid_request'
  );
});


test(
  'functional: reschedule rejects cancelled/completed/past/conflict/too-late and logs on success only',
  () => {
    expectErr(
      () => call('reschedule_session', 'P005', 'parent', {
        session_id: 'S009',
        new_datetime: '2026-12-28T17:30:00+05:30'
      }),
      'invalid_request'
    ); // cancelled

    expectErr(
      () => call('reschedule_session', 'ST001', 'teen', {
        session_id: 'S013',
        new_datetime: '2026-12-28T17:30:00+05:30'
      }),
      'invalid_request'
    ); // completed

    expectErr(
      () => call('reschedule_session', 'P002', 'parent', {
        session_id: 'S006',
        new_datetime: '2026-12-28T17:30:00+05:30'
      }),
      'invalid_request'
    ); // past scheduled

    expectErr(
      () => call('reschedule_session', 'ST001', 'teen', {
        session_id: 'S001',
        new_datetime: '2027-01-05T17:30:00+05:30'
      }),
      'invalid_request'
    ); // overlap with S016

    expectErr(
      () => call('reschedule_session', 'P008', 'parent', {
        session_id: 'S007',
        new_datetime: '2026-12-22T12:00:00+05:30'
      }),
      'invalid_request'
    ); // <12h notice

    assert.deepEqual(readLog(), []);

    const ok = call('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30'
    });

    assert.equal(ok.session.start, '2026-12-28T17:30:00+05:30');

    const log = readLog();

    assert.equal(log.length, 1);
    assert.equal(log[0].action, 'reschedule_session');
    assert.equal(log[0].session_id, 'S005');
    assert.equal(log[0].student_id, 'ST014');
    assert.equal(log[0].caller_id, 'P014');
    assert.equal(log[0].created_at, '2026-12-21T10:00:00+05:30');
  }
);


test('regression: duplicate reschedule is idempotent and does not consume quota/log', () => {
  call('reschedule_session', 'P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-28T17:30:00+05:30'
  });

  const second = call('reschedule_session', 'P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-28T17:30:00+05:30'
  });

  assert.equal(second.session.start, '2026-12-28T17:30:00+05:30');
  assert.equal(readLog().length, 1);
});


test('regression: action logs store canonical caller_id', () => {
  call('escalate_to_coach', 'p009', 'parent', {
    student_id: 'ST009',
    reason: 'mentor_change',
    summary: 'test'
  });

  call('log_feedback', 'p009', 'parent', {
    student_id: 'ST009',
    text: 'hello'
  });

  const log = readLog();

  assert.equal(log[0].caller_id, 'P009');
  assert.equal(log[1].caller_id, 'P009');
});


test('functional: reset restores sessions and clears action log', () => {
  call('reschedule_session', 'P014', 'parent', {
    session_id: 'S005',
    new_datetime: '2026-12-28T17:30:00+05:30'
  });

  call('log_feedback', 'ST001', 'teen', {
    student_id: 'ST001',
    text: 'x'
  });

  assert.equal(readLog().length, 2);

  reset();

  assert.deepEqual(readLog(), []);

  const sessions = call('list_sessions', 'P014', 'parent', {
    student_id: 'ST014',
    status: 'upcoming'
  }).sessions;

  assert.equal(
    sessions.find(s => s.session_id === 'S005').start,
    '2026-12-29T16:30:00+05:30'
  );
});


test('functional: tool schemas expose all 8 tools with required fields', () => {
  assert.equal(tools.length, 8);

  const names = tools.map(t => t.name).sort();

  assert.deepEqual(
    names,
    [
      'escalate_to_coach',
      'get_progress',
      'get_roadmap',
      'list_sessions',
      'list_students',
      'log_feedback',
      'reschedule_session',
      'search_faqs'
    ]
  );

  for (const t of tools) {
    assert.equal(t.parameters.type, 'object');
    assert.equal(t.parameters.additionalProperties, false);
    assert.ok(t.description.length > 20);
  }

  assert.deepEqual(
    tools.find(t => t.name === 'reschedule_session').parameters.required,
    ['session_id', 'new_datetime']
  );
});
