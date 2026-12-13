import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAssigneeId,
  getAssigneeLabel,
  incidentFeedbackReducer,
  initialIncidentFeedback,
} from '../src/incidentDetailState.js';

test('a successful incident detail refresh clears stale action errors', () => {
  const failed = incidentFeedbackReducer(initialIncidentFeedback, {
    type: 'mutation-failed',
    message: 'Assignee not found',
  });

  assert.equal(failed.actionError, 'Assignee not found');
  assert.deepEqual(
    incidentFeedbackReducer(failed, { type: 'details-refreshed' }),
    { actionError: '', actionMessage: '' }
  );
});

test('successful assignment feedback clears prior errors', () => {
  const failed = incidentFeedbackReducer(initialIncidentFeedback, {
    type: 'mutation-failed',
    message: 'Assignee not found',
  });

  assert.deepEqual(
    incidentFeedbackReducer(failed, {
      type: 'mutation-succeeded',
      message: 'Incident assignment updated.',
    }),
    { actionError: '', actionMessage: 'Incident assignment updated.' }
  );
});

test('assignee ID and label support populated users and raw IDs', () => {
  const userId = '6b1ebd2db9e684eada011b39';

  assert.equal(getAssigneeId({ _id: userId, name: 'Demo Admin' }), userId);
  assert.equal(getAssigneeLabel({ _id: userId, name: 'Demo Admin' }), 'Demo Admin');
  assert.equal(getAssigneeId(userId), userId);
  assert.equal(getAssigneeLabel(userId), 'User …011b39');
  assert.equal(getAssigneeLabel(null), 'Unassigned');
  assert.equal(getAssigneeLabel({ role: 'admin' }), 'Assigned user');
});
