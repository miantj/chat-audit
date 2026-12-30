/**
 * 七鱼异步导出任务：匹配 / 完成判定（纯函数，便于单测）
 *
 * status: 0 排队未开跑 · 1 进行中 · 2 完成(有 url) · 3 失败
 */

export function taskStatus(item) {
  return Number(item?.status);
}

export function isDownloadDone(item) {
  return taskStatus(item) === 2 && Boolean(item?.url);
}

export function isDownloadFailed(item) {
  return taskStatus(item) === 3;
}

/**
 * 在 create 时间窗内选**最新**任务。
 * 找不到则返回 null——绝不回退到窗外汇总「最新一条」，避免绑上旧的 status=0 僵尸任务。
 */
export function pickDownloadTaskId(items, requestedAt, skewMs = 30_000) {
  const list = Array.isArray(items) ? items : [];
  const floor = Number(requestedAt) - skewMs;
  const candidates = list
    .filter((item) => Number.isFinite(Number(item?.time)) && Number(item.time) >= floor)
    .sort(
      (a, b) => Number(b.time) - Number(a.time) || Number(b.id) - Number(a.id)
    );
  return candidates[0]?.id ?? null;
}
