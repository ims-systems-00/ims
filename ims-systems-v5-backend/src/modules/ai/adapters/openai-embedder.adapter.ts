/**
 * Embeddings for ALICE document knowledge.
 * - OpenAI text-embedding-3-small (512 dims) in production.
 * - A deterministic hashing embedder for tests and offline dev: it is
 *   lexical only (no semantics) and must never be used in production.
 */

import { createHash } from "node:crypto";
import OpenAI from "openai";
import { AppError } from "../../../shared";
import { normalise } from "../knowledge/vectors";
import type { AiEmbedderPort } from "../knowledge/types";

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
export const DEFAULT_EMBEDDING_DIMS = 512;
const BATCH = 64;
/** Inputs over ~8k tokens are rejected by the API; chunks are far smaller. */
const MAX_INPUT_CHARS = 24_000;

export function createOpenAiEmbedder(options: {
  apiKey: string;
  model?: string;
  dims?: number;
}): AiEmbedderPort {
  const client = new OpenAI({ apiKey: options.apiKey });
  const model = options.model?.trim() || DEFAULT_EMBEDDING_MODEL;
  const dims = options.dims ?? DEFAULT_EMBEDDING_DIMS;
  return {
    model,
    dims,
    async embed(texts, signal) {
      const vectors: Float32Array[] = [];
      let tokens = 0;
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts
          .slice(i, i + BATCH)
          .map((t) => (t.trim() ? t.slice(0, MAX_INPUT_CHARS) : " "));
        try {
          const res = await client.embeddings.create(
            { model, input: batch, dimensions: dims, encoding_format: "float" },
            { signal }
          );
          tokens += res.usage?.total_tokens ?? 0;
          const sorted = [...res.data].sort((a, b) => a.index - b.index);
          for (const row of sorted) {
            vectors.push(normalise(Float32Array.from(row.embedding)));
          }
        } catch (err) {
          throw new AppError({
            message:
              err instanceof Error
                ? `Embedding request failed: ${err.message}`
                : "Embedding request failed",
            statusCode: 502,
            code: "AI_EMBEDDING_FAILED",
          });
        }
      }
      return { vectors, tokens };
    },
  };
}

const WORD = /[a-z0-9]+/g;

/** Feature-hashing bag of words (+ bigrams). Deterministic, lexical only. */
export function createHashingEmbedder(dims = 256): AiEmbedderPort {
  return {
    model: `hashing-${dims}`,
    dims,
    async embed(texts) {
      let tokens = 0;
      const vectors = texts.map((text) => {
        const vec = new Float32Array(dims);
        const words = text.toLowerCase().match(WORD) ?? [];
        tokens += words.length;
        const add = (term: string, weight: number) => {
          const h = createHash("md5").update(term).digest();
          const idx = h.readUInt32LE(0) % dims;
          vec[idx] = vec[idx]! + (h[4]! & 1 ? weight : -weight);
        };
        words.forEach((w, i) => {
          add(w, 1);
          if (i > 0) add(`${words[i - 1]} ${w}`, 0.5);
        });
        return normalise(vec);
      });
      return { vectors, tokens };
    },
  };
}
