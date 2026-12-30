import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickDownloadTaskId,
  isDownloadDone,
  isDownloadFailed,
  taskStatus
} from './download-task.mjs';

test('pickDownloadTaskId prefers newest inside skew window', () => {
  const requestedAt = 1_000_000;
  const items = [
    { id: 1, time: requestedAt - 1000, status: 0 },
    { id: 2, time: requestedAt + 100, status: 0 },
    { id: 3, time: requestedAt - 60_000, status: 2, url: 'x' }
  ];
  assert.equal(pickDownloadTaskId(items, requestedAt), 2);
});

test('pickDownloadTaskId returns null instead of falling back outside window', () => {
  const requestedAt = 1_000_000;
  const items = [
    { id: 9, time: requestedAt - 120_000, status: 0 },
    { id: 8, time: requestedAt - 90_000, status: 2, url: 'x' }
  ];
  assert.equal(pickDownloadTaskId(items, requestedAt), null);
});

test('status helpers', () => {
  assert.equal(taskStatus({ status: '2' }), 2);
  assert.equal(isDownloadDone({ status: 2, url: 'u' }), true);
  assert.equal(isDownloadDone({ status: 2 }), false);
  assert.equal(isDownloadFailed({ status: 3 }), true);
});
