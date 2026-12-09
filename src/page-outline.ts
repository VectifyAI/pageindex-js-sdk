import type {
  DeleteOutlineResponse,
  OutlineJob,
  OutlineStructure,
  OutlineTier,
} from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import { type FileInput, sleep } from "./internal.js";
import { startJob } from "./page-extract.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

const DEFAULT_TIMEOUT = 3_600_000;
const POLL_INTERVAL = 2000;

export interface PageOutlineOptions {
  /**
   * What finds the headings. `"lite"`, flat only, reads the PDF's text layer
   * with Flash and no model, at $0.50 per 1,000 pages; a scan, which has
   * none, fails. `"standard"` (the default), a model reading each page, at $1
   * flat and $2 hierarchical. `"pro"`, our most accurate model, at $3 flat and
   * $5 hierarchical. A job is charged once its outline is made; one that
   * fails is not.
   */
  tier?: OutlineTier;
  /**
   * `"flat"` (the default) lists the headings at one level; `"hierarchical"`
   * nests them, each with its `level`.
   */
  outlineStructure?: OutlineStructure;
  /**
   * `"text"` (the default) gives the headings as lines of text, about half
   * the tokens of the list, as `getOutline()` of `PageIndexApi` gives them;
   * `"json"` as a list. With `wait: false`, pass it to
   * `waitOutline()` or `getOutline()` too: a job that comes back completed
   * at once, with an outline made before, is in this format already.
   */
  format?: "json" | "text";
  /**
   * Resolve with the job once it is completed (default), up to `timeout`.
   * Rejects if it failed or is not done in time (it goes on running); read
   * such a job with `getOutline()`. Each rejects with
   * `INTERNAL_ERROR`, and `details.job` is the job as last read: its `status`
   * tells why.
   * `false` resolves with the job pending, or completed with an outline made
   * before.
   */
  wait?: boolean;
  /**
   * Milliseconds to wait, a document still processing included. Default:
   * 3,600,000 (1 hour).
   */
  timeout?: number;
  /** The name to send a file under. Default: the file's own name. */
  fileName?: string;
  /**
   * The same PDF sent again, or the same document, with the same `tier` and
   * `outlineStructure`, within 7 days of the job that made its outline, gets
   * that outline at once, free (default). `false` makes the outline again,
   * charged.
   */
  cache?: boolean;
  /**
   * `true` keeps the job, with its outline, until you delete it with
   * `deleteOutline()`, at no charge: read it any time with `getOutline()`.
   * Default: deleted 7 days after it ends. The PDF is deleted 48 hours after
   * the job ends either way.
   */
  persistResults?: boolean;
  signal?: AbortSignal;
}

export interface WaitOutlineJobOptions {
  format?: "json" | "text";
  /** Milliseconds to wait. Default: 3,600,000 (1 hour). */
  timeout?: number;
  signal?: AbortSignal;
}

/**
 * Page Outline: a PDF's outline, its headings in reading order, made
 * without keeping the PDF as a document.
 *
 * ```ts
 * const client = new PageOutlineClient(); // reads PAGEINDEX_API_KEY
 * const job = await client.outline({ path: "report.pdf" }, { tier: "pro" });
 * console.log(job.result?.outline);
 * ```
 *
 * The PDF is deleted 48 hours after the job ends, and the job, with its
 * outline, 7 days after, or kept until you delete it with `persistResults`;
 * `deleteOutline()` deletes both sooner. `outline()` takes the `doc_id` of
 * an uploaded document too.
 */
export class PageOutlineClient {
  readonly documents: PageIndexClient;

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(config, "PageOutlineClient");
  }

  /**
   * Outlines a PDF.
   *
   * @param document A file: it is sent with the job and deleted 48 hours
   *   after the job ends; it is not kept as a document. Or the `doc_id` of an
   *   uploaded document: one still processing is waited for first, and with
   *   `wait: false` rejects with HTTP 409. The outline is the job's; the
   *   document's own, which `getOutline()` of `PageIndexApi` reads, is not
   *   changed.
   * @returns The job; `doc_id` is `null` for a file sent. Once completed it
   *   has `result`, `{ pages, outline }`: the page count and the headings,
   *   one string, or with `format: "json"` a list, each
   *   `{ title, level, page }`, without `level` when flat; and `usage`,
   *   `{ pages, credits }`. Once failed, `error_message`.
   */
  outline(
    document: string | FileInput,
    options: PageOutlineOptions & { format: "json" },
  ): Promise<OutlineJob>;
  outline(
    document: string | FileInput,
    options?: PageOutlineOptions & { format?: "text" },
  ): Promise<OutlineJob<string>>;
  outline(
    document: string | FileInput,
    options?: PageOutlineOptions,
  ): Promise<OutlineJob | OutlineJob<string>>;
  async outline(
    document: string | FileInput,
    options: PageOutlineOptions = {},
  ): Promise<OutlineJob | OutlineJob<string>> {
    const api = this.documents.api;
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await startJob(api, document, options, deadline, (source) =>
      api.createOutline({
        ...source,
        outlineStructure: options.outlineStructure,
        tier: options.tier,
        cache: options.cache,
        persistResults: options.persistResults,
        signal: options.signal,
      }),
    );
    // An outline made before comes back with the job, completed and as JSON,
    // with wait: false too
    const current =
      job.status === "completed" && options.format !== "json"
        ? await this.read(job.id, options.format, options.signal)
        : job;
    if (options.wait === false) return current;
    return this.done(
      current,
      options.format,
      deadline,
      timeout,
      options.signal,
    );
  }

  /**
   * Waits for an outline job, and resolves with it once it is completed.
   * Rejects if it failed or is not done within `timeout` (it goes on
   * running).
   */
  waitOutline(
    jobId: string,
    options: WaitOutlineJobOptions & { format: "json" },
  ): Promise<OutlineJob>;
  waitOutline(
    jobId: string,
    options?: WaitOutlineJobOptions & { format?: "text" },
  ): Promise<OutlineJob<string>>;
  waitOutline(
    jobId: string,
    options?: WaitOutlineJobOptions,
  ): Promise<OutlineJob | OutlineJob<string>>;
  async waitOutline(
    jobId: string,
    options: WaitOutlineJobOptions = {},
  ): Promise<OutlineJob | OutlineJob<string>> {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const job = await this.read(jobId, options.format, options.signal);
    return this.done(job, options.format, deadline, timeout, options.signal);
  }

  /**
   * An outline job, with its outline once it is completed. A job is deleted
   * 7 days after it ends, unless it persists its results: then this rejects
   * with HTTP 404.
   */
  getOutline(jobId: string, options: { format: "json" }): Promise<OutlineJob>;
  getOutline(
    jobId: string,
    options?: { format?: "text" },
  ): Promise<OutlineJob<string>>;
  getOutline(
    jobId: string,
    options?: { format?: "json" | "text" },
  ): Promise<OutlineJob | OutlineJob<string>>;
  getOutline(
    jobId: string,
    options: { format?: "json" | "text" } = {},
  ): Promise<OutlineJob | OutlineJob<string>> {
    return this.read(jobId, options.format);
  }

  /**
   * Deletes an outline job that has ended, its outline and its PDF, before
   * they are deleted on their own; a job that persists its results goes only
   * this way. One still pending or running rejects with HTTP 409.
   */
  deleteOutline(jobId: string): Promise<DeleteOutlineResponse> {
    return this.documents.api.deleteOutlineJob(jobId);
  }

  private read(
    jobId: string,
    format: "json" | "text" | undefined,
    signal?: AbortSignal,
  ): Promise<OutlineJob | OutlineJob<string>> {
    const api = this.documents.api;
    return format === "json"
      ? api.getOutlineJob(jobId, { format: "json", signal })
      : api.getOutlineJob(jobId, { signal });
  }

  private async done(
    job: OutlineJob | OutlineJob<string>,
    format: "json" | "text" | undefined,
    deadline: number,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<OutlineJob | OutlineJob<string>> {
    let current = job;
    let pollFailures = 0;
    while (current.status === "pending" || current.status === "running") {
      if (Date.now() > deadline) {
        throw new PageIndexError(
          `Outline job ${current.id} is still ${current.status} after ${Math.round(timeout / 1000)}s. It goes on running in the cloud: read it with getOutline(jobId).`,
          "INTERNAL_ERROR",
          { job: current },
        );
      }
      await sleep(POLL_INTERVAL, signal);
      try {
        current = await this.read(current.id, format, signal);
        pollFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        const status =
          error instanceof PageIndexError ? error.statusCode : undefined;
        pollFailures += 1;
        if (pollFailures < 3 && ![401, 403, 404].includes(status ?? 0)) {
          continue;
        }
        throw new PageIndexError(
          `Could not read outline job ${current.id}: ${(error as Error).message}. It may still be running in the cloud: read it with getOutline(jobId).`,
          error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
          { job: current },
          status,
        );
      }
    }
    if (current.status !== "completed") {
      throw new PageIndexError(
        `Outline job ${current.id} ${current.status}${current.error_message ? `: ${current.error_message}` : "."}`,
        "INTERNAL_ERROR",
        { job: current },
      );
    }
    return current;
  }
}
