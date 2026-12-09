import type {
  ClassifyConfiguration,
  ClassifyGranularity,
  ClassifyJob,
  ClassifyType,
  DeleteClassifyResponse,
} from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import {
  type FileInput,
  sleep,
  targetPagesOf,
  warnJobKeepsNoFile,
} from "./internal.js";
import { refusedRead, startJob } from "./page-extract.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

/**
 * @deprecated No longer used: a file sent with `classify()` is not kept as a
 * document.
 */
export const PAGE_CLASSIFY_COLLECTION = "Page Classify";

const DEFAULT_TIMEOUT = 1_800_000;
const POLL_INTERVAL = 1000;

/**
 * The types, by name: `{ name: description }` (a description may be
 * `null`), a list of names, one name, or a list of `{ name, description }`.
 */
export type ClassifyTypes =
  | string
  | Record<string, string | null | undefined>
  | Array<string | ClassifyType>;

export interface PageClassifyOptions {
  /**
   * `"document"` (default): one type for the document, from its first 5
   * pages unless `pages` names others. `"page"`: a type for each page, every
   * page unless `pages` names fewer.
   */
  granularity?: ClassifyGranularity;
  /** Read these pages only: `"3-9"`, `[3, 9]` or `3`. */
  pages?: string | number | [first: number, last: number];
  /**
   * Resolve with the job once it is completed (default), up to `timeout`.
   * Rejects if it failed, could not read some of its pages, or is not done in
   * time (it goes on running); read such a job with `getClassify()`. Each
   * rejects with `INTERNAL_ERROR`, and `details.job` is the job as last read:
   * its `status`, and its `failed_pages`, tell why. `false` resolves with the
   * job pending once it starts.
   */
  wait?: boolean;
  /**
   * Milliseconds to wait, a document still processing included. Default:
   * 1,800,000 (30 minutes).
   */
  timeout?: number;
  /**
   * `true` keeps the job, with its result, until you delete it with
   * `deleteClassify()`, at no charge: read it any time with `getClassify()`.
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

export interface WaitClassifyOptions {
  /** Milliseconds to wait. Default: 1,800,000 (30 minutes). */
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Page Classify over your PageIndex cloud documents: the type of a PDF, or
 * of each of its pages, among the types you name.
 *
 * ```ts
 * const client = new PageClassifyClient(); // reads PAGEINDEX_API_KEY
 * const job = await client.classify({ path: "invoice.pdf" }, {
 *   invoice: "A bill asking for payment",
 *   receipt: "Proof of a purchase already paid",
 * });
 * job.type; // "invoice"
 * ```
 *
 * A file is sent with the job, read for it alone and deleted 48 hours after
 * the job ends; it is not kept as a document. The job is deleted 7 days
 * after it ends, unless `persistResults` keeps it. The documents are the ones
 * every other client sees with the same key; `client.documents` is that
 * `PageIndexClient`.
 */
export class PageClassifyClient {
  readonly documents: PageIndexClient;

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(config, "PageClassifyClient");
  }

  /**
   * Classifies a PDF, or each of its pages, among `types`.
   *
   * @param document A file: it is sent with the job, read for it alone and
   *   deleted 48 hours after the job ends; it is not kept as a document. Or
   *   the `doc_id` of an uploaded document: one still processing is waited
   *   for first, and with `wait: false` rejects with HTTP 409. Only the
   *   classification is charged, once the job completes; a job that fails is
   *   not charged.
   * @param types 1 to 50 types: `{ name: description }`, a list of names,
   *   one name, or a list of `{ name, description }`. Names and descriptions
   *   hold 8,000 characters, all told.
   * @returns The job; `doc_id` is `null` for a file sent. Once completed it
   *   has `type` and `confidence` (`"document"`), or `pages` (`"page"`); a
   *   type is `null` for a document or page of none of the types.
   */
  async classify(
    document: string | FileInput,
    types: ClassifyTypes,
    options: PageClassifyOptions = {},
  ): Promise<ClassifyJob> {
    const api = this.documents.api;
    const configuration = configurationOf(types, options);
    warnJobKeepsNoFile("classify", options);
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await startJob(api, document, options, deadline, (source) =>
      api.createClassify({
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
   * Waits for a classify job, and resolves with it once it is completed.
   * Rejects if it failed, could not read some of its pages, or is not done
   * within `timeout` (it goes on running).
   */
  async waitClassify(
    jobId: string,
    options: WaitClassifyOptions = {},
  ): Promise<ClassifyJob> {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await this.documents.api.getClassify(jobId, options.signal);
    return this.done(job, deadline, timeout, options.signal);
  }

  /**
   * A classify job, with its result once it is completed. A job is deleted 7
   * days after it ends, unless it persists its results: then this rejects
   * with HTTP 404.
   */
  getClassify(jobId: string): Promise<ClassifyJob> {
    return this.documents.api.getClassify(jobId);
  }

  /**
   * Deletes a classify job that has ended, its result and a PDF sent with it,
   * before they are deleted on their own; a job that persists its results
   * goes only this way. One still pending or running rejects with HTTP 409.
   */
  deleteClassify(jobId: string): Promise<DeleteClassifyResponse> {
    return this.documents.api.deleteClassify(jobId);
  }

  private async done(
    job: ClassifyJob,
    deadline: number,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<ClassifyJob> {
    const api = this.documents.api;
    let current = job;
    let pollFailures = 0;
    while (current.status === "pending" || current.status === "running") {
      if (Date.now() > deadline) {
        throw new PageIndexError(
          `Classify job ${current.id} is still ${current.status} after ${Math.round(timeout / 1000)}s. It goes on running in the cloud: read it with getClassify(jobId).`,
          "INTERNAL_ERROR",
          { job: current },
        );
      }
      await sleep(POLL_INTERVAL, signal);
      try {
        current = await api.getClassify(current.id, signal);
        pollFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (++pollFailures < 3 && !refusedRead(error)) continue;
        throw new PageIndexError(
          `Could not read classify job ${current.id}: ${(error as Error).message}. It may still be running in the cloud: read it with getClassify(jobId).`,
          error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
          { job: current },
          error instanceof PageIndexError ? error.statusCode : undefined,
        );
      }
    }
    if (current.status !== "completed") {
      throw new PageIndexError(
        `Classify job ${current.id} ${current.status}${current.error_message ? `: ${current.error_message}` : "."}`,
        "INTERNAL_ERROR",
        { job: current },
      );
    }
    // Completed with pages it could not read: its type, or its pages, leave them out.
    if (current.failed_pages?.length) {
      throw new PageIndexError(
        `Classify job ${current.id} has pages it could not read: ${current.failed_pages.join(", ")}. Its result leaves them out: read it with getClassify(jobId).`,
        "INTERNAL_ERROR",
        { job: current },
      );
    }
    return current;
  }
}

const MAX_TYPES = 50;

function configurationOf(
  types: ClassifyTypes,
  options: PageClassifyOptions,
): ClassifyConfiguration {
  const configuration: ClassifyConfiguration = {
    types: typesOf(types),
    granularity: options.granularity ?? "document",
  };
  if (options.pages !== undefined) {
    configuration.target_pages = targetPagesOf(options.pages);
  }
  return configuration;
}

function typesOf(types: ClassifyTypes): ClassifyType[] {
  if (typeof types !== "string" && (typeof types !== "object" || !types)) {
    throw new PageIndexError(
      "types must be a name, a list of names or of { name, description }, or { name: description }.",
      "INVALID_INPUT",
    );
  }
  // One name is one type: a string is not spread into its letters.
  const listed = typeof types === "string" ? [types] : types;
  if (
    !Array.isArray(listed) &&
    Object.keys(listed).some((key) => key === "name" || key === "description")
  ) {
    throw new PageIndexError(
      'types { name: ... } could be one type or types named "name" or "description": pass one type in a list, [{ name: ..., description: ... }], and a type with such a name as [{ name: "name", description: ... }].',
      "INVALID_INPUT",
    );
  }
  const named = Array.isArray(listed)
    ? listed.map((c) => (typeof c === "string" ? { name: c } : c))
    : Object.entries(listed).map(([name, description]) =>
        description ? { name, description } : { name },
      );
  if (named.length === 0 || named.length > MAX_TYPES) {
    throw new PageIndexError(
      `types must name 1 to ${MAX_TYPES} types, not ${named.length}.`,
      "INVALID_INPUT",
    );
  }
  if (named.some((t) => typeof t?.name !== "string" || !t.name.trim())) {
    throw new PageIndexError(
      "Each type must have a name that is not empty.",
      "INVALID_INPUT",
    );
  }
  return named;
}
