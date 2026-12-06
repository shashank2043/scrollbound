import {
  SARVAM_API_ENDPOINT,
  SARVAM_MAX_INPUT_CHARS,
  SARVAM_MODEL,
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_REQUEST_TIMEOUT_MS,
  SARVAM_SOURCE_LANGUAGE,
  SARVAM_TARGET_LANGUAGE,
  SARVAM_TRANSLATION_MODE,
} from './constants';

export interface SarvamTranslateParams {
  input: string;
  sourceLanguageCode?: string;
  targetLanguageCode?: string;
  model?: string;
  mode?: 'formal' | 'classic-colloquial' | 'modern-colloquial' | 'code-mixed';
  outputScript?: 'roman' | 'fully-native' | 'spoken-form-in-native' | null;
}

export interface SarvamTranslateResponse {
  request_id: string;
  translated_text: string;
  source_language_code?: string;
}

export class SarvamApiError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'SarvamApiError';
    this.status = status;
    this.retryable = retryable;
  }
}

export type SarvamTranslateFn = (params: SarvamTranslateParams) => Promise<SarvamTranslateResponse>;

/**
 * Calls Sarvam AI's Mayura text translation API (`POST https://api.sarvam.ai/translate`).
 * Reads SARVAM_API_KEY strictly from server-side environment variables.
 * Never logs or exposes the API key.
 */
export async function translateWithSarvam(
  params: SarvamTranslateParams
): Promise<SarvamTranslateResponse> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new SarvamApiError('Translation service is not configured on the server.', 500, false);
  }

  const input = params.input;
  if (!input || !input.trim()) {
    throw new SarvamApiError('Translation input cannot be empty.', 400, false);
  }

  if (input.length > SARVAM_MAX_INPUT_CHARS) {
    throw new SarvamApiError(
      `Translation input exceeds ${SARVAM_MAX_INPUT_CHARS} character limit.`,
      400,
      false
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SARVAM_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(SARVAM_API_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
      },
      body: JSON.stringify({
        input,
        source_language_code: params.sourceLanguageCode ?? SARVAM_SOURCE_LANGUAGE,
        target_language_code: params.targetLanguageCode ?? SARVAM_TARGET_LANGUAGE,
        model: params.model ?? SARVAM_MODEL,
        mode: params.mode ?? SARVAM_TRANSLATION_MODE,
        output_script: params.outputScript ?? SARVAM_OUTPUT_SCRIPT,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      throw new SarvamApiError(
        `Translation provider returned HTTP ${response.status}`,
        response.status,
        retryable
      );
    }

    const data = (await response.json()) as Partial<SarvamTranslateResponse>;
    if (
      !data ||
      typeof data.translated_text !== 'string' ||
      data.translated_text.trim().length === 0
    ) {
      throw new SarvamApiError(
        'Translation provider returned an invalid or empty response.',
        502,
        true
      );
    }

    return {
      request_id: typeof data.request_id === 'string' ? data.request_id : '',
      translated_text: data.translated_text,
      source_language_code:
        typeof data.source_language_code === 'string' ? data.source_language_code : undefined,
    };
  } catch (err: unknown) {
    if (err instanceof SarvamApiError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new SarvamApiError('Translation request timed out.', 504, true);
    }
    throw new SarvamApiError('Network error while contacting translation provider.', 502, true);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Retries a Sarvam API call on transient errors (429, 5xx, timeouts) with exponential backoff.
 */
export async function translateWithRetry(
  params: SarvamTranslateParams,
  translateFn: SarvamTranslateFn = translateWithSarvam,
  maxRetries = 3
): Promise<SarvamTranslateResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await translateFn(params);
    } catch (err: unknown) {
      lastError = err;
      const isRetryable = err instanceof SarvamApiError ? err.retryable : false;
      if (!isRetryable || attempt === maxRetries - 1) {
        throw err;
      }
      const delayMs = Math.min(1000 * Math.pow(2, attempt), 8000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
