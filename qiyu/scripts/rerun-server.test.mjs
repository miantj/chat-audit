import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRerunBody,
  cooldownRemainingSec,
  formatShanghai,
  rerunLaunchArgs,
  statusText
} from './rerun-server.mjs';

test('formatShanghai 转东八区可读时间', () => {
  assert.equal(formatShanghai(null), null);
  assert.equal(formatShanghai('2026-12-07T12:18:19.608Z'), '2026-12-07 20:18:19');
});

test('force=0 时传 --reuse-xlsx，默认强制重导不传复用参数', () => {
  assert.deepEqual(rerunLaunchArgs('2026-11-02', true), ['2026-11-02', '--force-download']);
  assert.deepEqual(rerunLaunchArgs('2026-11-02', false), ['2026-11-02', '--reuse-xlsx']);
  assert.deepEqual(rerunLaunchArgs('2026-11-02', false, true), ['2026-11-02', '--reuse-xlsx', '--dry-run']);
});

test('statusText / cooldownRemainingSec', () => {
  assert.equal(statusText('running'), '进行中');
  assert.equal(statusText('success'), '成功');
  const now = Date.parse('2026-12-07T12:19:19.608Z');
  assert.equal(cooldownRemainingSec('2026-12-07T12:18:19.608Z', 300_000, now), 240);
  assert.equal(cooldownRemainingSec('2026-12-07T12:18:19.608Z', 300_000, now + 300_000), 0);
});

test('busy 响应：一眼能看出未启动的日 vs 正在跑的日', () => {
  const body = buildRerunBody(
    {
      status: 'running',
      day: '2026-11-02',
      forceDownload: false,
      startedAt: '2026-12-07T12:18:19.608Z',
      finishedAt: null,
      lastStartAt: '2026-12-07T12:18:19.608Z',
      error: null,
      rows: null,
      url: null,
      log: '/tmp/x.log'
    },
    {
      accepted: false,
      reason: 'busy',
      requestedDay: '2026-12-07',
      message: '未启动 2026-12-07：当前正在补跑 2026-11-02（进行中），等它结束后再试。',
      now: Date.parse('2026-12-07T12:19:19.608Z')
    }
  );
  assert.equal(body.accepted, false);
  assert.equal(body.reason, 'busy');
  assert.equal(body.requestedDay, '2026-12-07');
  assert.equal(body.currentDay, '2026-11-02');
  assert.equal(body.statusText, '进行中');
  assert.equal(body.startedAt, '2026-12-07 20:18:19');
  assert.equal(body.waitSec, 240);
  assert.equal(body.feishuUrl, null);
  assert.equal('job' in body, false);
  assert.equal('cooldownMs' in body, false);
});
