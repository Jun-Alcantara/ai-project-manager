import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * What the vector is for. Gemini conditions the embedding on this, and a
 * document indexed as RETRIEVAL_DOCUMENT is only comparable to a query
 * embedded as RETRIEVAL_QUERY — mixing them up quietly degrades every result.
 */
export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Gemini caps a batchEmbedContents call at 100 requests. */
const MAX_BATCH = 100;

export class EmbeddingProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingProviderError';
  }
}

interface EmbedResponse {
  embeddings?: { values?: number[] }[];
  error?: { message?: string };
}

/**
 * Thin client over the Gemini embeddings REST API. Raw fetch rather than
 * @google/genai — one endpoint with two parameters does not earn a dependency,
 * and it keeps the provider swappable behind EMBEDDING_MODEL.
 */
@Injectable()
export class GeminiEmbeddingProvider {
  private readonly logger = new Logger(GeminiEmbeddingProvider.name);

  constructor(private readonly config: ConfigService) {}

  get model(): string {
    return this.config.get<string>('EMBEDDING_MODEL', 'gemini-embedding-001');
  }

  /**
   * 1536 rather than the model's native 3072: pgvector's HNSW index only covers
   * the `vector` type up to 2000 dimensions, and Matryoshka truncation to 1536
   * costs a fraction of a point on retrieval. Raising this past 2000 means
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
      this.config.get<string>('GEMINI_API_KEY') ||
      this.config.get<string>('GOOGLE_API_KEY')
    );
  }

  /**
   * Embed a batch of texts, in order. Returns one vector per input.
   */
  async embed(
    texts: string[],
    taskType: EmbeddingTaskType,
  ): Promise<number[][]> {
    if (texts.length === 0) return [];

    const key = this.apiKey;
    if (!key) {
      throw new EmbeddingProviderError(
        'GEMINI_API_KEY is not set — the server cannot generate embeddings.',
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
    const model = this.model;
    const dimensions = this.dimensions;
    const body = {
      requests: texts.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        taskType,
        outputDimensionality: dimensions,
      })),
    };

    const payload = await this.postWithRetry(
      `${API_ROOT}/${model}:batchEmbedContents`,
      key,
      body,
    );

    const embeddings = payload.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new EmbeddingProviderError(
        `Embedding provider returned ${embeddings.length} vectors for ${texts.length} inputs.`,
      );
    }

    return embeddings.map((entry, index) => {
      const values = entry.values;
      if (!Array.isArray(values) || values.length !== dimensions) {
        throw new EmbeddingProviderError(
          `Embedding ${index} has ${values?.length ?? 0} dimensions, expected ${dimensions}.`,
        );
      }
      return normalize(values);
    });
  }

  private async postWithRetry(
    url: string,
    key: string,
    body: unknown,
  ): Promise<EmbedResponse> {
    let lastError = '';

    // Two attempts: rate limits and 5xx from this API are usually momentary,
    // and the caller is a user sitting on a button.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await sleep(1000);

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify(body),
        });
      } catch (err) {
        lastError = `Cannot reach the embedding provider: ${
          err instanceof Error ? err.message : String(err)
        }`;
        continue;
      }

      const payload = (await res.json().catch(() => ({}))) as EmbedResponse;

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
 * cosine distance is meaningless.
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
