export function getAssigneeId(assignee) {
  if (typeof assignee === 'string' || typeof assignee === 'number') {
    return String(assignee);
  }
  if (!assignee || typeof assignee !== 'object') return '';

  const id = assignee._id ?? assignee.id;
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  if (typeof id?.toHexString === 'function') return id.toHexString();
  if (typeof assignee.toHexString === 'function') return assignee.toHexString();
  return '';
}

export function getAssigneeLabel(assignee) {
  if (assignee == null || assignee === '') return 'Unassigned';
  if (typeof assignee === 'object' && typeof assignee.name === 'string' && assignee.name.trim()) {
    return assignee.name;
  }

  const id = getAssigneeId(assignee);
  return id ? `User …${id.slice(-6)}` : 'Assigned user';
}

export const initialIncidentFeedback = {
  actionError: '',
  actionMessage: '',
};

export function incidentFeedbackReducer(state, action) {
  switch (action.type) {
    case 'details-refreshed':
      return { ...state, actionError: '' };
    case 'mutation-started':
      return initialIncidentFeedback;
    case 'mutation-succeeded':
      return { actionError: '', actionMessage: action.message };
    case 'mutation-failed':
      return { ...state, actionError: action.message };
    case 'no-changes':
      return { actionError: '', actionMessage: 'No changes detected.' };
    default:
      return state;
  }
}
