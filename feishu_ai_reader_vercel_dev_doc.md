# 飞书 AI 阅读助理：Vercel 服务开发文档

## 1. 项目目标

构建一个部署在 Vercel 上的轻量服务，用于连接：

```text
微信文章 / 网页文章
→ 用户通过 iPhone 分享到飞书
→ 飞书自建应用机器人收到消息
→ Vercel API 接收飞书事件
→ 抽取文章链接和可访问内容
→ 调用大模型生成预读/总结/检索建议
→ 机器人把结果回复到飞书
```

第一阶段目标是跑通个人使用 MVP：

- 用户在微信里使用 “Open in other apps” 分享到飞书。
- 用户选择飞书里的「AI 阅读助理」机器人私聊，或选择专门的「AI 阅读室」群聊并 @ 机器人。
- 服务识别消息中的 URL，尤其是 `mp.weixin.qq.com` 文章链接。
- 服务生成“30 秒预读卡片”：值不值得读、核心内容、涉及公司/股票/行业/技术、是否建议深读。
- 服务将结果回复到原飞书会话。

后续扩展目标：

- 支持深度总结。
- 支持中英文检索建议或联网检索。
- 支持每日汇总。
- 支持历史收藏与标签。
- 支持多模型供应商：OpenAI/ChatGPT API、DeepSeek、Qwen/DashScope、以及其他 OpenAI-compatible endpoint。

---

## 2. 非目标与合规边界

本项目不做以下事情：

- 不模拟微信客户端。
- 不读取用户微信登录态、cookie、token。
- 不抓取用户“订阅号消息流”。
- 不绕过验证码、频控、访问限制或反爬措施。
- 不批量抓取公众号历史文章。
- 不对外提供公众号全文搜索、排行、监控或再分发服务。

MVP 只处理用户主动发送到飞书机器人的链接或文本。若链接无法公开访问，机器人应提示用户复制正文或改用截图/文本输入。

---

## 3. 推荐技术栈

### 3.1 Runtime

- Next.js App Router
- TypeScript
- Vercel Functions / Node.js runtime
- Node 20 或 Node 22

### 3.2 主要依赖

建议依赖：

```json
{
  "dependencies": {
    "@vercel/kv": "optional",
    "cheerio": "latest",
    "zod": "latest",
    "openai": "latest",
    "nanoid": "latest"
  },
  "devDependencies": {
    "typescript": "latest",
    "eslint": "latest",
    "prettier": "latest"
  }
}
```

说明：

- `zod`：校验飞书事件、模型输出、环境变量。
- `cheerio`：轻量解析公开网页 HTML。
- `openai`：OpenAI 官方 SDK，也可用于部分 OpenAI-compatible provider；对 DeepSeek/Qwen 如果不兼容某些字段，可使用统一 HTTP adapter。
- KV/数据库第一版可不接，后续用于去重、保存历史、token 缓存、每日汇总。

---

## 4. 系统架构

```text
┌────────────────────┐
│  iPhone / 微信文章  │
└─────────┬──────────┘
          │ Open in other apps
          ▼
┌────────────────────┐
│       飞书客户端     │
│  私聊机器人 / 群聊@  │
└─────────┬──────────┘
          │ im.message.receive_v1
          ▼
┌────────────────────────────┐
│ Vercel API: /api/feishu/events │
└─────────┬──────────────────┘
          │ verify / parse / dedupe / preflight
          ▼
┌────────────────────────────┐
│ Message Router              │
│ - 提取 URL                  │
│ - 判断命令 precheck/deep     │
│ - 快速正文可读性预检         │
│ - 生成 jobId                │
└─────────┬──────────────────┘
          │ 立即回复飞书：可读 / 仅 metadata / 失败
          ▼
┌────────────────────────────┐
│ Job Queue / Job Store       │
│ - 保存 message_id/chat_id   │
│ - 保存 source_url/mode      │
│ - 保存 extract status       │
│ - queued / processing / done│
└─────────┬──────────────────┘
          ▼
┌────────────────────────────┐
│ Background Worker           │
│ - 读取 job                  │
│ - 正式抽取正文              │
│ - 调模型分析                │
└─────────┬──────────────────┘
          ▼
┌────────────────────────────┐
│ Article Extractor           │
│ - URL normalization          │
│ - metadata fetch             │
│ - readable content extraction│
│ - fallback handling          │
└─────────┬──────────────────┘
          ▼
┌────────────────────────────┐
│ Model Orchestrator          │
│ - Provider adapter           │
│ - Prompt builder             │
│ - JSON schema validation     │
│ - fallback / retry           │
└─────────┬──────────────────┘
          ▼
┌────────────────────────────┐
│ Feishu Reply Service        │
│ - tenant token cache         │
│ - reply original message     │
│ - send message to chat       │
│ - text / card rendering      │
└────────────────────────────┘
```

---

## 5. Vercel 部署约束

MVP 应遵守以下约束：

- 单次飞书事件回调必须尽快返回，避免飞书重试。
- 第一阶段同步链路只负责“快速确认 + 正文可读性预检”，不在 webhook 内执行完整模型分析。
- 如果文章抓取或分析可能超过数秒，应先回复“已收到”和“是否能读取正文”，再异步处理。
- Vercel Hobby 适合轻量、低频、个人使用；长任务、并发、批量检索应拆成队列或升级架构。
- Vercel Cron 可用于每日汇总，但 Hobby 上不要设计高频 Cron。

MVP 推荐从第一版就采用“两阶段处理”：

```text
阶段 1：/api/feishu/events 内完成校验、去重、URL 预检、正文可读性判断、快速回复
阶段 2：事件入库/入队 → worker 处理正文抽取和模型分析 → 主动调用飞书 API 回推结果
```

快速预检建议控制在 2–5 秒量级，并为 fetch 设置严格 timeout；正式分析一律按后台任务处理。

---

## 6. 飞书侧配置

### 6.1 应用类型

创建飞书企业自建应用，开启机器人能力。

应用名称建议：

```text
AI 阅读助理
```

### 6.2 事件订阅

订阅事件：

```text
im.message.receive_v1
```

机器人接收用户消息后，飞书会向 Vercel 回调地址发送事件。

回调地址示例：

```text
https://<vercel-project>.vercel.app/api/feishu/events
```

### 6.3 权限建议

MVP 权限：

- 接收用户发给机器人的单聊消息。
- 接收群聊中 @ 机器人的消息。
- 以机器人身份回复消息。
- 获取应用 tenant access token。

不建议第一版申请“读取群聊全部消息”。群聊场景建议要求用户 @ 机器人。

### 6.4 安全参数

需要保存：

- `FEISHU_APP_ID`
- `FEISHU_APP_SECRET`
- `FEISHU_VERIFICATION_TOKEN`
- `FEISHU_ENCRYPT_KEY`，如启用加密事件

MVP 可以先使用 Verification Token 校验，生产建议开启 Encrypt Key。

---

## 7. 环境变量

`.env.example`：

```bash
# App
APP_ENV=development
APP_BASE_URL=https://example.vercel.app
APP_SECRET=replace_me

# Feishu
FEISHU_APP_ID=cli_xxx
FEISHU_APP_SECRET=xxx
FEISHU_VERIFICATION_TOKEN=xxx
FEISHU_ENCRYPT_KEY=xxx
FEISHU_ENABLE_ENCRYPTION=false

# Model routing
MODEL_DEFAULT_PROVIDER=openai
MODEL_PRECHECK_PROVIDER=openai
MODEL_DEEP_PROVIDER=openai
MODEL_FALLBACK_PROVIDER=deepseek

# OpenAI / ChatGPT API
OPENAI_API_KEY=sk-xxx
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_DEFAULT_MODEL=gpt-5.4-mini
OPENAI_DEEP_MODEL=gpt-5.4
OPENAI_ENABLE_WEB_SEARCH=false

# DeepSeek
DEEPSEEK_API_KEY=xxx
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_DEFAULT_MODEL=deepseek-v4-flash
DEEPSEEK_DEEP_MODEL=deepseek-v4-pro

# Qwen / DashScope
QWEN_API_KEY=xxx
QWEN_BASE_URL=https://dashscope-intl.aliyuncs.com/compatible-mode/v1
QWEN_DEFAULT_MODEL=qwen-plus
QWEN_DEEP_MODEL=qwen-max

# Optional storage
KV_REST_API_URL=
KV_REST_API_TOKEN=

# Cost and rate limits
MAX_ARTICLE_CHARS_PRECHECK=12000
MAX_ARTICLE_CHARS_DEEP=50000
MAX_OUTPUT_TOKENS_PRECHECK=1200
MAX_OUTPUT_TOKENS_DEEP=4000
ENABLE_DEEP_MODE=false
ENABLE_DAILY_SUMMARY=false
```

---

## 8. 路由设计

### 8.1 `POST /api/feishu/events`

用途：接收飞书事件。

职责：

1. 处理飞书 URL verification challenge。
2. 校验 Verification Token。
3. 如果启用加密，解密事件。
4. 解析 `im.message.receive_v1`。
5. 过滤机器人自己发出的消息，避免循环。
6. 提取 message_id、chat_id、sender_id、message_type、content。
7. 做幂等去重。
8. 提取 URL 或正文文本，执行快速正文可读性预检。
9. 立即回复飞书一条短消息，明确说明：
   - 是否拿到了可用正文
   - 是否只能读取标题/摘要等 metadata
   - 如果读取失败，下一步该让用户补什么
10. 将后续分析任务写入 job store / queue。
11. 立刻返回 webhook ack，不等待完整分析完成。

官方 challenge 验证要求：

- 当配置“将事件发送至开发者服务器”时，飞书会先发一个 `application/json;charset=utf-8` 的 POST 请求验证地址。
- 请求体未启用 Encrypt Key 时形如：

```json
{
  "challenge": "ajls384kdjxxxx",
  "token": "xxxxxx",
  "type": "url_verification"
}
```

- 应用需要在 1 秒内原样返回：

```json
{
  "challenge": "ajls384kdjxxxx"
}
```

- 如果启用了 Encrypt Key，则请求体会变成 `{ "encrypt": "..." }`，需要先解密，再取出 `challenge` 和 `token`。

伪代码：

```ts
export async function POST(req: Request) {
  const raw = await req.text();
  const event = await parseFeishuEvent(raw);

  if (event.type === "url_verification") {
    return json({ challenge: event.challenge });
  }

  assertFeishuToken(event);

  if (!isReceiveMessageEvent(event)) {
    return json({ ok: true });
  }

  const msg = normalizeFeishuMessage(event);

  if (await isDuplicate(msg.messageId)) {
    return json({ ok: true });
  }

  if (!shouldHandleMessage(msg)) {
    return json({ ok: true });
  }

  const preflight = await runArticlePreflight(msg, {
    timeoutMs: 3000,
  });

  await replyPreflightStatus(msg, preflight);

  if (preflight.extractionStatus !== "failed") {
    await enqueueAnalyzeJob({
      messageId: msg.messageId,
      chatId: msg.chatId,
      senderId: msg.senderId,
      mode: preflight.mode,
      sourceUrl: preflight.url,
      extractionStatus: preflight.extractionStatus,
    });
  }

  return json({ ok: true });
}
```

快速预检返回的状态建议固定为：

```ts
type ExtractionStatus = "ok" | "metadata_only" | "failed";
```

说明：

- `ok`：拿到了足够做后续分析的正文。
- `metadata_only`：拿不到正文，但拿到了标题、描述或其他元信息，可选继续做低置信度预读。
- `failed`：正文和可用元信息都不可用，直接提示用户补正文或截图，不进入正式分析。

飞书官方文档要点：

- 事件类型为 `im.message.receive_v1`。
- 幂等去重应基于 `message.message_id`，不要依赖 `event_id`。
- `message.content` 是“JSON 结构序列化后的字符串”，不是已经解析好的对象。
- 可以通过 `sender.sender_type` 区分消息来自 `user` 还是 `bot`。

建议在实现中先统一解析成内部结构：

```ts
interface NormalizedFeishuMessage {
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  messageType: string;
  senderType: "user" | "bot";
  senderOpenId?: string;
  threadId?: string;
  rawContent: string;
  contentObject: unknown;
  mentions?: Array<{
    key: string;
    name?: string;
    mentionedType: "user" | "bot";
  }>;
}
```

建议再定义最小事件解析接口：

```ts
interface FeishuUrlVerificationEvent {
  type: "url_verification";
  challenge: string;
  token?: string;
}

interface FeishuEncryptedEnvelope {
  encrypt: string;
}

type ParsedFeishuEvent = FeishuUrlVerificationEvent | {
  type: "event_callback";
  token?: string;
  raw: unknown;
  event: unknown;
};

async function parseFeishuEvent(rawBody: string): Promise<ParsedFeishuEvent>
function normalizeFeishuMessage(event: unknown): NormalizedFeishuMessage
function isReceiveMessageEvent(event: unknown): boolean
```

实现建议：

- `parseFeishuEvent` 先判断是否为 `{ encrypt: "..." }`，如是则先解密。
- 解密后如果 `type === "url_verification"`，直接返回 challenge 结构。
- 事件回调场景统一返回 `event_callback`，避免路由层直接依赖飞书原始 JSON 结构。
- `normalizeFeishuMessage` 内部负责把飞书字段名转换成项目内统一命名，并对 `content` 做 JSON.parse。
- 对解析失败的 `content`，不要直接抛出未捕获异常，应降级为 `rawContent` 保留、`contentObject` 为空，并进入错误提示分支。

官方事件体样例中与本项目最相关的字段如下：

```json
{
  "schema": "2.0",
  "header": {
    "event_type": "im.message.receive_v1"
  },
  "event": {
    "sender": {
      "sender_type": "user"
    },
    "message": {
      "message_id": "om_xxx",
      "chat_id": "oc_xxx",
      "chat_type": "group",
      "message_type": "text",
      "content": "{\"text\":\"@_user_1 hello\"}"
    }
  }
}
```

### 8.2 `GET /api/health`

用途：健康检查。

返回：

```json
{
  "ok": true,
  "service": "feishu-ai-reader",
  "time": "2026-04-28T00:00:00.000Z"
}
```

### 8.3 `POST /api/dev/analyze`

仅开发环境使用。

用途：不经过飞书，直接传 URL 或文本测试分析能力。

请求：

```json
{
  "url": "https://mp.weixin.qq.com/s/...",
  "mode": "precheck"
}
```

返回：结构化分析 JSON。

必须通过 `APP_SECRET` 或 Vercel protected env 限制访问。

### 8.4 `POST /api/cron/daily-summary`

后续可选。

用途：每日汇总当天处理过的文章。

第一版可以不实现。

### 8.5 `POST /api/jobs/analyze`

仅服务端内部调用，或由队列/worker 触发。

用途：消费已入队的分析任务，执行正式正文抽取、模型分析，并主动回推飞书。

职责：

1. 读取 job。
2. 二次抓取和清洗正文。
3. 根据 mode 选择 provider 和 prompt。
4. 执行 precheck / deep_summary / verify。
5. 生成飞书回复文本或卡片。
6. 优先按 `message_id` 回复原消息；失败时降级为按 `chat_id` 发送新消息。
7. 更新 job 状态与错误信息。

### 8.6 Job 数据结构建议

建议第一版即使不接数据库，也统一定义 job schema，便于后续切换到 KV / Redis / DB。

```ts
type JobStatus = "queued" | "processing" | "done" | "failed" | "cancelled";

interface AnalyzeJob {
  jobId: string;
  messageId: string;
  chatId: string;
  senderId: string;
  sourceType: "url" | "text";
  sourceUrl?: string;
  normalizedUrl?: string;
  sourceTextPreview?: string;
  mode: "precheck" | "deep_summary" | "verify";
  extractionStatus: "ok" | "metadata_only" | "failed";
  status: JobStatus;
  provider?: "openai" | "deepseek" | "qwen" | "openai-compatible";
  model?: string;
  attempts: number;
  queuedAt: string;
  processingAt?: string;
  completedAt?: string;
  failedAt?: string;
  initialAckSentAt?: string;
  finalReplySentAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}
```

状态流转建议：

```text
queued -> processing -> done
queued -> processing -> failed
queued -> cancelled
```

规则建议：

- `initialAckSentAt` 用于记录快速确认是否已发送。
- `finalReplySentAt` 用于防止异步结果重复回推。
- `attempts` 用于限制重复重试次数，避免模型或抓取异常时无限循环。
- `sourceTextPreview` 只保存少量片段，避免把整段用户正文长久落盘。

### 8.7 Job Store 最小接口建议

第一版建议把任务存储抽象成统一接口。即使先用内存实现，后续切换到 KV / Redis / DB 时也不需要改业务层。

```ts
interface CreateJobInput {
  messageId: string;
  chatId: string;
  senderId: string;
  sourceType: "url" | "text";
  sourceUrl?: string;
  normalizedUrl?: string;
  sourceTextPreview?: string;
  mode: "precheck" | "deep_summary" | "verify";
  extractionStatus: "ok" | "metadata_only" | "failed";
}

interface ClaimJobResult {
  ok: boolean;
  job?: AnalyzeJob;
}

interface JobStore {
  createJob(input: CreateJobInput): Promise<AnalyzeJob>;
  findActiveJobByMessage(messageId: string, mode: AnalyzeJob["mode"]): Promise<AnalyzeJob | null>;
  getJob(jobId: string): Promise<AnalyzeJob | null>;
  claimJob(jobId: string): Promise<ClaimJobResult>;
  markAckSent(jobId: string, sentAt?: string): Promise<void>;
  markDone(jobId: string, patch?: Partial<AnalyzeJob>): Promise<void>;
  markFailed(jobId: string, error: {
    code?: string;
    message: string;
  }): Promise<void>;
  markFinalReplySent(jobId: string, sentAt?: string): Promise<void>;
}
```

接口语义建议：

- `createJob`：创建 queued 状态任务，并初始化 `attempts=0`。
- `findActiveJobByMessage`：用于同一 `message_id + mode` 去重，避免重复入队。
- `claimJob`：原子地把 `queued` 任务改成 `processing`，并把 `attempts + 1`。
- `markAckSent`：记录快速确认消息已经发出。
- `markDone`：写入 provider、model、completedAt 等结果元数据。
- `markFailed`：写入 failedAt、lastErrorCode、lastErrorMessage。
- `markFinalReplySent`：用于避免最终结果重复回推飞书。

推荐实现顺序：

1. `storage/memory.ts`：单进程开发与本地调试用。
2. `storage/kv.ts`：Vercel KV / Redis 生产版。
3. 如后续需要审计或历史查询，再扩展数据库实现。

worker 消费建议：

```ts
async function processJob(jobId: string) {
  const claimed = await jobStore.claimJob(jobId);
  if (!claimed.ok || !claimed.job) return;

  try {
    const result = await analyzeJob(claimed.job);
    await pushResultToFeishu(claimed.job, result);
    await jobStore.markFinalReplySent(jobId);
    await jobStore.markDone(jobId, {
      provider: result.provider,
      model: result.model,
    });
  } catch (error) {
    await jobStore.markFailed(jobId, normalizeJobError(error));
  }
}
```

---

## 9. 代码结构建议

```text
src/
  app/
    api/
      feishu/
        events/
          route.ts
      health/
        route.ts
      dev/
        analyze/
          route.ts
      cron/
        daily-summary/
          route.ts
  lib/
    config/
      env.ts
    feishu/
      event.ts
      auth.ts
      message.ts
      card.ts
    article/
      extract-url.ts
      fetch-html.ts
      parse-html.ts
      normalize.ts
    model/
      types.ts
      orchestrator.ts
      providers/
        openai.ts
        deepseek.ts
        qwen.ts
        openai-compatible.ts
      prompts/
        precheck.ts
        deep-summary.ts
      schemas/
        precheck.ts
        deep-summary.ts
    storage/
      memory.ts
      kv.ts
    utils/
      crypto.ts
      logger.ts
      timeout.ts
      text.ts
```

建议补充职责：

```text
src/lib/feishu/event.ts
- parseFeishuEvent
- decryptFeishuEnvelope
- assertFeishuToken
- isReceiveMessageEvent

src/lib/feishu/message.ts
- normalizeFeishuMessage
- parseTextMessageContent
- parsePostMessageContent
- replyMessage
- sendMessageToChat

src/lib/article/extract-url.ts
- extractUrlsFromText
- extractUrlsFromPost
- choosePrimaryUrl
- normalizeCandidateUrl

src/lib/storage/memory.ts
- createInMemoryJobStore
- inMemoryMessageDedupe
- inMemoryTokenCache
```

---

## 10. 消息处理逻辑

### 10.1 支持的输入

MVP 支持：

- 飞书文本消息中的 URL。
- 飞书富文本消息中的 URL。
- 用户直接粘贴的一段正文。

输入处理原则：

- 如果同时存在命令和 URL，优先按 URL 流程处理。
- 如果没有 URL，但正文文本达到最小长度阈值，可直接进入正文分析流程。
- 如果既没有 URL，又不像正文，只回复“未识别到文章链接或可分析正文”。

### 10.1A 飞书消息内容解析约定

根据飞书官方文档，接收消息事件里的 `message.content` 是字符串，需要先做一次 JSON.parse，再按 `message_type` 分流。

文本消息 `text` 示例：

```json
{
  "text": "@_user_1 文本消息 [飞书开放平台](https://open.feishu.cn)"
}
```

解析建议：

- 从 `text` 字段提取原始文本。
- 兼容飞书文本中的超链接语法 `[文本](链接)`。
- 兼容文本中的 `@_user_X` 占位符，并结合 `mentions` 还原被 @ 信息。

富文本消息 `post` 示例：

```json
{
  "title": "我是一个标题",
  "content": [
    [
      { "tag": "text", "text": "第一行:" },
      { "tag": "a", "href": "http://www.feishu.cn", "text": "超链接" }
    ],
    [
      { "tag": "text", "text": "第二行: 文本测试" }
    ]
  ]
}
```

注意：

- 飞书“发送富文本”和“接收富文本”的结构并不完全一致。
- 接收时应优先抽取 `tag=text` 和 `tag=a` 的内容拼成纯文本。
- `tag=img`、`tag=media` 等非文本节点第一版可忽略，但不能让解析报错。
- `post` 里如果同时存在标题和正文，应把标题也纳入 URL 提取与正文兜底逻辑。

后续支持：

- 图片 OCR。
- PDF/文件。
- 飞书链接卡片解析。

### 10.2 命令约定

默认行为：预读。

可选命令：

```text
预读 https://...
深读 https://...
总结 https://...
查证 https://...
```

英文命令可选：

```text
precheck https://...
deep https://...
summary https://...
verify https://...
```

路由规则：

```ts
type AnalyzeMode = "precheck" | "deep_summary" | "verify";
```

- 没有命令：`precheck`
- 包含“深读/总结/deep/summary”：`deep_summary`
- 包含“查证/检索/verify/research”：`verify`

### 10.3 URL 提取

提取规则：

- 优先提取 `https://mp.weixin.qq.com/...`
- 其次提取所有 `http(s)` URL。
- 去除尾部中文标点、括号、空格。
- URL decode 但不要破坏 query string。
- 保存原始 URL 和 normalized URL。

### 10.3A URL 提取伪代码

文本消息：

```ts
function extractUrlsFromText(text: string): string[] {
  const markdownLinks = [...text.matchAll(/\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g)]
    .map((m) => m[1]);

  const plainUrls = [...text.matchAll(/https?:\/\/[^\s\u3000<>"'）)】]+/g)]
    .map((m) => m[0]);

  return uniqueUrls([...markdownLinks, ...plainUrls].map(trimTrailingPunctuation));
}
```

富文本消息：

```ts
function extractUrlsFromPost(post: {
  title?: string;
  content?: Array<Array<Record<string, unknown>>>;
}): string[] {
  const urls: string[] = [];

  if (post.title) {
    urls.push(...extractUrlsFromText(post.title));
  }

  for (const paragraph of post.content ?? []) {
    for (const node of paragraph) {
      if (node.tag === "a" && typeof node.href === "string") {
        urls.push(node.href);
      }
      if (node.tag === "text" && typeof node.text === "string") {
        urls.push(...extractUrlsFromText(node.text));
      }
    }
  }

  return uniqueUrls(urls.map(trimTrailingPunctuation));
}
```

主 URL 选择建议：

1. 优先 `mp.weixin.qq.com`
2. 其次正文中的第一个 `https` URL
3. 再其次其他 `http` URL
4. 如果没有 URL，进入正文文本路径

补充建议：

- `trimTrailingPunctuation` 需要去掉中英文句号、逗号、括号、书名号等尾部噪声。
- 对重复 URL 先按原始字符串去重，再按 normalized URL 去重。
- 如果一条消息含多个 URL，第一版只分析一个主链接，并在回复里提示“已按首个链接处理”。

---

## 11. 文章抽取模块

### 11.1 输入

```ts
interface ArticleInput {
  url?: string;
  text?: string;
  source: "feishu" | "dev" | "shortcut";
}
```

### 11.1A `runArticlePreflight` 最小接口

```ts
interface RunArticlePreflightOptions {
  timeoutMs: number;
  maxRedirects?: number;
  maxBytes?: number;
}

async function runArticlePreflight(
  msg: NormalizedFeishuMessage,
  options: RunArticlePreflightOptions
): Promise<ArticlePreflightResult>
```

职责：

1. 从 `text` / `post` 中提取 URL 或正文。
2. 如果是 URL，先做 SSRF 和协议检查。
3. 以严格 timeout 发起抓取。
4. 在有限字节数内判断：
   - 是否拿到了正文
   - 是否只拿到了 metadata
   - 是否彻底失败
5. 返回快速确认所需的最小结果，不做完整清洗，不调模型。

如果消息本身没有 URL，但满足正文直贴条件，建议直接返回：

```ts
{
  extractionStatus: "ok",
  title: undefined,
  description: undefined,
  reason: "text_input"
}
```

正文直贴最小判断建议：

- 去掉空白后长度 >= 200 字，或
- 至少包含 3 个句号/问号/感叹号分隔段落，或
- 至少包含 2 个换行段落且总长度 >= 120 字

第一版宁可保守，不要把“你好”“帮我看下”这类短文本误判成正文。

### 11.2 输出

```ts
interface ArticleContent {
  url?: string;
  finalUrl?: string;
  title?: string;
  author?: string;
  siteName?: string;
  publishedAt?: string;
  description?: string;
  text?: string;
  extractionStatus: "ok" | "metadata_only" | "failed" | "text_input";
  error?: string;
}
```

### 11.3 抽取策略

1. 如果用户发的是正文文本，直接进入分析。
2. 如果用户发的是 URL，尝试 GET HTML。
3. 用 `cheerio` 提取：
   - `<title>`
   - `meta[property="og:title"]`
   - `meta[property="og:description"]`
   - `meta[name="description"]`
   - 常见正文节点文本
4. 对 `mp.weixin.qq.com`：
   - 尝试提取页面内标题、作者、发布时间、正文节点。
   - 如果无法获取正文，不绕过限制，只使用标题/描述/URL 做预筛。
5. 如果抽取失败：
   - 回复用户“没能读取正文，请复制正文或发送截图/文本”。

### 11.3A 快速预检与正式抽取的区别

快速预检（同步）只做：

- URL 安全检查
- 严格限时 fetch
- 判断正文是否可读
- 提取最少量 metadata

快速预检的网络规则建议：

- `timeoutMs`：默认 3000 ms，最多不超过 5000 ms。
- `maxRedirects`：默认 3，且每次跳转后的目标 URL 都要重新做安全校验。
- `maxBytes`：默认只读取前 512 KB 到 1 MB 用于判断是否存在可读正文。
- `content-type` 不是 `text/html`、`text/plain` 等可解析文本时，可直接判为 `failed` 或 `metadata_only`。
- 如遇 403、429、验证码页、登录页、反爬页，不做绕过，直接进入降级路径。

正式抽取（异步）再做：

- 更完整的 HTML 解析
- 正文节点清洗与截断
- metadata 补全
- 为模型构造最终输入

建议定义：

```ts
interface ArticlePreflightResult {
  url?: string;
  normalizedUrl?: string;
  title?: string;
  description?: string;
  extractionStatus: "ok" | "metadata_only" | "failed";
  reason?: string;
}
```

### 11.3B `storage/memory.ts` 最小实现建议

开发阶段可先用单进程内存实现，但要明确它只适合本地开发和非常轻量的单实例环境。

```ts
function createInMemoryJobStore(): JobStore
function createMessageDedupeStore(maxSize?: number): {
  has(messageId: string): boolean;
  add(messageId: string): void;
}
```

行为建议：

- `JobStore` 使用 `Map<string, AnalyzeJob>` 存储 job。
- `findActiveJobByMessage` 可线性扫描第一版数据量，后续再换索引。
- `claimJob` 必须在同一个同步临界区内完成状态检查和状态变更。
- `message_id` 去重可用定长 Map/LRU，默认保留最近 1000 条。
- tenant access token 也可先做内存缓存，但要容忍冷启动丢失。

限制说明：

- 多实例部署时，内存 job store 与内存 dedupe 都不可靠。
- 一旦进入 Vercel 多实例或冷启动场景，应优先切换到 KV / Redis。

### 11.4 内容截断

预读：

```text
最多输入 MAX_ARTICLE_CHARS_PRECHECK
```

深读：

```text
最多输入 MAX_ARTICLE_CHARS_DEEP
```

超过限制时保留：

- 标题
- 开头
- 小标题
- 结尾

第一版可以只做简单截断，后续再做智能分块。

---

## 12. 模型抽象层

### 12.1 目标

不要在业务代码里直接调用某个模型供应商。统一走 `ModelProvider` 接口。

```ts
export type ModelProviderName = "openai" | "deepseek" | "qwen" | "openai-compatible";

export interface GenerateOptions {
  mode: "precheck" | "deep_summary" | "verify";
  temperature?: number;
  maxOutputTokens?: number;
  requireJson?: boolean;
  enableWebSearch?: boolean;
}

export interface ModelMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelResult<T = unknown> {
  provider: ModelProviderName;
  model: string;
  rawText: string;
  parsed?: T;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  latencyMs: number;
}

export interface ModelProvider {
  name: ModelProviderName;
  generate<T>(messages: ModelMessage[], schema: unknown, options: GenerateOptions): Promise<ModelResult<T>>;
}
```

### 12.2 Provider 设计

#### OpenAI Provider

用途：默认 provider。

能力：

- 文本总结。
- 结构化输出。
- 可选 web search。
- 后续可接 function calling。

建议优先使用 Responses API；如果项目实现阶段 SDK 或供应商差异导致兼容问题，可先用 Chat Completions 兼容层完成 MVP。

#### DeepSeek Provider

用途：成本控制或推理备选。

特点：

- 使用 OpenAI-compatible 调用方式。
- base URL 和 model name 可配置。
- 不默认假设支持 OpenAI 的所有 Responses API 特性。
- 第一版按 Chat Completions 兼容实现。

#### Qwen Provider

用途：中文文章总结、国内/亚洲区域模型备选。

特点：

- Qwen/DashScope 提供 OpenAI-compatible chat endpoint。
- base URL 按区域配置。
- 第一版按 Chat Completions 兼容实现。

#### OpenAI-compatible Provider

用途：接 OpenRouter、私有部署、其他兼容服务。

环境变量示例：

```bash
COMPAT_API_KEY=xxx
COMPAT_BASE_URL=https://example.com/v1
COMPAT_DEFAULT_MODEL=xxx
```

### 12.3 Model Router

```ts
export async function analyzeWithModel<T>(params: {
  mode: AnalyzeMode;
  article: ArticleContent;
  provider?: ModelProviderName;
}): Promise<ModelResult<T>> {
  const primary = selectProvider(params.mode, params.provider);
  try {
    return await primary.generate(...);
  } catch (error) {
    const fallback = selectFallbackProvider(primary.name);
    return await fallback.generate(...);
  }
}
```

路由建议：

```text
precheck → OpenAI mini / DeepSeek flash / Qwen plus
深读 → OpenAI standard / DeepSeek pro / Qwen max
查证 → OpenAI + web search，或外部搜索服务 + 任意模型总结
```

---

## 13. 结构化输出 Schema

### 13.1 预读卡片 Schema

```ts
export interface PrecheckResult {
  title: string;
  oneLineSummary: string;
  readingScore: number; // 1-5
  recommendation: "read" | "skim" | "skip" | "save_for_later";
  reasons: string[];
  likelyTopics: string[];
  companies: Array<{
    name: string;
    ticker?: string;
    market?: string;
    relevance: "high" | "medium" | "low";
  }>;
  industries: string[];
  technologies: string[];
  risksOrBiases: string[];
  suggestedReadingStrategy: string;
  chineseSearchQueries: string[];
  englishSearchQueries: string[];
  confidence: "high" | "medium" | "low";
  extractionWarning?: string;
}
```

### 13.2 深读 Schema

```ts
export interface DeepSummaryResult {
  title: string;
  executiveSummary: string;
  keyTakeaways: string[];
  argumentMap: Array<{
    claim: string;
    evidence: string;
    strength: "strong" | "medium" | "weak";
  }>;
  entities: {
    companies: Array<{ name: string; ticker?: string; market?: string; note?: string }>;
    people: string[];
    organizations: string[];
    industries: string[];
    technologies: string[];
    policies: string[];
  };
  factualClaimsToVerify: string[];
  possibleBiases: string[];
  counterArguments: string[];
  actionItems: string[];
  chineseSearchQueries: string[];
  englishSearchQueries: string[];
  followUpQuestions: string[];
  confidence: "high" | "medium" | "low";
}
```

---

## 14. Prompt 设计

### 14.1 System Prompt

```text
你是用户的中文/英文投资、科技与产业阅读助理。
你的任务是帮助用户节省阅读时间，而不是替用户做投资建议。
你需要基于用户主动提供的文章链接或正文，输出结构化分析。

要求：
- 使用简体中文输出。
- 保持客观，区分事实、观点和推测。
- 不要虚构文章内容；如果正文无法读取，必须明确说明。
- 股票和公司信息只做识别与背景提示，不构成投资建议。
- 输出必须符合给定 JSON schema。
```

### 14.2 Precheck User Prompt

```text
请对下面文章做“读前预筛”。

文章 URL：{{url}}
标题：{{title}}
来源：{{siteName}}
摘要/描述：{{description}}
正文节选：
{{text}}

请判断这篇文章是否值得用户继续阅读，并提取：
- 一句话总结
- 阅读价值 1-5 分
- 建议：read / skim / skip / save_for_later
- 理由
- 涉及公司、股票、行业、技术
- 可能的偏见或风险
- 中文检索关键词
- 英文检索关键词

如果正文无法读取，请基于标题、摘要、URL 做低置信度预判，并在 extractionWarning 中说明。
```

### 14.3 Deep Summary User Prompt

```text
请对下面文章做深度总结。

文章 URL：{{url}}
标题：{{title}}
来源：{{siteName}}
正文：
{{text}}

请输出：
- 执行摘要
- 核心观点
- 作者论证结构
- 文中事实与观点区分
- 涉及公司/股票/行业/技术/政策
- 需要进一步核实的事实
- 可能偏见
- 反方观点
- 后续行动建议
- 中英文检索关键词

请不要给出买卖建议。
```

---

## 15. 飞书回复格式

### 15.1 MVP 文本回复

先用纯文本，降低复杂度。

### 15.1A 快速确认回复模板

目的：在同步预检阶段，尽快告诉用户“正文是否可读”，不在这一步输出完整 AI 分析。

正文可读：

```text
已收到链接，正文可以读取，正在生成预读结果。

标题：{{title}}
模式：{{modeLabel}}
接下来我会继续分析，并把完整结果回复给你。
```

只有 metadata：

```text
已收到链接，但目前只能拿到标题或摘要，正文暂时不可读。

标题：{{title}}
我会先按低置信度继续分析；如果你希望结果更准，请直接复制正文发给我。
```

读取失败：

```text
已收到链接，但暂时无法读取正文。

可能原因：{{reason}}
请直接复制正文，或发送截图/文本，我再继续帮你分析。
```

群聊场景建议：

- 如果是群聊，快速确认消息尽量短，避免刷屏。
- 若需要，可在开头加 `@用户名` 或“已收到你刚才分享的文章”。

预读回复模板：

```text
📌 AI 预读卡片

标题：{{title}}
阅读价值：{{score}}/5
建议：{{recommendation}}

一句话总结：
{{oneLineSummary}}

为什么：
1. {{reason1}}
2. {{reason2}}
3. {{reason3}}

涉及公司/股票：
{{companies}}

行业/技术：
{{industries}} / {{technologies}}

可能风险或偏见：
{{risksOrBiases}}

建议读法：
{{suggestedReadingStrategy}}

中文检索：
{{chineseSearchQueries}}

英文检索：
{{englishSearchQueries}}

置信度：{{confidence}}
{{extractionWarning}}
```

### 15.2 后续卡片回复

后续可以使用飞书交互卡片：

- 按钮 1：深读
- 按钮 2：查证
- 按钮 3：收藏
- 按钮 4：加入今日汇总

第一版不做交互卡片。

---

## 16. 飞书 API 模块

### 16.1 Tenant Access Token

实现：

```ts
async function getTenantAccessToken(): Promise<string>
```

要求：

- 用 `FEISHU_APP_ID` 和 `FEISHU_APP_SECRET` 获取 token。
- 缓存 token，过期前刷新。
- 第一版可内存缓存；Vercel serverless 冷启动时重新获取即可。
- 后续用 KV 存储。

### 16.2 回复消息

实现：

```ts
async function replyMessage(params: {
  messageId: string;
  text: string;
}): Promise<void>
```

调用飞书回复消息接口，回复到原消息线程。

官方格式要点：

- HTTP 路径：`POST /open-apis/im/v1/messages/{message_id}/reply`
- 请求体核心字段：`content`、`msg_type`
- 可选字段：`reply_in_thread`、`uuid`
- `content` 必须是 JSON 结构序列化后的字符串

文本回复请求体示例：

```json
{
  "content": "{\"text\":\"test content\"}",
  "msg_type": "text",
  "reply_in_thread": false,
  "uuid": "optional-dedupe-id"
}
```

### 16.3 发送新消息到原会话

实现：

```ts
async function sendMessageToChat(params: {
  chatId: string;
  text: string;
}): Promise<void>
```

用途：

- 作为异步任务的回推兜底方案。
- 当按 `message_id` 回复失败时，降级为向原 `chat_id` 发送新消息。
- 群聊场景可附带“这是你刚才那篇文章的分析结果”之类的上下文说明。

官方格式要点：

- HTTP 路径：`POST /open-apis/im/v1/messages?receive_id_type=chat_id`
- 请求体核心字段：`receive_id`、`msg_type`、`content`
- 可选字段：`uuid`

文本发送请求体示例：

```json
{
  "receive_id": "oc_xxx",
  "msg_type": "text",
  "content": "{\"text\":\"test content\"}",
  "uuid": "optional-dedupe-id"
}
```

### 16.4 异步回推策略

异步结果不是通过原 webhook HTTP 响应返回给飞书，而是后台任务主动调用飞书消息 API 推回。

推荐策略：

1. 快速预检阶段：立即回复一条状态消息。
2. 后台分析完成后：优先 `replyMessage(messageId)`。
3. 若回复原消息失败：降级 `sendMessageToChat(chatId)`。
4. 所有回推动作都要记录 request id、job id、message id、chat id、状态码与错误信息。

错误处理：

- token 过期：刷新 token 后重试一次。
- 文本过长：截断并提示“内容过长，已省略”。
- API 限流：记录日志，后续引入队列。

---

## 17. 幂等、去重与速率限制

### 17.1 幂等

飞书可能重试事件，因此必须按 `message_id` 去重。

MVP：

- 内存 Map，保存最近 1000 个 message_id。

生产：

- Vercel KV / Redis。
- TTL：24 小时。

异步任务也需要幂等：

- `message_id` 用于 webhook 去重。
- `job_id` 用于后台任务幂等执行。
- `final_reply_sent_at` 或等价标记用于避免最终分析结果重复回推。

建议补充：

- 同一 `message_id + mode` 默认只创建一个有效 job。
- 如果用户对同一链接显式发送不同命令，例如先“预读”再“深读”，可视为两个独立 job。
- worker 开始处理前应先检查 job 状态，避免多个实例同时消费同一任务。

### 17.2 用户速率限制

建议限制：

```text
每个用户：每分钟 5 次，每天 100 次
每个群：每分钟 10 次
```

MVP 可先不实现强限制，但要预留接口。

---

## 18. 错误处理

用户可见错误：

```text
我没有识别到文章链接。请复制文章链接后再发给我。
```

```text
我拿到了链接，但暂时无法读取正文。我可以先基于标题/摘要做低置信度预读；如果你需要深度总结，请复制正文发给我。
```

```text
AI 分析失败，可能是模型服务超时。请稍后重试。
```

内部错误必须记录：

- request id
- message id
- provider
- model
- latency
- error code
- truncated error message

不得记录：

- 完整 API key
- 飞书 app secret
- 用户隐私敏感信息

---

## 19. 日志与观测

日志格式：

```ts
logger.info("analysis_completed", {
  requestId,
  messageId,
  mode,
  provider,
  model,
  latencyMs,
  extractionStatus,
  inputChars,
  outputChars,
});
```

指标建议：

- 每日处理文章数。
- 抽取成功率。
- 模型调用成功率。
- 平均响应时间。
- 每个 provider 用量。
- 估算 token 成本。

---

## 20. 成本控制

MVP 成本控制策略：

- 默认只做 `precheck`。
- 深读必须显式命令触发。
- 预读只输入标题、描述、正文前若干字符。
- 不默认启用 web search。
- 大模型输出用结构化短 JSON，不生成长篇报告。
- 按 provider/model 记录 usage。
- 为每月成本设置软上限，例如达到阈值后只使用低成本模型。

推荐路由：

```text
precheck：低成本模型
深读：中高能力模型
查证/检索：只对用户明确要求的文章执行
```

---

## 21. 安全要求

- 所有密钥只放 Vercel Environment Variables。
- 不在前端暴露 API key。
- 不把 OpenAI/DeepSeek/Qwen key 写入快捷指令。
- 校验飞书 Verification Token。
- 生产环境启用飞书 Encrypt Key。
- 开发测试路由必须受 `APP_SECRET` 保护。
- 对用户输入 URL 做 SSRF 基础防护：
  - 只允许 `http`/`https`。
  - 拒绝 localhost、127.0.0.1、内网 IP。
  - 设置 fetch timeout。
  - 限制响应大小。

---

## 22. SSRF 与 URL 安全

实现 URL 安全校验：

```ts
function assertSafeUrl(url: string): void {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Unsupported protocol");
  if (isPrivateHostnameOrIp(u.hostname)) throw new Error("Blocked private host");
}
```

需要拦截：

- `localhost`
- `127.0.0.1`
- `0.0.0.0`
- `10.0.0.0/8`
- `172.16.0.0/12`
- `192.168.0.0/16`
- IPv6 localhost/private range

---

## 23. 测试计划

### 23.1 单元测试

- URL 提取。
- 飞书事件解析。
- 飞书 challenge 响应。
- Provider 路由。
- 模型输出 schema 校验。
- 文章 HTML metadata 提取。
- SSRF 拦截。

### 23.2 集成测试

- 本地用 mock 飞书事件调用 `/api/feishu/events`。
- 用 `/api/dev/analyze` 测试不同 provider。
- 使用真实飞书机器人私聊发送 URL。
- 使用群聊 @ 机器人发送 URL。

### 23.3 手动验收用例

1. 微信文章链接 → 飞书私聊机器人 → 返回预读卡片。
2. 普通网页链接 → 返回预读卡片。
3. 无链接文本 → 提示未识别 URL。
4. 复制正文 → 返回预读卡片。
5. `深读 URL` → 返回深读摘要。
6. 链接无法读取 → 返回低置信度提示。
7. 同一消息重复回调 → 只处理一次。
8. 主 provider 失败 → fallback provider 成功。

---

## 24. 开发里程碑

### M0：项目骨架

- 初始化 Next.js + TypeScript。
- 配置环境变量校验。
- 实现 `/api/health`。
- 部署到 Vercel。

### M1：飞书事件接入

- 实现 `/api/feishu/events`。
- 支持 URL verification challenge。
- 校验 token。
- 能打印收到的文本消息。
- 能完成快速正文可读性预检并返回状态消息。

### M2：飞书回复

- 实现 tenant access token 获取。
- 实现 reply message。
- 实现 send message to chat 兜底能力。
- 用户发 “ping”，机器人回复 “pong”。

### M3：URL 提取、预检与任务入队

- 提取文本/富文本 URL。
- 快速 fetch URL。
- 判断 `ok / metadata_only / failed`。
- 生成 job 并入队。

### M4：后台 worker 与模型适配层

- 实现内部分析任务入口。
- 能读取 job 并主动回推飞书。
- 实现 `ModelProvider` 接口。
- 实现 OpenAI provider。
- 实现 DeepSeek provider。
- 实现 Qwen provider。
- 实现 provider fallback。

### M5：预读卡片

- 实现 precheck prompt。
- 实现结构化输出 schema。
- 渲染飞书最终文本回复。

### M6：深读与命令

- 支持 `深读 URL`。
- 支持更长输入和更详细输出。

### M7：成本、日志、去重

- usage 记录。
- message_id 去重。
- job_id 去重。
- provider latency 记录。
- 基础限流。

### M8：每日汇总，可选

- 接入 KV/数据库。
- 保存文章摘要。
- Vercel Cron 每日触发。
- 发送今日汇总到飞书。

---

## 25. Codex 开发指令建议

给 Codex 的初始任务可以这样写：

```text
请基于本开发文档创建一个 Next.js App Router + TypeScript 项目，目标是部署到 Vercel。

第一阶段只实现：
1. /api/health
2. /api/feishu/events，支持飞书 URL verification challenge 和 im.message.receive_v1 文本消息解析
3. 飞书 tenant access token 获取
4. 飞书 reply message
5. URL 提取
6. OpenAI/DeepSeek/Qwen provider 抽象接口与 OpenAI-compatible 基础实现
7. precheck prompt 和结构化输出 schema
8. 用户发送 URL 后，机器人返回预读卡片

要求：
- 使用 TypeScript strict mode。
- 所有 env 通过 zod 校验。
- 不要把任何 API key 写死在代码中。
- 不要实现微信模拟登录、cookie 抓取、自动爬订阅号消息流。
- 代码结构按文档中的 src/lib 模块划分。
- 所有外部请求加 timeout。
- 对 URL fetch 做 SSRF 基础防护。
- 模型 provider 必须可通过环境变量切换。
```

---

## 26. 第一版成功标准

MVP 成功标准：

```text
用户从微信将文章分享到飞书机器人私聊。
机器人在 10–30 秒内回复预读卡片。
预读卡片包含阅读价值、推荐动作、核心摘要、公司/行业/技术识别、中文/英文检索关键词。
当无法读取正文时，机器人明确说明低置信度，并提示用户复制正文。
Provider 可以通过环境变量在 OpenAI、DeepSeek、Qwen 之间切换。
```

---

## 27. 后续增强方向

- 飞书交互卡片：一键“深读 / 查证 / 收藏”。
- OpenAI web search 或外部搜索 API：生成带链接的中英文扩展检索。
- 多维表格归档：保存标题、URL、评分、标签、摘要。
- 每日汇总：按天汇总所有文章。
- 用户画像：关注行业、股票池、技术主题。
- 模型自动路由：按文章类型选择最适合的 provider。
- 成本仪表盘：按天统计 token 和搜索调用。
- 图片理解：用户发送截图时进行 OCR/视觉分析。
- 文件处理：支持 PDF、网页剪藏、飞书文档。
- 异步队列：长文、深度研究、批量检索走后台 worker。

---

## 28. Provider 配置示例

### 28.1 默认 OpenAI

```bash
MODEL_DEFAULT_PROVIDER=openai
MODEL_PRECHECK_PROVIDER=openai
MODEL_DEEP_PROVIDER=openai
OPENAI_DEFAULT_MODEL=gpt-5.4-mini
OPENAI_DEEP_MODEL=gpt-5.4
```

### 28.2 低成本 DeepSeek 预读 + OpenAI 深读

```bash
MODEL_DEFAULT_PROVIDER=deepseek
MODEL_PRECHECK_PROVIDER=deepseek
MODEL_DEEP_PROVIDER=openai
MODEL_FALLBACK_PROVIDER=qwen
DEEPSEEK_DEFAULT_MODEL=deepseek-v4-flash
OPENAI_DEEP_MODEL=gpt-5.4
```

### 28.3 中文优先 Qwen

```bash
MODEL_DEFAULT_PROVIDER=qwen
MODEL_PRECHECK_PROVIDER=qwen
MODEL_DEEP_PROVIDER=qwen
QWEN_DEFAULT_MODEL=qwen-plus
QWEN_DEEP_MODEL=qwen-max
```

### 28.4 任意 OpenAI-compatible endpoint

```bash
MODEL_DEFAULT_PROVIDER=openai-compatible
COMPAT_API_KEY=xxx
COMPAT_BASE_URL=https://your-compatible-provider.example/v1
COMPAT_DEFAULT_MODEL=provider-model-name
```

---

## 29. 最小实现顺序

Codex 应优先实现可跑通闭环，而不是一次性实现所有扩展。

推荐顺序：

```text
1. 创建 Next.js + TypeScript 项目
2. 实现 env.ts
3. 实现 /api/health
4. 实现飞书 challenge 验证
5. 实现飞书接收文本消息
6. 实现飞书回复消息
7. 实现 URL 提取
8. 实现文章 metadata 抽取
9. 实现 OpenAI-compatible provider
10. 实现 openai/deepseek/qwen 三个配置入口
11. 实现 precheck prompt
12. 返回飞书预读卡片
13. 加入去重、超时、错误处理
14. 部署到 Vercel 并完成真实飞书测试
```

---

## 30. MVP 暂不实现事项

为了降低复杂度，第一版不要实现：

- 不做数据库。
- 不做长文分块。
- 不做飞书交互卡片。
- 不做每日汇总。
- 不做自动 web search。
- 不做图片 OCR。
- 不做微信自动化。
- 不做用户登录系统。

这些能力都要在基础闭环稳定后再添加。

---

## 31. 交付物清单

Codex 完成后应交付：

```text
- Next.js 项目源码
- .env.example
- README.md
- 飞书配置说明
- Vercel 部署说明
- 本地测试脚本或 curl 示例
- 关键模块单元测试
```

README 至少包含：

```text
1. 如何创建飞书自建应用机器人
2. 如何配置事件订阅 URL
3. 需要哪些权限
4. 如何设置 Vercel 环境变量
5. 如何本地运行
6. 如何测试 /api/health
7. 如何测试飞书 ping/pong
8. 如何切换 OpenAI / DeepSeek / Qwen
```

---

## 32. 验收 Checklist

上线前逐项检查：

```text
[ ] Vercel 部署成功
[ ] /api/health 返回 ok
[ ] 飞书 challenge 验证成功
[ ] 飞书私聊机器人发送 ping 能收到回复
[ ] 飞书私聊机器人发送 URL 能收到预读卡片
[ ] 群聊 @ 机器人发送 URL 能收到回复
[ ] 无 URL 时提示用户复制链接
[ ] 无法读取正文时给出低置信度提示
[ ] OpenAI provider 可用
[ ] DeepSeek provider 可切换
[ ] Qwen provider 可切换
[ ] 主 provider 失败时 fallback 生效
[ ] message_id 去重生效
[ ] URL SSRF 防护生效
[ ] API key 未出现在日志或前端代码中
```

---

## 33. 设计原则总结

- 飞书负责入口和结果展示。
- Vercel 负责事件接收、业务编排和 API glue code。
- 大模型只通过 provider adapter 调用，业务逻辑不绑定单一供应商。
- 第一版默认做预读，不默认做深度研究。
- 深度分析、联网检索、每日汇总都应显式触发或后续扩展。
- 不碰微信登录态，不模拟微信客户端，不绕过访问限制。
- 所有用户可见结果必须说明置信度和正文抽取状态。
- 所有密钥只放在服务端环境变量中。

本项目的第一目标不是“自动爬
