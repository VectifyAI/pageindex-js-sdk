import type { SplitConfiguration, SplitJob, SplitType } from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import { type FileInput, readFileInput, sleep } from "./internal.js";
import { collectionIdOf, storedDocumentOf } from "./page-extract.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

/** The collection that files given to `split()` are uploaded to by default. */
export const PAGE_SPLIT_COLLECTION = "Page Split";

const DEFAULT_TIMEOUT = 3_600_000;
const POLL_INTERVAL = 1000;
const TYPE_FIELDS = ["name", "description", "identifier_key", "identifier"];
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
   * such a job with `getSplit()`. `false` resolves with the job pending once
   * it starts.
   */
  wait?: boolean;
  /**
   * Milliseconds to wait, the file's upload and processing included.
   * Default: 3,600,000 (1 hour).
   */
  timeout?: number;
  /**
   * Where a file is uploaded: a collection's name (any case) or ID. A name
   * none of your collections has makes one. `null` stores the document outside
   * any collection. Default: `"Page Split"`.
   */
  collection?: string | null;
  /** The name to store a file under. Default: the file's own name. */
  fileName?: string;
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
 * A file is uploaded to the "Page Split" collection, with no outline index
 * built. The documents are the ones `PageIndexClient`, `PageSearchClient`,
 * `PageExtractClient` and `PageClassifyClient` see with the same key;
 * `client.documents` is that `PageIndexClient`.
 */
export class PageSplitClient {
  readonly documents: PageIndexClient;
  /** Collection IDs found or made, by the name or ID they were asked for. */
  private readonly collections = new Map<string, string>();

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(config, "PageSplitClient");
  }

  /**
   * Splits a PDF that bundles several documents into those documents. Every
   * page is read.
   *
   * @param document The `doc_id` of an uploaded document; one still
   *   processing is waited for first, and with `wait: false` rejects with HTTP
   *   409. Or a file: it is uploaded to `collection` with the job, with no
   *   outline index built, and kept as a document from then on. Only the split
   *   is charged, once the job completes; a job that fails is not charged, and
   *   leaves a file it uploaded as a failed document, with its name and file
   *   but no pages, until you delete it. Uploading the same file again uses the
   *   stored document; one still processing is waited for, and with
   *   `wait: false` rejects with HTTP 409 (`details.detail.doc_id` names it).
   * @param types The types to label the documents with: `{ name: description }`,
   *   a list of names or of `{ name, description, identifier_key }`, or one
   *   name. `identifier_key` says what tells two documents of that type apart:
   *   two with different identifiers are split. Without types the PDF is split
   *   and every document's type is `null`. 100 at most; the types and `rules`
   *   hold 50,000 characters, all told.
   * @returns The job. Once completed it has `documents`, in page order, each
   *   with its `start_page`, `end_page` and `type` (`null` for a document none
   *   of the types fits), and its `identifier` for a type with an
   *   `identifier_key` (left out when none is read).
   */
  async split(
    document: string | FileInput,
    types?: SplitTypes | null,
    options: PageSplitOptions = {},
  ): Promise<SplitJob> {
    const api = this.documents.api;
    const configuration = configurationOf(types, options.rules);
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const remaining = () => Math.max(0, deadline - Date.now());
    const finish = (job: SplitJob) =>
      options.wait === false
        ? job
        : this.done(job, deadline, timeout, options.signal);

    let docId: string;
    if (typeof document === "string") {
      if (document.toLowerCase().endsWith(".pdf")) {
        throw new PageIndexError(
          `"${document}" looks like a file name, not a doc_id: pass { path: "${document}" } to upload the file.`,
          "INVALID_INPUT",
        );
      }
      docId = document;
    } else {
      const file = await readFileInput(document, options.fileName);
      const collection =
        options.collection === undefined
          ? PAGE_SPLIT_COLLECTION
          : options.collection;
      for (let last = false; ; last = true) {
        const sent = await this.send(
          file,
          collection,
          configuration,
          options.signal,
        );
        if ("id" in sent) return finish(sent);
        // The file is stored already, and its document still processing.
        if (options.wait === false) throw sent.error;
        try {
          await api.waitDocument(sent.doc_id, {
            timeout: remaining(),
            signal: options.signal,
          });
          docId = sent.doc_id;
          break;
        } catch (error) {
          // It failed or was deleted meanwhile: the file is sent again.
          const again =
            !last &&
            (await this.failedOrDeleted(
              sent.doc_id,
              error,
              deadline,
              options.signal,
            ));
          if (!again) throw error;
        }
      }
    }

    let job: SplitJob;
    try {
      job = await api.createSplit({
        docId,
        configuration,
        signal: options.signal,
      });
    } catch (error) {
      const notReady =
        error instanceof PageIndexError && error.statusCode === 409;
      if (options.wait === false || !notReady) throw error;
      await api.waitDocument(docId, {
        timeout: remaining(),
        signal: options.signal,
      });
      job = await api.createSplit({
        docId,
        configuration,
        signal: options.signal,
      });
    }
    return finish(job);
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

  /** A split job, with its documents once it is completed. */
  getSplit(jobId: string): Promise<SplitJob> {
    return this.documents.api.getSplit(jobId);
  }

  /**
   * Sends a file with the job. A file stored already whose document is still
   * processing starts none: its document comes back, with the 409 that named it.
   */
  private async send(
    file: { blob: Blob; fileName: string },
    collection: string | null,
    configuration: SplitConfiguration,
    signal?: AbortSignal,
  ): Promise<SplitJob | { doc_id: string; error: PageIndexError }> {
    const api = this.documents.api;
    const create = async () =>
      api.createSplit({
        file: file.blob,
        fileName: file.fileName,
        collectionId: await collectionIdOf(api, this.collections, collection),
        configuration,
        signal,
      });
    try {
      try {
        return await create();
      } catch (error) {
        // The collection found earlier is gone: find or make it again.
        const gone =
          error instanceof PageIndexError &&
          error.statusCode === 404 &&
          collection !== null &&
          this.collections.delete(collection);
        if (!gone) throw error;
        return await create();
      }
    } catch (error) {
      const docId = storedDocumentOf(error);
      if (docId === undefined) throw error;
      return { doc_id: docId, error: error as PageIndexError };
    }
  }

  /**
   * Whether a stored document that could not be waited for failed or was
   * deleted meanwhile. Unsure (out of time, or its status unreadable) is no:
   * the caller then rethrows the error that waiting gave.
   */
  private async failedOrDeleted(
    docId: string,
    error: unknown,
    deadline: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (!(error instanceof PageIndexError) || signal?.aborted) return false;
    if (error.statusCode === 404) return true;
    if (Date.now() >= deadline) return false;
    try {
      const doc = await this.documents.api.getDocument(docId, signal);
      return doc.status === "failed";
    } catch {
      return false;
    }
  }

  private async done(
    job: SplitJob,
    deadline: number,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<SplitJob> {
    const api = this.documents.api;
    let current = job;
    while (current.status === "pending" || current.status === "running") {
      if (Date.now() > deadline) {
        throw new PageIndexError(
          `Split job ${current.id} is still ${current.status} after ${Math.round(timeout / 1000)}s. It goes on running in the cloud: read it with getSplit(jobId).`,
          undefined,
          { job: current },
        );
      }
      await sleep(POLL_INTERVAL, signal);
      try {
        current = await api.getSplit(current.id, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new PageIndexError(
          `Could not read split job ${current.id}: ${(error as Error).message}. It may still be running in the cloud: read it with getSplit(jobId).`,
          error instanceof PageIndexError ? error.code : undefined,
          { job: current },
          error instanceof PageIndexError ? error.statusCode : undefined,
        );
      }
    }
    if (current.status !== "completed") {
      throw new PageIndexError(
        `Split job ${current.id} ${current.status}${current.error_message ? `: ${current.error_message}` : "."}`,
        undefined,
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
