import type { PageIndexApi } from "./api/client.js";
import type {
  DeleteExtractResponse,
  ExtractConfiguration,
  ExtractJob,
  ExtractModel,
  ExtractTier,
  JobSource,
  ListExtractsOptions,
  ListExtractsResponse,
} from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import {
  type FileInput,
  readFileInput,
  sleep,
  targetPagesOf,
  warnJobKeepsNoFile,
} from "./internal.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

/**
 * @deprecated No longer used: a file sent with `extract()` is not kept as a
 * document.
 */
export const PAGE_EXTRACT_COLLECTION = "Page Extract";

const DEFAULT_TIMEOUT = 3_600_000;
const POLL_INTERVAL = 3000;

/** A JSON Schema whose top is an object or an array. */
export type JsonSchema = Record<string, unknown>;

export interface PageExtractOptions {
  /**
   * The version of Page Extract that runs the job: `"page-extract-2"`
   * (default), for most documents; `"page-extract-2-pro"`, stronger, for the
   * hardest documents, at a higher price; or `"page-extract-1"`, which has
   * tiers.
   */
  model?: ExtractModel;
  /**
   * `"page-extract-1"`'s tier: `"standard"` (its default), `"pro"` or `"max"`.
   * Each is more accurate, and costs more a page, than the one before it.
   * Prices: pageindex.ai/docs. It needs `model: "page-extract-1"`.
   */
  tier?: ExtractTier;
  /**
   * Extract from these pages only: `"3-9"`, `[3, 9]` or `3`. The extraction is
   * charged for them alone.
   */
  pages?: string | number | [first: number, last: number];
  /**
   * `true` or `"page"` gives the page each value was read on, under
   * `extract_metadata`. `"box"` also gives its box on that page, as in chat
   * citations; page-extract-1 does not take it.
   */
  citeSources?: boolean | "page" | "box";
  /**
   * Give each value a `confidence` from 0 to 1, under `extract_metadata`. The
   * scores rank a job's values for review, the lowest first; they are not
   * probabilities. page-extract-1 does not take it.
   */
  confidenceScores?: boolean;
  /** Your own instructions for the extraction. */
  systemPrompt?: string;
  /**
   * Resolve with the job once it is completed (default), up to `timeout`.
   * Rejects if it failed or was cancelled, or is not done in time; it goes on
   * running, so read it with `getExtract()`. Each rejects with
   * `INTERNAL_ERROR`, and `details.job` is the job as last read: its `status`
   * tells why.
   * `false` resolves with the job pending once it starts.
   */
  wait?: boolean;
  /**
   * Milliseconds to wait, a document still processing included. Default:
   * 3,600,000 (an hour).
   */
  timeout?: number;
  /**
   * `true` keeps the job, with its result, until you delete it with
   * `deleteExtract()`, at no charge: read it any time with `getExtract()`.
   * Default: deleted 7 days after it ends.
   */
  persistResults?: boolean;
  /** The name to send a file under. Default: the file's own name. */
  fileName?: string;
  /**
   * @deprecated No longer used, with a warning: it placed the document a
   * file sent was kept as. To keep a file, upload it with
   * `PageSearchClient.upload()` and pass its `doc_id`.
   */
  collection?: string | null;
  signal?: AbortSignal;
}

export interface WaitExtractOptions {
  /** Milliseconds to wait. Default: 3,600,000 (an hour). */
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Page Extract over your PageIndex cloud documents: JSON that fits a schema,
 * extracted from a PDF.
 *
 * ```ts
 * const client = new PageExtractClient(); // reads PAGEINDEX_API_KEY
 * const job = await client.extract({ path: "invoice.pdf" }, schema);
 * job.extract_result;
 * ```
 *
 * A file is sent with the job, read for it alone and deleted 48 hours after
 * the job ends; it is not kept as a document. The job is deleted 7 days
 * after it ends, unless `persistResults` keeps it. The documents are the ones
 * every other client sees with the same key; `client.documents` is that
 * `PageIndexClient`.
 */
export class PageExtractClient {
  readonly documents: PageIndexClient;

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(
      config,
      "PageExtractClient",
      "PAGEINDEX_EXTRACT_API_KEY",
    );
  }

  /** @deprecated Use `documents`. */
  get pageindex(): PageIndexClient {
    return this.documents;
  }

  /**
   * Extracts JSON that fits `schema` from a PDF.
   *
   * @param document A file: it is sent with the job, read for it alone and
   *   deleted 48 hours after the job ends; it is not kept as a document. Or
   *   the `doc_id` of an uploaded document: one still processing is waited
   *   for first, and with `wait: false` rejects with HTTP 409. Only the
   *   extraction is charged, once the job completes; a job that fails or is
   *   cancelled is not charged.
   * @param schema A JSON Schema whose top is an object or an array. With Zod,
   *   pass `z.toJSONSchema(schema)`.
   * @returns The job; `doc_id` is `null` for a file sent. Once completed,
   *   `extract_result` holds the JSON.
   */
  async extract<T = unknown>(
    document: string | FileInput,
    schema: JsonSchema,
    options: PageExtractOptions = {},
  ): Promise<ExtractJob<T>> {
    const api = this.documents.api;
    const configuration = configurationOf(schema, options);
    warnJobKeepsNoFile("extract", options);
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await startJob(api, document, options, deadline, (source) =>
      api.createExtract<T>({
        ...source,
        configuration,
        persistResults: options.persistResults,
        signal: options.signal,
      }),
    );
    return options.wait === false
      ? job
      : this.done(job, deadline, timeout, options.signal);
  }

  /**
   * Waits for an extract job, and resolves with it once it is completed.
   * Rejects if it failed or was cancelled, or is not done within `timeout`
   * (it goes on running).
   */
  async waitExtract<T = unknown>(
    jobId: string,
    options: WaitExtractOptions = {},
  ): Promise<ExtractJob<T>> {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await this.documents.api.getExtract<T>(jobId, options.signal);
    return this.done(job, deadline, timeout, options.signal);
  }

  /**
   * An extract job, with its result once it is completed. A job is deleted 7
   * days after it ends, unless it persists its results: then this rejects
   * with HTTP 404.
   */
  getExtract<T = unknown>(jobId: string): Promise<ExtractJob<T>> {
    return this.documents.api.getExtract<T>(jobId);
  }

  /** Your extract jobs, newest first, without their results. */
  listExtracts(options?: ListExtractsOptions): Promise<ListExtractsResponse> {
    return this.documents.api.listExtracts(options);
  }

  /**
   * Stops a pending or running extract job: nothing is charged. A job that
   * has already ended rejects with HTTP 409.
   */
  cancelExtract(jobId: string): Promise<ExtractJob> {
    return this.documents.api.cancelExtract(jobId);
  }

  /**
   * Deletes an extract job, its result and a PDF sent with it, before they
   * are deleted on their own; a job that persists its results goes only this
   * way. A document it read stays.
   */
  deleteExtract(jobId: string): Promise<DeleteExtractResponse> {
    return this.documents.api.deleteExtract(jobId);
  }

  private async done<T>(
    job: ExtractJob<T>,
    deadline: number,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<ExtractJob<T>> {
    const api = this.documents.api;
    let current = job;
    let pollFailures = 0;
    while (current.status === "pending" || current.status === "running") {
      if (Date.now() > deadline) {
        throw new PageIndexError(
          `Extract job ${current.id} is still ${current.status} after ${Math.round(timeout / 1000)}s. It goes on running in the cloud: read it with getExtract(jobId), or stop it with cancelExtract(jobId).`,
          "INTERNAL_ERROR",
          { job: current },
        );
      }
      await sleep(POLL_INTERVAL, signal);
      try {
        current = await api.getExtract<T>(current.id, signal);
        pollFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (++pollFailures < 3 && !refusedRead(error)) continue;
        throw new PageIndexError(
          `Could not read extract job ${current.id}: ${(error as Error).message}. It may still be running in the cloud: read it with getExtract(jobId), or stop it with cancelExtract(jobId).`,
          error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
          { job: current },
          error instanceof PageIndexError ? error.statusCode : undefined,
        );
      }
    }
    if (current.status !== "completed") {
      throw new PageIndexError(
        `Extract job ${current.id} ${current.status}${current.error_message ? `: ${current.error_message}` : "."}`,
        "INTERNAL_ERROR",
        { job: current },
      );
    }
    return current;
  }
}

/**
 * Starts a job with `create` on a file, sent with it, or on the document of
 * the `doc_id` given: one still processing (HTTP 409) is waited for, up to
 * `deadline`, unless `wait` is `false`. Page Classify, Page Split and Page
 * Outline start theirs the same way.
 */
export async function startJob<J>(
  api: PageIndexApi,
  document: string | FileInput,
  options: { fileName?: string; wait?: boolean; signal?: AbortSignal },
  deadline: number,
  create: (source: JobSource) => Promise<J>,
): Promise<J> {
  if (typeof document !== "string") {
    const { blob, fileName } = await readFileInput(document, options.fileName);
    return create({ file: blob, fileName });
  }
  if (document.toLowerCase().endsWith(".pdf")) {
    throw new PageIndexError(
      `"${document}" looks like a file name, not a doc_id: pass { path: "${document}" } to send the file.`,
      "INVALID_INPUT",
    );
  }
  try {
    return await create({ docId: document });
  } catch (error) {
    const notReady =
      error instanceof PageIndexError && error.statusCode === 409;
    if (options.wait === false || !notReady) throw error;
  }
  await api.waitDocument(document, {
    timeout: Math.max(0, deadline - Date.now()),
    signal: options.signal,
  });
  // Ready only at the timeout: a job started now would be charged, then
  // rejected as still pending.
  if (Date.now() >= deadline) {
    throw new PageIndexError(
      `The document was ready only after the timeout (doc_id: ${document}): no job was started.`,
      "INTERNAL_ERROR",
    );
  }
  return create({ docId: document });
}

function configurationOf(
  schema: JsonSchema,
  options: PageExtractOptions,
): ExtractConfiguration {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new PageIndexError(
      "schema must be a JSON Schema object.",
      "INVALID_INPUT",
    );
  }
  // The API runs a job that names no model on page-extract-2.
  const configuration: ExtractConfiguration = { data_schema: schema };
  if (options.model) configuration.model = options.model;
  if (options.tier) configuration.tier = options.tier;
  if (options.pages !== undefined) {
    configuration.target_pages = targetPagesOf(options.pages);
  }
  if (options.citeSources) configuration.cite_sources = options.citeSources;
  if (options.confidenceScores) configuration.confidence_scores = true;
  if (options.systemPrompt) configuration.system_prompt = options.systemPrompt;
  return configuration;
}

/**
 * A job read refused for good (401, 403, 404): waiting rejects at once. Any
 * other failed read is tried again, up to three in a row. Page Classify and
 * Page Split wait the same way.
 */
export function refusedRead(error: unknown): boolean {
  const status = error instanceof PageIndexError ? error.statusCode : undefined;
  return status === 401 || status === 403 || status === 404;
}
