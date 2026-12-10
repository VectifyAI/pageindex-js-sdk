import type {
  DeleteSplitResponse,
  SplitConfiguration,
  SplitJob,
  SplitType,
} from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import { type FileInput, sleep, warnJobKeepsNoFile } from "./internal.js";
import { refusedRead, startJob } from "./page-extract.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

/**
 * @deprecated No longer used: a file sent with `split()` is not kept as a
 * document.
 */
export const PAGE_SPLIT_COLLECTION = "Page Split";

const DEFAULT_TIMEOUT = 3_600_000;
const POLL_INTERVAL = 1000;
const TYPE_FIELDS = ["name", "description", "identifier_key", "identifier"];
// The keys of PageSplitOptions: in place of types, they would be sent as types.
const OPTION_NAMES = [
  "rules",
  "wait",
  "timeout",
  "persistResults",
  "fileName",
  "collection",
  "signal",
];
const MAX_TYPES = 100;

/**
 * The types, by name: `{ name: description }` (a description may be
 * `null`), a list of names or of `{ name, description, identifier_key }`, or
 * one name.
 */
export type SplitTypes =
  | string
  | Record<string, string | null | undefined>
  | Array<string | SplitType>;

export interface PageSplitOptions {
  /** How you want your documents split, in your words. */
  rules?: string;
  /**
   * Resolve with the job once it is completed (default), up to `timeout`.
   * Rejects if it failed or is not done in time (it goes on running); read
   * such a job with `getSplit()`. Each rejects with
   * `INTERNAL_ERROR`, and `details.job` is the job as last read: its `status`
   * tells why.
   * `false` resolves with the job pending once it starts.
   */
  wait?: boolean;
  /**
   * Milliseconds to wait, a document still processing included. Default:
   * 3,600,000 (1 hour).
   */
  timeout?: number;
  /**
   * `true` keeps the job, with its result, until you delete it with
   * `deleteSplit()`, at no charge: read it any time with `getSplit()`.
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

export interface WaitSplitOptions {
  /** Milliseconds to wait. Default: 3,600,000 (1 hour). */
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Page Split over your PageIndex cloud documents: the documents a PDF
 * bundles, each with its pages and its type among the types you name.
 *
 * ```ts
 * const client = new PageSplitClient(); // reads PAGEINDEX_API_KEY
 * const job = await client.split({ path: "bundle.pdf" }, {
 *   invoice: "A bill asking for payment",
 *   receipt: "Proof of a purchase already paid",
 * });
 * for (const d of job.documents ?? []) console.log(d.start_page, d.end_page, d.type);
 * ```
 *
 * A file is sent with the job, read for it alone and deleted 48 hours after
 * the job ends; it is not kept as a document. The job is deleted 7 days
 * after it ends, unless `persistResults` keeps it. The documents are the ones
 * every other client sees with the same key; `client.documents` is that
 * `PageIndexClient`.
 */
export class PageSplitClient {
  readonly documents: PageIndexClient;

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(config, "PageSplitClient");
  }

  /**
   * Splits a PDF that bundles several documents into those documents. Every
   * page is read.
   *
   * @param document A file: it is sent with the job, read for it alone and
   *   deleted 48 hours after the job ends; it is not kept as a document. Or
   *   the `doc_id` of an uploaded document: one still processing is waited
   *   for first, and with `wait: false` rejects with HTTP 409. Only the split
   *   is charged, once the job completes; a job that fails is not charged.
   * @param types The types to label the documents with: `{ name: description }`,
   *   a list of names or of `{ name, description, identifier_key }`, or one
   *   name. `identifier_key` says what tells two documents of that type apart:
   *   two with different identifiers are split. Without types the PDF is split
   *   and every document's type is `null`. 100 at most; the types and `rules`
   *   hold 50,000 characters, all told.
   * @returns The job; `doc_id` is `null` for a file sent. Once completed it
   *   has `documents`, in page order, each with its `start_page`, `end_page`
   *   and `type` (`null` for a document none of the types fits), and its
   *   `identifier` for a type with an `identifier_key` (left out when none is
   *   read).
   */
  async split(
    document: string | FileInput,
    types?: SplitTypes | null,
    options: PageSplitOptions = {},
  ): Promise<SplitJob> {
    const api = this.documents.api;
    const configuration = configurationOf(types, options.rules);
    warnJobKeepsNoFile("split", options);
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await startJob(api, document, options, deadline, (source) =>
      api.createSplit({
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
   * Waits for a split job, and resolves with it once it is completed. Rejects
   * if it failed or is not done within `timeout` (it goes on running).
   */
  async waitSplit(
    jobId: string,
    options: WaitSplitOptions = {},
  ): Promise<SplitJob> {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await this.documents.api.getSplit(jobId, options.signal);
    return this.done(job, deadline, timeout, options.signal);
  }

  /**
   * A split job, with its documents once it is completed. A job is deleted 7
   * days after it ends, unless it persists its results: then this rejects
   * with HTTP 404.
   */
  getSplit(jobId: string): Promise<SplitJob> {
    return this.documents.api.getSplit(jobId);
  }

  /**
   * Deletes a split job that has ended, its result and a PDF sent with it,
   * before they are deleted on their own; a job that persists its results
   * goes only this way. One still pending or running rejects with HTTP 409.
   */
  deleteSplit(jobId: string): Promise<DeleteSplitResponse> {
    return this.documents.api.deleteSplit(jobId);
  }

  private async done(
    job: SplitJob,
    deadline: number,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<SplitJob> {
    const api = this.documents.api;
    let current = job;
    let pollFailures = 0;
    while (current.status === "pending" || current.status === "running") {
      if (Date.now() > deadline) {
        throw new PageIndexError(
          `Split job ${current.id} is still ${current.status} after ${Math.round(timeout / 1000)}s. It goes on running in the cloud: read it with getSplit(jobId).`,
          "INTERNAL_ERROR",
          { job: current },
        );
      }
      await sleep(POLL_INTERVAL, signal);
      try {
        current = await api.getSplit(current.id, signal);
        pollFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (++pollFailures < 3 && !refusedRead(error)) continue;
        throw new PageIndexError(
          `Could not read split job ${current.id}: ${(error as Error).message}. It may still be running in the cloud: read it with getSplit(jobId).`,
          error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
          { job: current },
          error instanceof PageIndexError ? error.statusCode : undefined,
        );
      }
    }
    if (current.status !== "completed") {
      throw new PageIndexError(
        `Split job ${current.id} ${current.status}${current.error_message ? `: ${current.error_message}` : "."}`,
        "INTERNAL_ERROR",
        { job: current },
      );
    }
    return current;
  }
}

function configurationOf(
  types: SplitTypes | null | undefined,
  rules: string | undefined,
): SplitConfiguration {
  const configuration: SplitConfiguration = {};
  if (
    types !== undefined &&
    types !== null &&
    typeof types !== "string" &&
    typeof types !== "object"
  ) {
    throw new PageIndexError(
      "types must be a name, a list of names or of { name, description, identifier_key }, or { name: description }.",
      "INVALID_INPUT",
    );
  }
  if (types) {
    // One name is one type: a string is not spread into its letters.
    const listed = typeof types === "string" ? [types] : types;
    if (!Array.isArray(listed)) {
      if (Object.keys(listed).some((key) => TYPE_FIELDS.includes(key))) {
        throw new PageIndexError(
          'types { name: ... } could be one type or types named "name", "description", "identifier_key" or "identifier": pass one type in a list, [{ name: ..., identifier_key: ... }], and a type with such a name as [{ name: "name", description: ... }].',
          "INVALID_INPUT",
        );
      }
      const option = Object.keys(listed).find((key) =>
        OPTION_NAMES.includes(key),
      );
      if (option) {
        throw new PageIndexError(
          `types has ${option}, an option of split(): pass options third, split(document, null, { ${option}: ... }), and a type of that name as [{ name: "${option}", description: ... }].`,
          "INVALID_INPUT",
        );
      }
    }
    const named = Array.isArray(listed)
      ? listed.map((t) => (typeof t === "string" ? { name: t } : t))
      : Object.entries(listed).map(([name, description]) =>
          description ? { name, description } : { name },
        );
    if (named.length > MAX_TYPES) {
      throw new PageIndexError(
        `types must name at most ${MAX_TYPES} types, not ${named.length}.`,
        "INVALID_INPUT",
      );
    }
    if (named.some((t) => typeof t?.name !== "string" || !t.name.trim())) {
      throw new PageIndexError(
        "Each type must have a name that is not empty.",
        "INVALID_INPUT",
      );
    }
    if (named.length) configuration.types = named;
  }
  if (rules) configuration.rules = rules;
  return configuration;
}
