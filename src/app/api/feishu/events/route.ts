import { NextResponse } from "next/server";

import { runArticlePreflight } from "@/lib/article/preflight";
import { getEnv } from "@/lib/config/env";
import { parseFeishuEvent, isReceiveMessageEvent, assertFeishuToken } from "@/lib/feishu/event";
import { normalizeFeishuMessage, replyPreflightStatus, shouldHandleMessage } from "@/lib/feishu/message";
import { createAnalyzeJob, isDuplicateMessage } from "@/lib/storage/runtime";
import { logger } from "@/lib/utils/logger";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function POST(req: Request) {
  const requestId = crypto.randomUUID();

  try {
    const rawBody = await req.text();
    const parsed = await parseFeishuEvent(rawBody, {
      encryptKey: process.env.FEISHU_ENABLE_ENCRYPTION === "true" ? process.env.FEISHU_ENCRYPT_KEY : undefined,
    });

    if (parsed.type === "url_verification") {
      return NextResponse.json({ challenge: parsed.challenge });
    }

    const env = getEnv();

    assertFeishuToken(parsed, env.FEISHU_VERIFICATION_TOKEN);

    if (!isReceiveMessageEvent(parsed)) {
      return NextResponse.json({ ok: true });
    }

    const message = normalizeFeishuMessage(parsed.event);

    if (message.senderType === "bot") {
      return NextResponse.json({ ok: true });
    }

    if (isDuplicateMessage(message.messageId)) {
      return NextResponse.json({ ok: true });
    }

    if (!shouldHandleMessage(message)) {
      return NextResponse.json({ ok: true });
    }

    const preflight = await runArticlePreflight(message, {
      timeoutMs: 3000,
      maxBytes: 512 * 1024,
      maxRedirects: 3,
    });

    await replyPreflightStatus(message, preflight);

    if (preflight.extractionStatus !== "failed") {
      createAnalyzeJob({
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

    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error("feishu_event_failed", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });

    return NextResponse.json(
      {
        error: "internal_error",
        ok: false,
        requestId,
      },
      { status: 500 },
    );
  }
}
