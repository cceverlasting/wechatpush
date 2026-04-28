export type AnalyzeMode = "precheck" | "deep_summary" | "verify";
export type ExtractionStatus = "ok" | "metadata_only" | "failed";
export type JobStatus = "queued" | "processing" | "done" | "failed" | "cancelled";

export interface RunArticlePreflightOptions {
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs: number;
}

export interface ArticlePreflightResult {
  description?: string;
  extractionStatus: ExtractionStatus;
  normalizedUrl?: string;
  reason?: string;
  title?: string;
  url?: string;
}

export interface NormalizedFeishuMessage {
  chatId: string;
  chatType: "p2p" | "group";
  contentObject: unknown;
  mentions?: Array<{
    key: string;
    mentionedType: "user" | "bot";
    name?: string;
  }>;
  messageId: string;
  messageType: string;
  mode: AnalyzeMode;
  plainText: string;
  rawContent: string;
  senderOpenId?: string;
  senderType: "user" | "bot";
  threadId?: string;
}

export interface AnalyzeJob {
  attempts: number;
  chatId: string;
  completedAt?: string;
  extractionStatus: ExtractionStatus;
  failedAt?: string;
  finalReplySentAt?: string;
  initialAckSentAt?: string;
  jobId: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  messageId: string;
  mode: AnalyzeMode;
  model?: string;
  normalizedUrl?: string;
  processingAt?: string;
  provider?: "openai" | "deepseek" | "qwen" | "openai-compatible";
  queuedAt: string;
  senderId: string;
  sourceTextPreview?: string;
  sourceType: "url" | "text";
  sourceUrl?: string;
  status: JobStatus;
}

export interface CreateJobInput {
  chatId: string;
  extractionStatus: ExtractionStatus;
  messageId: string;
  mode: AnalyzeMode;
  normalizedUrl?: string;
  senderId: string;
  sourceTextPreview?: string;
  sourceType: "url" | "text";
  sourceUrl?: string;
}

export interface ClaimJobResult {
  job?: AnalyzeJob;
  ok: boolean;
}

export interface JobStore {
  claimJob(jobId: string): Promise<ClaimJobResult>;
  createJob(input: CreateJobInput): Promise<AnalyzeJob>;
  findActiveJobByMessage(messageId: string, mode: AnalyzeMode): Promise<AnalyzeJob | null>;
  getJob(jobId: string): Promise<AnalyzeJob | null>;
  markAckSent(jobId: string, sentAt?: string): Promise<void>;
  markDone(jobId: string, patch?: Partial<AnalyzeJob>): Promise<void>;
  markFailed(jobId: string, error: { code?: string; message: string }): Promise<void>;
  markFinalReplySent(jobId: string, sentAt?: string): Promise<void>;
}
