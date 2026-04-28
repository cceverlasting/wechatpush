import type { AppEnv } from "@/lib/config/env";
import { getTenantAccessToken } from "@/lib/feishu/auth";
import type { ArticlePreflightResult, NormalizedFeishuMessage } from "@/lib/types";

function safeJsonParse(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function buildPlainText(messageType: string, contentObject: unknown, rawContent: string) {
  if (messageType === "text" && contentObject && typeof contentObject === "object" && "text" in contentObject) {
    const text = (contentObject as { text?: unknown }).text;
    return typeof text === "string" ? text : rawContent;
  }

  if (messageType === "post" && contentObject && typeof contentObject === "object") {
    const post = contentObject as {
      content?: Array<Array<{ href?: string; tag?: string; text?: string }>>;
      title?: string;
    };
    const lines: string[] = [];

    if (post.title) {
      lines.push(post.title);
    }

    for (const paragraph of post.content ?? []) {
      const parts: string[] = [];

      for (const node of paragraph) {
        if (node.tag === "text" && node.text) {
          parts.push(node.text);
        }
        if (node.tag === "a" && node.text && node.href) {
          parts.push(`${node.text} ${node.href}`);
        }
      }

      if (parts.length > 0) {
        lines.push(parts.join(" "));
      }
    }

    return lines.join("\n").trim();
  }

  return rawContent;
}

export function normalizeFeishuMessage(event: unknown): NormalizedFeishuMessage {
  const rawEvent = event as {
    message?: {
      chat_id?: string;
      chat_type?: "group" | "p2p";
      content?: string;
      mentions?: Array<{
        key?: string;
        mentioned_type?: "user" | "bot";
        name?: string;
      }>;
      message_id?: string;
      message_type?: string;
      thread_id?: string;
    };
    sender?: {
      sender_id?: {
        open_id?: string;
      };
      sender_type?: "user" | "bot";
    };
  };

  const message = rawEvent.message;
  if (!message?.message_id || !message.chat_id || !message.message_type || !message.content) {
    throw new Error("invalid_message_event");
  }

  const contentObject = safeJsonParse(message.content);
  const plainText = buildPlainText(message.message_type, contentObject, message.content);
  const mentions =
    message.mentions?.map((mention) => ({
      key: mention.key ?? "",
      mentionedType: mention.mentioned_type ?? "user",
      name: mention.name,
    })) ?? [];

  return {
    chatId: message.chat_id,
    chatType: message.chat_type ?? "p2p",
    contentObject,
    mentions,
    messageId: message.message_id,
    messageType: message.message_type,
    mode: inferAnalyzeMode(plainText),
    plainText,
    rawContent: message.content,
    senderOpenId: rawEvent.sender?.sender_id?.open_id,
    senderType: rawEvent.sender?.sender_type ?? "user",
    threadId: message.thread_id,
  };
}

export function shouldHandleMessage(message: NormalizedFeishuMessage) {
  return message.messageType === "text" || message.messageType === "post";
}

export function inferAnalyzeMode(text: string): "deep_summary" | "precheck" | "verify" {
  const lowered = text.toLowerCase();
  if (/(深读|总结|deep|summary)/.test(lowered)) {
    return "deep_summary";
  }
  if (/(查证|检索|verify|research)/.test(lowered)) {
    return "verify";
  }
  return "precheck";
}

async function feishuRequest(url: string, body: Record<string, unknown>, env?: AppEnv) {
  const token = await getTenantAccessToken(env);
  const response = await fetch(url, {
    body: JSON.stringify(body),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`feishu_http_${response.status}`);
  }

  const data = (await response.json()) as { code: number; msg?: string };
  if (data.code !== 0) {
    throw new Error(data.msg ?? "feishu_request_failed");
  }
}

export async function replyMessage(params: {
  env?: AppEnv;
  messageId: string;
  replyInThread?: boolean;
  text: string;
  uuid?: string;
}) {
  await feishuRequest(`https://open.feishu.cn/open-apis/im/v1/messages/${params.messageId}/reply`, {
    content: JSON.stringify({ text: params.text }),
    msg_type: "text",
    reply_in_thread: params.replyInThread ?? false,
    uuid: params.uuid,
  }, params.env);
}

export async function sendMessageToChat(params: {
  chatId: string;
  env?: AppEnv;
  text: string;
  uuid?: string;
}) {
  await feishuRequest("https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id", {
    content: JSON.stringify({ text: params.text }),
    msg_type: "text",
    receive_id: params.chatId,
    uuid: params.uuid,
  }, params.env);
}

export async function replyPreflightStatus(
  message: NormalizedFeishuMessage,
  preflight: ArticlePreflightResult,
  env?: AppEnv,
) {
  let text = "已收到消息。";

  if (preflight.extractionStatus === "ok") {
    text = [
      "已收到链接，正文可以读取，正在生成预读结果。",
      preflight.title ? `标题：${preflight.title}` : undefined,
      `模式：${labelForMode(message.mode)}`,
      "接下来我会继续分析，并把完整结果回复给你。",
    ]
      .filter(Boolean)
      .join("\n");
  } else if (preflight.extractionStatus === "metadata_only") {
    text = [
      "已收到链接，但目前只能拿到标题或摘要，正文暂时不可读。",
      preflight.title ? `标题：${preflight.title}` : undefined,
      "我会先按低置信度继续分析；如果你希望结果更准，请直接复制正文发给我。",
    ]
      .filter(Boolean)
      .join("\n");
  } else {
    text = [
      "已收到链接，但暂时无法读取正文。",
      `可能原因：${humanizeFailureReason(preflight.reason)}`,
      "请直接复制正文，或发送截图/文本，我再继续帮你分析。",
    ].join("\n");
  }

  await replyMessage({
    env,
    messageId: message.messageId,
    replyInThread: Boolean(message.threadId),
    text,
  });
}

function labelForMode(mode: NormalizedFeishuMessage["mode"]) {
  if (mode === "deep_summary") {
    return "深读";
  }
  if (mode === "verify") {
    return "查证";
  }
  return "预读";
}

function humanizeFailureReason(reason?: string) {
  switch (reason) {
    case "http_403":
      return "目标页面拒绝访问";
    case "http_429":
      return "目标页面限流";
    case "metadata_only":
      return "只能拿到页面元信息";
    case "no_url_or_article_text":
      return "没有识别到可分析的链接或正文";
    case "text_input":
      return "当前消息被识别为正文直贴";
    case "unsupported_content_type":
      return "链接不是可解析的网页正文";
    default:
      return "页面不可读或抓取超时";
  }
}
