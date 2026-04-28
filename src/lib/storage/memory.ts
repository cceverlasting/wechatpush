import { nanoid } from "nanoid";

import type { AnalyzeJob, JobStore } from "@/lib/types";

export function createInMemoryJobStore(): JobStore {
  const jobs = new Map<string, AnalyzeJob>();

  return {
    async claimJob(jobId) {
      const job = jobs.get(jobId);
      if (!job || job.status !== "queued") {
        return { ok: false };
      }

      const next: AnalyzeJob = {
        ...job,
        attempts: job.attempts + 1,
        processingAt: new Date().toISOString(),
        status: "processing",
      };
      jobs.set(jobId, next);

      return { job: next, ok: true };
    },

    async createJob(input) {
      const now = new Date().toISOString();
      const job: AnalyzeJob = {
        attempts: 0,
        chatId: input.chatId,
        extractionStatus: input.extractionStatus,
        jobId: nanoid(),
        messageId: input.messageId,
        mode: input.mode,
        normalizedUrl: input.normalizedUrl,
        queuedAt: now,
        senderId: input.senderId,
        sourceTextPreview: input.sourceTextPreview,
        sourceType: input.sourceType,
        sourceUrl: input.sourceUrl,
        status: "queued",
      };
      jobs.set(job.jobId, job);
      return job;
    },

    async findActiveJobByMessage(messageId, mode) {
      for (const job of jobs.values()) {
        if (
          job.messageId === messageId &&
          job.mode === mode &&
          (job.status === "queued" || job.status === "processing")
        ) {
          return job;
        }
      }
      return null;
    },

    async getJob(jobId) {
      return jobs.get(jobId) ?? null;
    },

    async markAckSent(jobId, sentAt = new Date().toISOString()) {
      const job = jobs.get(jobId);
      if (!job) return;
      jobs.set(jobId, { ...job, initialAckSentAt: sentAt });
    },

    async markDone(jobId, patch = {}) {
      const job = jobs.get(jobId);
      if (!job) return;
      jobs.set(jobId, {
        ...job,
        ...patch,
        completedAt: new Date().toISOString(),
        status: "done",
      });
    },

    async markFailed(jobId, error) {
      const job = jobs.get(jobId);
      if (!job) return;
      jobs.set(jobId, {
        ...job,
        failedAt: new Date().toISOString(),
        lastErrorCode: error.code,
        lastErrorMessage: error.message,
        status: "failed",
      });
    },

    async markFinalReplySent(jobId, sentAt = new Date().toISOString()) {
      const job = jobs.get(jobId);
      if (!job) return;
      jobs.set(jobId, { ...job, finalReplySentAt: sentAt });
    },
  };
}

export function createMessageDedupeStore(maxSize = 1000) {
  const ids = new Map<string, number>();

  return {
    add(messageId: string) {
      ids.set(messageId, Date.now());
      if (ids.size <= maxSize) {
        return;
      }

      const oldest = [...ids.entries()].sort((left, right) => left[1] - right[1])[0];
      if (oldest) {
        ids.delete(oldest[0]);
      }
    },
    has(messageId: string) {
      return ids.has(messageId);
    },
  };
}
