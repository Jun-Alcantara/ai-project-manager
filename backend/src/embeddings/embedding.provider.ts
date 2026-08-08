import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * What the vector is for. Gemini conditions the embedding on this, and a
 * document indexed as RETRIEVAL_DOCUMENT is only comparable to a query
 * embedded as RETRIEVAL_QUERY — mixing them up quietly degrades every result.
 * OpenAI has no equivalent knob and ignores it.
 */
export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export type EmbeddingVendor = 'gemini' | 'openai';

const GEMINI_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENAI_URL = 'https://api.openai.com/v1/embeddings';

const DEFAULT_MODEL: Record<EmbeddingVendor, string> = {
  gemini: 'gemini-embedding-001',
  openai: 'text-embedding-3-small',
};

/** Gemini caps batchEmbedContents at 100 requests; OpenAI allows far more. */
const MAX_BATCH = 100;

export class EmbeddingProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingProviderError';
  }
}

/**
 * Embeddings from either Gemini or OpenAI, chosen by EMBEDDING_PROVIDER or
 * inferred from the shape of the key. Both are asked for 1536 dimensions, so
 * the stored column is the same either way — but vectors from the two vendors
 * are NOT comparable, so switching vendor means re-embedding every ticket.
 */
@Injectable()
export class EmbeddingProvider {
  private readonly logger = new Logger(EmbeddingProvider.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * An OpenAI key is `sk-...`; a Google one is `AIza...`. Inferring from the
   * key means a pasted key works without also remembering to set the vendor.
   */
  get vendor(): EmbeddingVendor {
    const explicit = this.config.get<string>('EMBEDDING_PROVIDER');
    if (explicit === 'openai' || explicit === 'gemini') return explicit;
    return this.apiKey?.startsWith('sk-') ? 'openai' : 'gemini';
  }

  get model(): string {
    return this.config.get<string>('EMBEDDING_MODEL') ?? DEFAULT_MODEL[this.vendor];
  }

  /**
   * 1536 rather than Gemini's native 3072: pgvector's HNSW index only covers
   * the `vector` type up to 2000 dimensions. Raising this past 2000 means
   * moving the column to halfvec.
   */
  get dimensions(): number {
    return Number(this.config.get<string>('EMBEDDING_DIMENSIONS', '1536'));
  }

  get isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private get apiKey(): string | undefined {
    return (
      this.config.get<string>('EMBEDDING_API_KEY') ||
      this.config.get<string>('GEMINI_EMBEDDING_API_KEY') ||
      this.config.get<string>('GEMINI_API_KEY') ||
      this.config.get<string>('GOOGLE_API_KEY') ||
      this.config.get<string>('OPENAI_API_KEY')
    );
  }

  /** Embed a batch of texts, in order. Returns one vector per input. */
  async embed(
    texts: string[],
    taskType: EmbeddingTaskType,
  ): Promise<number[][]> {
    if (texts.length === 0) return [];

    const key = this.apiKey;
    if (!key) {
      throw new EmbeddingProviderError(
        'No embedding API key is set — add EMBEDDING_API_KEY (or GEMINI_API_KEY / OPENAI_API_KEY) to the server environment.',
      );
    }

    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += MAX_BATCH) {
      const slice = texts.slice(i, i + MAX_BATCH);
      vectors.push(...(await this.embedBatch(slice, taskType, key)));
    }
    return vectors;
  }

  /** Convenience for the single-text query path. */
  async embedOne(text: string, taskType: EmbeddingTaskType): Promise<number[]> {
    const [vector] = await this.embed([text], taskType);
    if (!vector) {
      throw new EmbeddingProviderError('Embedding provider returned no vector.');
    }
    return vector;
  }

  private async embedBatch(
    texts: string[],
    taskType: EmbeddingTaskType,
    key: string,
  ): Promise<number[][]> {
    const raw =
      this.vendor === 'openai'
        ? await this.embedOpenAi(texts, key)
        : await this.embedGemini(texts, taskType, key);

    const dimensions = this.dimensions;
    return raw.map((values, index) => {
      if (!Array.isArray(values) || values.length !== dimensions) {
        throw new EmbeddingProviderError(
          `Embedding ${index} has ${values?.length ?? 0} dimensions, expected ${dimensions}.`,
        );
      }
      return normalize(values);
    });
  }

  private async embedOpenAi(
    texts: string[],
    key: string,
  ): Promise<number[][]> {
    const payload = await this.post<{
      data?: { embedding?: number[]; index?: number }[];
    }>(
      OPENAI_URL,
      { Authorization: `Bearer ${key}` },
      { model: this.model, input: texts, dimensions: this.dimensions },
    );

    const data = [...(payload.data ?? [])].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0),
    );
    if (data.length !== texts.length) {
      throw new EmbeddingProviderError(
        `Embedding provider returned ${data.length} vectors for ${texts.length} inputs.`,
      );
    }
    return data.map((entry) => entry.embedding ?? []);
  }

  private async embedGemini(
    texts: string[],
    taskType: EmbeddingTaskType,
    key: string,
  ): Promise<number[][]> {
    const model = this.model;
    const payload = await this.post<{ embeddings?: { values?: number[] }[] }>(
      `${GEMINI_ROOT}/${model}:batchEmbedContents`,
      { 'x-goog-api-key': key },
      {
        requests: texts.map((text) => ({
          model: `models/${model}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: this.dimensions,
        })),
      },
    );

    const embeddings = payload.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new EmbeddingProviderError(
        `Embedding provider returned ${embeddings.length} vectors for ${texts.length} inputs.`,
      );
    }
    return embeddings.map((entry) => entry.values ?? []);
  }

  private async post<T>(
    url: string,
    authHeaders: Record<string, string>,
    body: unknown,
  ): Promise<T> {
    let lastError = '';

    // Two attempts: rate limits and 5xx are usually momentary, and the caller
    // is a user sitting on a button.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await sleep(1000);

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(body),
        });
      } catch (err) {
        lastError = `Cannot reach the embedding provider: ${
          err instanceof Error ? err.message : String(err)
        }`;
        continue;
      }

      const payload = (await res.json().catch(() => ({}))) as T & {
        error?: { message?: string };
      };

      if (res.ok) return payload;

      lastError =
        payload.error?.message ?? `Embedding provider returned ${res.status}.`;

      // 4xx other than rate limiting is a bad key or a bad request — retrying
      // changes nothing.
      if (res.status !== 429 && res.status < 500) break;
      this.logger.warn(`Embedding request failed (${res.status}), retrying`);
    }

    throw new EmbeddingProviderError(lastError);
  }
}

/**
 * gemini-embedding-001 only returns unit-length vectors at its native 3072
 * dimensions; anything truncated below that has to be normalized by hand or
 * cosine distance is meaningless. OpenAI's are already unit-length, so this is
 * a no-op there.
 */
function normalize(values: number[]): number[] {
  let sum = 0;
  for (const value of values) sum += value * value;
  const magnitude = Math.sqrt(sum);
  if (magnitude === 0) return values;
  return values.map((value) => value / magnitude);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
