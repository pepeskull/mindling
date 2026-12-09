export const timelineHeadId = fingerprint => `qdna-head:${fingerprint}`;
export const timelineEventId = (fingerprint, operation) => `qdna-event:${fingerprint}:${operation}`;

export function lifecycleLock(operation, required = false, name = 'mindling-qdna-lifecycle') {
  const locks = globalThis.navigator?.locks;
  if (typeof locks?.request === 'function') return locks.request(name, operation);
  if (required) throw Error('V2 signing requires browser support for cross-tab locks.');
  return operation();
}

export function localTimelineEvent(fingerprint, kind, at = Date.now()) {
  return { id: timelineEventId(fingerprint, kind), fingerprint, kind, at };
}

// Sandbox storage and all its network signing must use the SAME scoped lock.
// Production callers without an explicit sandbox lock retain the original lock.
export function networkLifecycleLock(db, operation, required = true) {
  return typeof db?.networkLock === 'function' ? db.networkLock(operation) : lifecycleLock(operation, required);
}
