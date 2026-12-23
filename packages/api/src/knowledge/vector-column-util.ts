import { isNull, ne, or, type Column, type SQL } from "drizzle-orm";

/**
 * Rows without a vector and, with `model`, also those whose vector is of another model. `embedding_model` is set and
 * cleared together with `embedding`.
 */
export function needsVector(embeddingModel: Column, model?: string): SQL | undefined {
  return model === undefined ? isNull(embeddingModel) : or(isNull(embeddingModel), ne(embeddingModel, model));
}

export function vectorToBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function blobToVector(blob: Buffer): Float32Array {
  // Copied, because a Float32Array cannot start at every position of the memory the blob may be part of.
  return new Float32Array(new Uint8Array(blob).buffer);
}
