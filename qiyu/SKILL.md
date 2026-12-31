---
name: qiyu
description: >-
  网易七鱼：CDP 控制本机 Chrome 打开后台并导出会话。
  提到七鱼、qiyu、会话记录、导出会话时使用。
---

# 七鱼

## 转登记摘录

```bash
node scripts/to-register.mjs
# → exports/售前登记摘录-YYYY-MM-DD.csv
```

列：AI咨询分类、七鱼咨询分类、日期、会话结束时间、一手用户id、会话id、是否疑似c端、货号、用户问题、没有疑似c端标签但是是c端、有疑似c端标签确认是c端、无法判断。

**C端判断**：在本地 `.env` 配置 `QIYU_AI_BASE_URL`（包含 `/v1`）、`QIYU_AI_API_KEY`、`QIYU_AI_MODEL`；当前优先魔搭 `https://api-inference.modelscope.cn/v1`，模型为 `Qwen/Qwen3.8-27B`，使用 `reasoning_effort=high`。本机访问 xAI 需配置 `QIYU_AI_PROXY`（当前 `http://127.0.0.1:7897`）。魔搭重试用尽后改走 `QIYU_AI_FALLBACK_*`（当前 xAI `grok-4.7`），再失败改走 `QIYU_AI_FALLBACK2_*`（当前 Sub2API `gpt-6-luna`）；全部失败才降级为无法判定。每份 xlsx 按**每批最多 300 条**顺序请求模型并合并结果，会话彼此独立判断；输入只有会话 ID 和区分访客/客服的完整文字消息（过滤商品卡片原始 JSON、图片链接等非文字消息数据，不截短文字对话），不向模型提供用户标签或跨会话用户关联；再批量查询 OS 用户标签。模型只按本次采购目的及“自己/客户”主体输出 C端或无法判定，不再输出 B端；经营、转售等不能确认个人自用的会话统一归入无法判定，保留全部会话。
- C端且明确无标签：仅「没有疑似c端标签但是是c端」填「是」。
- C端且有标签：仅「有疑似c端标签确认是c端」填「是」。
- 无法判定：仅「无法判断」填「是」。三列每行恰好一项为「是」，不允许全空或多选。
- 标签未知（无有效用户 ID 或查无用户）不当作无标签；若 AI 判 C端，仅「无法判断」填「是」，并在执行摘要的 `cWithUnknownTag` 计数，等待核实。
- 模型请求最多等待 10 分钟；失败、截断、漏项、重复/异常会话 ID 或非法判定会重试。魔搭用尽后再走 xAI，再失败走 Sub2API；仍失败则降级为无法判定并继续写 CSV/飞书。单批内不截断输入。

**AI咨询分类**：优先文档「11. 分类」关键词（可多选逗号拼接）；无法判断/问题太短/无关键词 → 七鱼路径的三级分类。
**七鱼咨询分类**：只展示七鱼导出路径的第三级；四级及以上截断到三级，缺少三级的路径留空。多个货号在同一单元格内换行，用户问题也在同一单元格内换行。
**会话结束时间**：优先用「访客首条消息时间 + 会话时长」计算；缺少计算字段时回退七鱼字段，保留到分钟（`YYYY-MM-DD HH:mm`）。

## 异步导出（推荐）

已登录专用 Chrome 后：

```bash
cd qiyu
node scripts/download.mjs         # 默认昨天；可 --start/--end YYYY-MM-DD
```

流程：`POST /chat/api/session/download` 发起 → `GET /api/download/task/list` 轮询 `status=2` → 下 `url` 到 `exports/`。  
下载完成后生成 CSV，并写入飞书知识库表格 [售前登记摘录](https://yb7ao262ru.feishu.cn/wiki/Y8niwzMiliLdyUkb21VcMVqHnMe?sheet=ej5BzF)：  
- 子表名 = 下载日（如 `2026-09-27`），同日多次覆盖  
- 样式沿用飞书「模板」的当前行数、表头及正文格式、列宽；数据超出模板时，新增行使用模板最后一行的样式和行高，不再固定 102 行或字号。
- 可用环境变量 `QIYU_LARK_SHEET_URL` 覆盖目标表格  
筛选默认：有效会话 + 商详 5 类 category（面料/尺码/配件/颜色/款式）。

如果会话过期，脚本会读取 `.env` 中的 `QIYU_USERNAME` / `QIYU_PASSWORD` 自动填账号密码：登录按钮可点就直接点；不可点才等易盾「点击/滑块」（需你在专用 Chrome 里完成）。未配置账号时先执行 `node scripts/browser.mjs login`。

## 每天 13 / 18 / 24 点自动更新当日

本机 launchd（需用户已登录；依赖专用 Chrome + Node）：

```bash
cd qiyu
./scripts/install-daily-update.sh          # 安装并启用
./scripts/daily-update.sh                  # 立刻试跑（默认今日）
./scripts/daily-update.sh 2026-11-02       # 指定日期全量重跑
./scripts/manual-rerun.sh                  # 手动补跑（默认昨天，重新导出七鱼）
./scripts/manual-rerun.sh 2026-11-02       # 补跑指定日，重新导出
./scripts/manual-rerun.sh 2026-11-02 --reuse-xlsx  # 仅复用按日 xlsx
./scripts/install-daily-update.sh uninstall
```

- 13:00、16:00、18:00：拉**当天**数据，同名飞书子表覆盖  
- 00:00（24 点）：拉**刚结束的那天**（收口）  
- 导出成功后会落 `exports/历史会话按日-YYYY-MM-DD.xlsx`；`to-register` 优先魔搭，失败自动重试（默认共 3 次，`QIYU_REGISTER_MAX_RETRY` 调额外次数），用尽后改走 xAI，再失败改走 Sub2API；全部失败才降级全部「无法判定」仍写 CSV/飞书  
- 定时仍失败时用 `manual-rerun.sh` 或下方 HTTP 补跑；默认重新导出，只有 `--reuse-xlsx` / `force=0` 才复用按日 xlsx  
日志在 `qiyu/logs/daily-update-YYYY-MM-DD.log` / `manual-rerun-*.log`。

### HTTP 手动触发（局域网 0.0.0.0:18765）

与 0/13/16/18 点 `daily-update` LaunchAgent **独立**；KeepAlive 常驻。浏览器可直接打开：

`http://192.168.4.213:18765/qiyu/rerun`（不传 `day` → **当天** Asia/Shanghai）  
`http://192.168.4.213:18765/qiyu/rerun?day=2026-11-02`

```bash
cd qiyu
./scripts/install-rerun-server.sh          # 安装并启用
# 或前台：node scripts/rerun-server.mjs
curl -s 'http://192.168.4.213:18765/qiyu/rerun'                   # 触发当天（Asia/Shanghai）
curl -s 'http://192.168.4.213:18765/qiyu/rerun?day=2026-11-02'   # 指定日
curl -s 'http://127.0.0.1:18765/health'
./scripts/install-rerun-server.sh uninstall
```

- 响应先看 `message`：`accepted` 是否启动了你请求的日；忙时会写清「未启动 X / 正在跑 Y」。成功启动 **202**；忙 **409**；5 分钟冷却 **429**（`waitSec`）；无独立 `/qiyu/status`  

- 默认强制重导七鱼 → AI 重试登记 → 写飞书；`&force=0` 才复用按日 xlsx  
- 状态落盘：`logs/rerun-server-state.json`
## 浏览器控制（CDP）

专用 Chrome：`~/.chrome-qiyu-profile`，调试口 **9333**。

```bash
node scripts/browser.mjs open
node scripts/browser.mjs login
node scripts/browser.mjs status
```
