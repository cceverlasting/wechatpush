import { runArticlePreflight } from "@/lib/article/preflight";
import { parseEnv } from "@/lib/config/env";
import { assertFeishuToken, isReceiveMessageEvent, parseFeishuEvent } from "@/lib/feishu/event";
import { normalizeFeishuMessage, replyPreflightStatus, shouldHandleMessage } from "@/lib/feishu/message";
import { createInMemoryJobStore, createMessageDedupeStore } from "@/lib/storage/memory";
import { logger } from "@/lib/utils/logger";
import type { CreateJobInput } from "@/lib/types";

const jobStore = createInMemoryJobStore();
const dedupeStore = createMessageDedupeStore();

type WorkerEnv = Record<string, unknown>;

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

async function createAnalyzeJob(input: CreateJobInput) {
  const existing = await jobStore.findActiveJobByMessage(input.messageId, input.mode);
  if (existing) {
    return existing;
  }

  const job = await jobStore.createJob(input);
  await jobStore.markAckSent(job.jobId);

  return job;
}

function isDuplicateMessage(messageId: string) {
  if (dedupeStore.has(messageId)) {
    return true;
  }

  dedupeStore.add(messageId);
  return false;
}

async function handleFeishuEvent(req: Request, runtimeEnv: WorkerEnv) {
  const requestId = crypto.randomUUID();

  try {
    const rawBody = await req.text();
    const parsed = await parseFeishuEvent(rawBody, {
      encryptKey: runtimeEnv.FEISHU_ENABLE_ENCRYPTION === "true" ? String(runtimeEnv.FEISHU_ENCRYPT_KEY ?? "") : undefined,
    });

    if (parsed.type === "url_verification") {
      return json({ challenge: parsed.challenge });
    }

    const env = parseEnv(runtimeEnv);
    assertFeishuToken(parsed, env.FEISHU_VERIFICATION_TOKEN);

    if (!isReceiveMessageEvent(parsed)) {
      return json({ ok: true });
    }

    const message = normalizeFeishuMessage(parsed.event);

    if (message.senderType === "bot") {
      return json({ ok: true });
    }

    if (isDuplicateMessage(message.messageId)) {
      return json({ ok: true });
    }

    if (!shouldHandleMessage(message)) {
      return json({ ok: true });
    }

    const preflight = await runArticlePreflight(message, {
      timeoutMs: 3000,
      maxBytes: 512 * 1024,
      maxRedirects: 3,
    });

    await replyPreflightStatus(message, preflight, env);

    if (preflight.extractionStatus !== "failed") {
      await createAnalyzeJob({
        chatId: message.chatId,
        extractionStatus: preflight.extractionStatus,
        messageId: message.messageId,
        mode: message.mode,
        normalizedUrl: preflight.normalizedUrl,
        senderId: message.senderOpenId ?? "unknown",
        sourceTextPreview: preflight.reason === "text_input" ? message.plainText.slice(0, 280) : undefined,
        sourceType: preflight.reason === "text_input" ? "text" : "url",
        sourceUrl: preflight.url,
      });
    }

    return json({ ok: true });
  } catch (error) {
    logger.error("feishu_event_failed", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });

    return json(
      {
        error: "internal_error",
        ok: false,
        requestId,
      },
      { status: 500 },
    );
  }
}

const worker = {
  async fetch(req: Request, runtimeEnv: WorkerEnv): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/api/health") {
      return json({
        ok: true,
        service: "feishu-ai-reader",
        time: new Date().toISOString(),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/feishu/events") {
      return handleFeishuEvent(req, runtimeEnv);
    }

    return new Response("Not Found", { status: 404 });
  },
};

export default worker;
