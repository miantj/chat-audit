#!/usr/bin/env node
/**
 * 局域网补跑 HTTP 服务（默认监听 0.0.0.0，内网可用）
 *
 *   GET /qiyu/rerun                          触发补跑（不传 day → 当天 Asia/Shanghai；默认强制重导七鱼）
 *   GET /qiyu/rerun?day=YYYY-MM-DD          触发补跑指定日（默认强制重导）
 *   GET /qiyu/rerun?day=YYYY-MM-DD&force=0  复用按日 xlsx，不重导
 *     · 忙/限频：HTTP 409/429，body 含当前 job 状态（无独立 /status）
 *   GET /health                            探活
 *
 * 环境变量：
 *   QIYU_RERUN_HOST          默认 0.0.0.0（局域网可访问；改 127.0.0.1 仅本机）
 *   QIYU_RERUN_PORT          默认 18765
 *   QIYU_RERUN_COOLDOWN_MS   默认 300000（5 分钟，距上次成功启动）
 *   QIYU_REGISTER_MAX_RETRY  传给 manual-rerun（额外重试次数）
 *
 * 启动：node scripts/rerun-server.mjs
 * 安装常驻：./scripts/install-rerun-server.sh
 * 示例：http://192.168.4.213:18765/qiyu/rerun
 *       http://192.168.4.213:18765/qiyu/rerun?day=2026-11-02
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = path.join(ROOT, 'logs');
const STATE_PATH = path.join(LOG_DIR, 'rerun-server-state.json');
const PORT = Number.parseInt(process.env.QIYU_RERUN_PORT || '18765', 10) || 18765;
const COOLDOWN_MS = Number.parseInt(process.env.QIYU_RERUN_COOLDOWN_MS || '300000', 10) || 300_000;
const HOST = process.env.QIYU_RERUN_HOST || '0.0.0.0';

fs.mkdirSync(LOG_DIR, { recursive: true });

/** @type {{
 *  status: 'idle'|'running'|'success'|'fail',
 *  accepted?: boolean,
 *  day?: string,
 *  forceDownload?: boolean,
 *  startedAt?: string|null,
 *  finishedAt?: string|null,
 *  lastStartAt?: string|null,
 *  error?: string|null,
 *  rows?: number|null,
 *  url?: string|null,
 *  log?: string|null,
 *  pid?: number|null,
 *  message?: string
 * }} */
let state = loadState();
/** @type {import('node:child_process').ChildProcess|null} */
let child = null;

function nowIso() {
  return new Date().toISOString();
}

function shanghaiYmd(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
}

/** UTC ISO → Asia/Shanghai `YYYY-MM-DD HH:mm:ss`；无效则原样返回。 */
export function formatShanghai(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso);
  return new Date(t).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

export function statusText(status) {
  return (
    {
      idle: '空闲',
      running: '进行中',
      success: '成功',
      fail: '失败'
    }[status] || String(status || '')
  );
}

export function cooldownRemainingSec(lastStartAt, cooldownMs = COOLDOWN_MS, now = Date.now()) {
  const lastStartMs = lastStartAt ? Date.parse(lastStartAt) : 0;
  if (!lastStartMs || !Number.isFinite(lastStartMs)) return 0;
  const remain = cooldownMs - (now - lastStartMs);
  return remain > 0 ? Math.ceil(remain / 1000) : 0;
}

/**
 * 浏览器可读的扁平响应：先看 message，再看 currentDay / statusText。
 * @param {typeof state} job
 * @param {{ accepted: boolean, message: string, reason?: string, requestedDay?: string|null, now?: number }} opts
 */
export function buildRerunBody(job, opts) {
  const waitSec = cooldownRemainingSec(job?.lastStartAt, COOLDOWN_MS, opts.now ?? Date.now());
  return {
    accepted: !!opts.accepted,
    message: opts.message,
    reason: opts.reason || (opts.accepted ? 'started' : 'rejected'),
    requestedDay: opts.requestedDay ?? null,
    currentDay: job?.day ?? null,
    status: job?.status || 'idle',
    statusText: statusText(job?.status),
    forceDownload: !!job?.forceDownload,
    startedAt: formatShanghai(job?.startedAt),
    finishedAt: formatShanghai(job?.finishedAt),
    rows: job?.rows ?? null,
    feishuUrl: job?.url ?? null,
    error: job?.error ?? null,
    waitSec,
    log: job?.log ?? null
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      // 进程重启后，遗留 running 视为 fail
      if (raw?.status === 'running') {
        raw.status = 'fail';
        raw.error = raw.error || '服务重启时任务仍在进行，已标记失败';
        raw.finishedAt = raw.finishedAt || nowIso();
        raw.pid = null;
      }
      return raw;
    }
  } catch {
    /* ignore */
  }
  return {
    status: 'idle',
    day: null,
    startedAt: null,
    finishedAt: null,
    lastStartAt: null,
    error: null,
    rows: null,
    url: null,
    log: null,
    pid: null,
    message: '尚未执行过'
  };
}

function saveState() {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function publicState(opts) {
  return buildRerunBody(state, opts);
}

function sendJson(res, code, body) {
  const data = JSON.stringify(body, null, 2);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(data);
}

function validDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return false;
  const t = Date.parse(`${day}T00:00:00+08:00`);
  return Number.isFinite(t);
}

function parseLogSummary(logPath) {
  let url = null;
  let rows = null;
  let error = null;
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    const urls = text.match(/https:\/\/yb7ao262ru\.feishu\.cn\/wiki\/[^\s"\\]+/g);
    if (urls?.length) url = urls[urls.length - 1];
    const rowHit = [...text.matchAll(/\brows=(\d+)\b/g)];
    if (rowHit.length) rows = Number(rowHit[rowHit.length - 1][1]);
    const failLines = text
      .split(/\n/)
      .map((l) => l.trim())
      .filter((l) => /FAILED|失败|Error|AI 批量判断失败/.test(l));
    if (failLines.length) error = failLines[failLines.length - 1].slice(0, 300);
  } catch {
    /* ignore */
  }
  return { url, rows, error };
}

export function rerunLaunchArgs(day, forceDownload, dryRun = false) {
  const args = [day];
  if (forceDownload) args.push('--force-download');
  else args.push('--reuse-xlsx');
  if (dryRun) args.push('--dry-run');
  return args;
}

function startJob({ day, forceDownload, dryRun = false }) {
  if (child || state.status === 'running') {
    // 有任务在跑时不另起任务；message 写清「你要的日」vs「正在跑的日」
    const same = state.day === day;
    return {
      accepted: false,
      reason: 'busy',
      httpStatus: 409,
      body: publicState({
        accepted: false,
        reason: 'busy',
        requestedDay: day,
        message: same
          ? `未重复启动：${day} 正在补跑（${statusText('running')}），请稍后再看结果。`
          : `未启动 ${day}：当前正在补跑 ${state.day || '未知日'}（${statusText('running')}），等它结束后再试。`
      })
    };
  }

  const remain = cooldownRemainingSec(state.lastStartAt);
  if (remain > 0) {
    return {
      accepted: false,
      reason: 'rate_limited',
      httpStatus: 429,
      body: publicState({
        accepted: false,
        reason: 'rate_limited',
        requestedDay: day,
        message: `未启动 ${day}：5 分钟内只能启动一次，还需等约 ${remain} 秒。上次任务：${state.day || '无'}（${statusText(state.status)}）。`
      })
    };
  }

  const stamp = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })
    .replace(/[-: ]/g, '')
    .slice(0, 14);
  const logPath = path.join(LOG_DIR, `manual-rerun-http-${day}-${stamp}.log`);
  const args = rerunLaunchArgs(day, forceDownload, dryRun);

  const startedAt = nowIso();
  state = {
    ...state,
    status: 'running',
    day,
    forceDownload: !!forceDownload,
    dryRun: !!dryRun,
    startedAt,
    finishedAt: null,
    lastStartAt: startedAt,
    error: null,
    rows: null,
    url: null,
    log: logPath,
    pid: null,
    message: '已接受，补跑进行中'
  };
  saveState();

  const out = fs.openSync(logPath, 'a');
  child = spawn(path.join(ROOT, 'scripts', 'manual-rerun.sh'), args, {
    cwd: ROOT,
    env: {
      ...process.env,
      PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.HOME || ''}/.npm-global/bin:/usr/bin:/bin:${process.env.PATH || ''}`,
      QIYU_REGISTER_MAX_RETRY: process.env.QIYU_REGISTER_MAX_RETRY || '2'
    },
    stdio: ['ignore', out, out]
  });
  state.pid = child.pid;
  saveState();

  const running = child;
  running.on('exit', (code, signal) => {
    try {
      fs.closeSync(out);
    } catch {
      /* ignore */
    }
    if (child === running) child = null;
    const summary = parseLogSummary(logPath);
    const ok = code === 0;
    state = {
      ...state,
      status: ok ? 'success' : 'fail',
      finishedAt: nowIso(),
      pid: null,
      rows: summary.rows,
      url: summary.url,
      error: ok ? null : summary.error || `exit=${code}${signal ? ` signal=${signal}` : ''}`,
      message: ok ? '补跑成功' : '补跑失败'
    };
    saveState();
  });

  return {
    accepted: true,
    reason: 'started',
    httpStatus: 202,
    body: publicState({
      accepted: true,
      reason: 'started',
      requestedDay: day,
      message: `已启动补跑 ${day}（后台进行中）。`
    })
  };
}

function handle(req, res) {
  const baseHost = (req.headers.host || `127.0.0.1:${PORT}`).split(',')[0].trim();
  const url = new URL(req.url || '/', `http://${baseHost}`);
  const { pathname, searchParams } = url;

  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, message: '仅支持 GET' });
    return;
  }

  if (pathname === '/health') {
    sendJson(res, 200, { ok: true, status: 'up', time: nowIso() });
    return;
  }

  if (pathname === '/qiyu/rerun' || pathname === '/rerun') {
    // 不传 day → Asia/Shanghai 当天日历日
    const day = searchParams.get('day') || shanghaiYmd(0);
    if (!validDay(day)) {
      sendJson(res, 400, {
        ok: false,
        accepted: false,
        message: 'day 须为 YYYY-MM-DD',
        day
      });
      return;
    }
    // 默认强制重导；传 force=0 / force-download=0 才复用按日 xlsx
    const forceOff =
      searchParams.get('force') === '0' ||
      searchParams.get('force-download') === '0' ||
      searchParams.get('forceDownload') === '0';
    const force = !forceOff;
    const dry = searchParams.get('dry') === '1' || searchParams.get('dry-run') === '1';
    const result = startJob({ day, forceDownload: force, dryRun: dry });
    sendJson(res, result.httpStatus, result.body);
    return;
  }

  sendJson(res, 404, {
    ok: false,
    message: '未知路径。可用: GET /qiyu/rerun 、GET /qiyu/rerun?day=YYYY-MM-DD 、GET /health'
  });
}

const server = http.createServer((req, res) => {
  try {
    handle(req, res);
  } catch (err) {
    sendJson(res, 500, { ok: false, message: String(err?.message || err) });
  }
});

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMain()) {
  server.listen(PORT, HOST, () => {
    console.error(
      `qiyu rerun server listening http://${HOST}:${PORT}  (cooldown=${COOLDOWN_MS}ms)`
    );
    console.error(`  GET http://127.0.0.1:${PORT}/qiyu/rerun  (默认当天 ${shanghaiYmd(0)})`);
    console.error(`  GET http://192.168.4.213:${PORT}/qiyu/rerun  (LAN，默认当天)`);
    console.error(`  GET http://127.0.0.1:${PORT}/qiyu/rerun?day=YYYY-MM-DD`);
    console.error(`  GET http://127.0.0.1:${PORT}/health`);
  });
}
