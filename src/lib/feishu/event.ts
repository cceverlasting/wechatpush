import { decryptFeishuEnvelope } from "@/lib/utils/crypto";

type FeishuUrlVerificationEvent = {
  challenge: string;
  token?: string;
  type: "url_verification";
};

type FeishuEventCallback = {
  event: unknown;
  header?: {
    event_type?: string;
    token?: string;
  };
  token?: string;
  type: "event_callback";
};

export type ParsedFeishuEvent = FeishuUrlVerificationEvent | FeishuEventCallback;

type ParseOptions = {
  encryptKey?: string;
};

export async function parseFeishuEvent(rawBody: string, options: ParseOptions = {}): Promise<ParsedFeishuEvent> {
  const parsed = JSON.parse(rawBody) as Record<string, unknown>;
  let payload = parsed;

  if (typeof parsed.encrypt === "string") {
    if (!options.encryptKey) {
      throw new Error("missing_encrypt_key");
    }

    payload = JSON.parse(decryptFeishuEnvelope(parsed.encrypt, options.encryptKey)) as Record<string, unknown>;
  }

  if (payload.type === "url_verification" && typeof payload.challenge === "string") {
    return {
      challenge: payload.challenge,
      token: typeof payload.token === "string" ? payload.token : undefined,
      type: "url_verification",
    };
  }

  return {
    event: payload.event,
    header: typeof payload.header === "object" && payload.header ? (payload.header as FeishuEventCallback["header"]) : undefined,
    token: typeof payload.token === "string" ? payload.token : undefined,
    type: "event_callback",
  };
}

export function assertFeishuToken(event: ParsedFeishuEvent, expectedToken: string) {
  const actual = event.type === "url_verification" ? event.token : event.header?.token ?? event.token;

  if (!actual || actual !== expectedToken) {
    throw new Error("invalid_feishu_token");
  }
}

export function isReceiveMessageEvent(event: ParsedFeishuEvent) {
  return event.type === "event_callback" && event.header?.event_type === "im.message.receive_v1";
}
