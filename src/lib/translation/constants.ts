export const SARVAM_API_ENDPOINT = 'https://api.sarvam.ai/translate';
export const SARVAM_PROVIDER = 'sarvam';
export const SARVAM_MODEL = 'mayura:v1';
export const SARVAM_SOURCE_LANGUAGE = 'en-IN';
export const SARVAM_TARGET_LANGUAGE = 'te-IN';
export const SARVAM_TRANSLATION_MODE = 'modern-colloquial';
export const SARVAM_OUTPUT_SCRIPT = 'roman';
export const TRANSLATION_PROMPT_VERSION = 'v1-modern-colloquial-roman';

// Sarvam Mayura v1 documented input limit is 1,000 characters per request.
export const SARVAM_MAX_INPUT_CHARS = 1000;
// Leave headroom for block markers & JSON overhead.
export const SAFE_BATCH_MAX_CHARS = 900;

export const LEASE_DURATION_MS = 60_000; // 60s worker lease per batch/task
export const MAX_BATCH_ATTEMPTS = 4;
export const SARVAM_REQUEST_TIMEOUT_MS = 20_000;

export type NovelJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'PARTIALLY_COMPLETED'
  | 'COMPLETED'
  | 'FAILED'
  | 'PAUSED';

export type ChapterTaskStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PARTIALLY_TRANSLATED'
  | 'COMPLETED'
  | 'FAILED';

export type TranslationBatchStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED';

export type ChapterTranslationAvailability =
  | 'NOT_TRANSLATED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'PARTIALLY_TRANSLATED'
  | 'COMPLETED'
  | 'FAILED';
