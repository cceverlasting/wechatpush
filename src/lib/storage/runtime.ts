import { createInMemoryJobStore, createMessageDedupeStore } from "@/lib/storage/memory";
import type { CreateJobInput } from "@/lib/types";

const jobStore = createInMemoryJobStore();
const dedupeStore = createMessageDedupeStore();

export async function createAnalyzeJob(input: CreateJobInput) {
  const existing = await jobStore.findActiveJobByMessage(input.messageId, input.mode);
  if (existing) {
    return existing;
  }

  const job = await jobStore.createJob(input);
  await jobStore.markAckSent(job.jobId);

  return job;
}

export function isDuplicateMessage(messageId: string) {
  if (dedupeStore.has(messageId)) {
    return true;
  }

  dedupeStore.add(messageId);
  return false;
}

export { jobStore };
