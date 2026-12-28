import { PageIndexError, type PageIndexErrorCode } from "../errors.js";
import { outlineText, sleep, warnStoredAs } from "../internal.js";
import { REST_RETRY, type RetryPolicy, fetchWithRetry } from "../retry.js";
import type {
  BuildOutlineOptions,
  BuildOutlineResponse,
  ChatCompletionChunk,
  ChatCompletionsParams,
  ChatCompletionsResponse,
  ClassifyJob,
  Collection,
  CreateClassifyOptions,
  CreateCollectionOptions,
  CreateCollectionResponse,
  CreateExtractOptions,
  CreateFolderOptions,
  CreateFolderResponse,
  CreateOutlineOptions,
  CreateSplitOptions,
  DeleteClassifyResponse,
  DeleteCollectionResponse,
  DeleteDocumentResponse,
  DeleteExtractResponse,
  DeleteFolderResponse,
  DeleteOutlineResponse,
  DeleteSplitResponse,
  ExtractJob,
  GetDocumentMetadataResponse,
  GetOutlineOptions,
  GetOutlineResponse,
  GetOutlineTextResponse,
  GetTreeOptions,
  GetTreeResponse,
  JobSource,
  ListCollectionsResponse,
  ListDocumentsOptions,
  ListDocumentsResponse,
  ListExtractsOptions,
  ListExtractsResponse,
  ListFoldersOptions,
  ListFoldersResponse,
  OutlineJob,
  OutlineStructure,
  OutlineTier,
  PageImageOptions,
  SearchDocumentsOptions,
  SearchDocumentsResponse,
  SearchPagesOptions,
  SearchPagesResponse,
  SplitJob,
  SubmitDocumentOptions,
  SubmitDocumentResponse,
  WaitDocumentOptions,
  WaitOutlineOptions,
} from "./types.js";

const DEFAULT_DOCUMENT_TIMEOUT = 1_800_000;
const TIERS: OutlineTier[] = ["lite", "standard", "pro"];

/** REST_RETRY without 5xx: a delete sends that again itself, to add up its counts. */
const DELETE_RETRY: RetryPolicy = {
  ...REST_RETRY,
  statuses: (status) => status === 408 || status === 429,
};

export interface PageIndexApiConfig {
  apiUrl: string;
  apiKey: string;
  folderScope?: string;
}

export class PageIndexApi {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private folderScope?: string;

  constructor(config: PageIndexApiConfig) {
    this.baseUrl = config.apiUrl.replace(/\/$/, "");
    this.apiKey = config.apiKey;
    this.folderScope = config.folderScope;
  }

  /**
   * The folder uploads, listings and document searches default to from now
   * on, as `folderScope` is. Calls by ID and folder calls are not kept to it.
   */
  setFolderScope(scope: string | undefined): void {
    this.folderScope = scope;
  }

  async submitDocument(
    file: Blob | Buffer | ArrayBuffer,
    fileName: string,
    options?: SubmitDocumentOptions,
  ): Promise<SubmitDocumentResponse> {
    refuseEmptyIds("submitDocument", {
      folderId: options?.folderId,
      collectionId: options?.collectionId,
    });
    const formData = new FormData();
    const blob =
      file instanceof Blob
        ? file
        : new Blob([file], { type: "application/octet-stream" });
    formData.append("file", blob, fileName);
    if (options?.index === false) {
      formData.append("algorithm", "none");
    }
    if (options?.outlineStructure !== undefined) {
      formData.append("outline_structure", options.outlineStructure);
    }
    if (options?.tier !== undefined) {
      formData.append("tier", options.tier);
    }
    const folderId =
      options?.folderId ||
      (options?.collectionId ? undefined : this.folderScope);
    if (folderId) {
      formData.append("folder_id", folderId);
    }
    if (options?.collectionId) {
      formData.append("collection_id", options.collectionId);
    }
    if (options?.metadata !== undefined) {
      formData.append("metadata", JSON.stringify(options.metadata));
    }
    const result = await this.requestMultipart<SubmitDocumentResponse>(
      "/doc/",
      formData,
      options?.signal,
    );
    warnStoredAs(fileName, result.name);
    return result;
  }

  /**
   * Waits until a document's processing is done, and returns it as
   * `getDocument()` does. Rejects if the processing failed, or is not done
   * within `timeout` (it goes on in the cloud). Three poll failures in a row
   * reject too; a 401, 403 or 404 rejects at once.
   */
  async waitDocument(
    docId: string,
    options?: WaitDocumentOptions,
  ): Promise<GetDocumentMetadataResponse> {
    const timeout = options?.timeout ?? DEFAULT_DOCUMENT_TIMEOUT;
    const deadline = Date.now() + timeout;
    let interval = 2000;
    let pollFailures = 0;
    while (true) {
      let status: string | undefined;
      try {
        const doc = await this.getDocument(docId, options?.signal);
        pollFailures = 0;
        if (doc.status === "completed") return doc;
        status = doc.status;
      } catch (error) {
        if (options?.signal?.aborted) throw error;
        if (
          error instanceof PageIndexError &&
          [401, 403, 404].includes(error.statusCode ?? 0)
        ) {
          throw error;
        }
        pollFailures += 1;
        if (pollFailures >= 3) {
          throw new PageIndexError(
            `Could not poll document status (doc_id: ${docId}): ${(error as Error).message}. Processing continues in the cloud; poll getDocument() for status.`,
            error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
            undefined,
            error instanceof PageIndexError ? error.statusCode : undefined,
          );
        }
      }
      if (status === "failed") {
        throw new PageIndexError(
          `Document processing failed (doc_id: ${docId}).`,
          "INTERNAL_ERROR",
        );
      }
      if (Date.now() >= deadline) {
        throw new PageIndexError(
          `Timed out after ${Math.round(timeout / 1000)}s waiting for document processing (doc_id: ${docId}, last status: ${status}). Processing continues in the cloud; poll getDocument() for status.`,
          "INTERNAL_ERROR",
        );
      }
      await sleep(Math.min(interval, deadline - Date.now()), options?.signal);
      interval = Math.min(interval * 1.5, 15_000);
    }
  }

  /**
   * Starts building a document's outline. Without `outlineStructure`, a
   * document that has an index, an outline or a Flash tree, keeps it at no
   * charge, and one stored without one (`index: false`) gets a flat outline,
   * charged as an upload that builds it. With `outlineStructure`, starts building that outline
   * unless the document has it: `"flat"` lists the headings at one level, at $1 per 1,000 pages;
   * `"hierarchical"` nests them, each with its `level`, at $2, or $1 for a
   * document with a standard flat outline. A hierarchical outline serves as
   * the flat one. `tier` picks what finds the headings (see `OutlineTier`); an
   * outline serves one of its tier or a lower one. A build replaces the
   * document's outline and costs its price less what the document paid for
   * that outline when it serves in that one's place, as pro flat does for
   * standard flat ($2 per 1,000 pages), and its full price when not, as pro
   * flat over standard hierarchical ($3). `waitOutline()` waits for
   * the build: once `getOutline()`'s `index_status` is `"completed"`, its
   * `result` is the outline, and its `outline_structure` and `tier` tell
   * whether it is the one asked for, since a build that fails keeps the
   * outline the document had.
   */
  async buildOutline(
    docId: string,
    outlineStructure?: OutlineStructure,
    options?: BuildOutlineOptions,
  ): Promise<BuildOutlineResponse> {
    const path = `/doc/${encodeURIComponent(docId)}/index`;
    return outlineStructure || options?.tier
      ? this.requestJson<BuildOutlineResponse>("POST", path, {
          outline_structure: outlineStructure,
          tier: options?.tier,
        })
      : this.request<BuildOutlineResponse>(path, { method: "POST" });
  }

  /** @deprecated Use `buildOutline()`. */
  async buildOutlineIndex(docId: string): Promise<BuildOutlineResponse> {
    return this.buildOutline(docId);
  }

  /**
   * Reads a document's outline: `result` holds its page count and its
   * headings in reading order, or is `null` before it has an outline.
   * `outline_structure` tells which outline `result` is (`null` for a Flash
   * or v1 tree), and `index_status` whether a build is still going on.
   * `result.outline` is the outline as lines of text, about half the tokens,
   * to give an LLM; with `format: "json"`, the headings as a list.
   */
  async getOutline(
    docId: string,
    options: GetOutlineOptions & { format: "json" },
  ): Promise<GetOutlineResponse>;
  async getOutline(
    docId: string,
    options?: (GetOutlineOptions & { format?: "text" }) | AbortSignal,
  ): Promise<GetOutlineTextResponse>;
  async getOutline(
    docId: string,
    options?: GetOutlineOptions | AbortSignal,
  ): Promise<GetOutlineResponse | GetOutlineTextResponse>;
  async getOutline(
    docId: string,
    options?: GetOutlineOptions | AbortSignal,
  ): Promise<GetOutlineResponse | GetOutlineTextResponse> {
    const {
      format = "text",
      outlineStructure,
      signal,
    } = options instanceof AbortSignal ? { signal: options } : (options ?? {});
    const text =
      format !== "json" && !outlineStructure
        ? `&format=${encodeURIComponent(format)}`
        : "";
    const read = await this.request<GetOutlineResponse>(
      `/doc/${encodeURIComponent(docId)}/?type=outline${text}`,
      { signal },
    );
    if (!outlineStructure || !read.result) return read;
    if (
      outlineStructure === "hierarchical" &&
      read.outline_structure === "flat"
    ) {
      throw new PageIndexError(
        `Document '${docId}' has a flat outline. Build the hierarchical one with buildOutline(docId, "hierarchical").`,
        "INVALID_INPUT",
      );
    }
    const flat = outlineStructure === "flat";
    const outline = flat
      ? read.result.outline.map(({ title, page }) => ({ title, page }))
      : read.result.outline;
    return {
      ...read,
      outline_structure: outlineStructure,
      result: {
        ...read.result,
        outline: format === "text" ? outlineText(outline, flat) : outline,
      },
    } as GetOutlineResponse;
  }

  /**
   * Waits until a document's outline is built, and returns it as
   * `getOutline()` does. Rejects if the build failed (`index_status`
   * `"failed"`), if the document has no outline and none is being built
   * (`"skipped"`), if the outline is not the `outlineStructure` asked for (a
   * build that fails keeps the outline the document had; a hierarchical one
   * serves as the flat one) or below the `tier` asked for (standard, given
   * an `outlineStructure` and no `tier`), after three poll
   * failures in a row, at once on a 401, 403 or 404, or if it is not done
   * within `timeout` (it goes on in the cloud). Any other `index_status`, or
   * none, is polled again.
   */
  async waitOutline(
    docId: string,
    outlineStructure: OutlineStructure | undefined,
    options: WaitOutlineOptions & { format: "json" },
  ): Promise<GetOutlineResponse>;
  async waitOutline(
    docId: string,
    outlineStructure?: OutlineStructure,
    options?: WaitOutlineOptions & { format?: "text" },
  ): Promise<GetOutlineTextResponse>;
  async waitOutline(
    docId: string,
    outlineStructure?: OutlineStructure,
    options?: WaitOutlineOptions,
  ): Promise<GetOutlineResponse | GetOutlineTextResponse>;
  async waitOutline(
    docId: string,
    outlineStructure?: OutlineStructure,
    options?: WaitOutlineOptions,
  ): Promise<GetOutlineResponse | GetOutlineTextResponse> {
    const timeout = options?.timeout ?? DEFAULT_DOCUMENT_TIMEOUT;
    const deadline = Date.now() + timeout;
    const signal = options?.signal;
    let interval = 2000;
    let pollFailures = 0;
    while (true) {
      let read: GetOutlineResponse | GetOutlineTextResponse | undefined;
      try {
        read =
          options?.format === "json"
            ? await this.getOutline(docId, { format: "json", signal })
            : await this.getOutline(docId, { signal });
        pollFailures = 0;
      } catch (error) {
        if (options?.signal?.aborted) throw error;
        if (
          error instanceof PageIndexError &&
          [401, 403, 404].includes(error.statusCode ?? 0)
        ) {
          throw error;
        }
        pollFailures += 1;
        if (pollFailures >= 3) {
          throw new PageIndexError(
            `Could not poll the outline status (doc_id: ${docId}): ${(error as Error).message}. It goes on being built in the cloud; read getOutline() for its status.`,
            error instanceof PageIndexError ? error.code : "INTERNAL_ERROR",
            undefined,
            error instanceof PageIndexError ? error.statusCode : undefined,
          );
        }
      }
      const status = read?.index_status;
      if (read && status === "completed") {
        const built = read.outline_structure;
        if (
          outlineStructure &&
          built !== outlineStructure &&
          built !== "hierarchical"
        ) {
          throw new PageIndexError(
            `The document's outline is ${built ?? "not a flat or hierarchical one"}, not ${outlineStructure} (doc_id: ${docId}). A build of the ${outlineStructure} outline failed and kept the outline the document had, or none was started: buildOutline() starts one.`,
            "INTERNAL_ERROR",
          );
        }
        const tier =
          options?.tier ?? (outlineStructure ? "standard" : undefined);
        if (
          tier &&
          (!read.tier || TIERS.indexOf(read.tier) < TIERS.indexOf(tier))
        ) {
          throw new PageIndexError(
            `The document's outline is of tier ${read.tier ?? "none"}, not ${tier} (doc_id: ${docId}). A build of the ${tier} outline failed and kept the outline the document had, or none was started: buildOutline() starts one.`,
            "INTERNAL_ERROR",
          );
        }
        return read;
      }
      if (status === "failed") {
        throw new PageIndexError(
          `The outline could not be built (doc_id: ${docId}, index_status: failed).`,
          "INTERNAL_ERROR",
        );
      }
      if (status === "skipped") {
        throw new PageIndexError(
          `The document has no outline and none is being built (doc_id: ${docId}); buildOutline() builds one.`,
          "INTERNAL_ERROR",
        );
      }
      if (Date.now() >= deadline) {
        throw new PageIndexError(
          `Timed out after ${Math.round(timeout / 1000)}s waiting for the outline (doc_id: ${docId}, index_status: ${status}). It goes on being built in the cloud; read getOutline() for its status.`,
          "INTERNAL_ERROR",
        );
      }
      await sleep(Math.min(interval, deadline - Date.now()), options?.signal);
      interval = Math.min(interval * 1.5, 15_000);
    }
  }

  async getDocument(
    docId: string,
    signal?: AbortSignal,
  ): Promise<GetDocumentMetadataResponse> {
    return this.request<GetDocumentMetadataResponse>(
      `/doc/${encodeURIComponent(docId)}/metadata`,
      { signal },
    );
  }

  async getTree(
    docId: string,
    options?: GetTreeOptions,
  ): Promise<GetTreeResponse> {
    const params = new URLSearchParams({ type: "tree" });
    if (options?.nodeSummary) {
      params.set("summary", "true");
    }
    return this.request<GetTreeResponse>(
      `/doc/${encodeURIComponent(docId)}/?${params.toString()}`,
    );
  }

  async listDocuments(
    options?: ListDocumentsOptions,
  ): Promise<ListDocumentsResponse> {
    refuseEmptyIds("listDocuments", {
      folderId: options?.folderId,
      collectionId: options?.collectionId,
    });
    const params = new URLSearchParams();
    if (options?.limit !== undefined) {
      params.set("limit", String(options.limit));
    }
    if (options?.offset !== undefined) {
      params.set("offset", String(options.offset));
    }
    const folderId =
      options?.folderId ||
      (options?.collectionId ? undefined : this.folderScope);
    if (folderId) {
      params.set("folder_id", folderId);
    }
    if (options?.collectionId) {
      params.set("collection_id", options.collectionId);
    }
    if (options?.metadataFilter !== undefined) {
      params.set("metadata_filter", JSON.stringify(options.metadataFilter));
    }
    const qs = params.toString();
    return this.request<ListDocumentsResponse>(`/docs${qs ? `?${qs}` : ""}`);
  }

  /**
   * Deletes a document. One still queued or processing is refused with
   * HTTP 409: delete it once it has finished.
   */
  async deleteDocument(docId: string): Promise<DeleteDocumentResponse> {
    return this.request<DeleteDocumentResponse>(
      `/doc/${encodeURIComponent(docId)}/`,
      { method: "DELETE" },
    );
  }

  /**
   * A short-lived URL to one page, 1-based, rendered as a JPEG: fetch it, or
   * pass it to a vision model that takes image URLs. A page past the
   * document's end is refused with HTTP 422. If the server renders the page
   * but cannot sign its URL, the call rejects with `SERVICE_UNAVAILABLE`:
   * call it again.
   */
  async pageImageUrl(
    docId: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = await this.pageImageRequest(
      `${encodeURIComponent(docId)}/images?start=${page}&end=${page}`,
      signal,
    );
    const { images } = await this.handleResponse<{
      images: { page: number; url: string | null }[];
    }>(response);
    const url = images.find((image) => image.page === page)?.url;
    // The server gives a page no URL when signing it failed, which is transient.
    if (!url) {
      throw new PageIndexError(
        `No URL was given for page ${page} of document ${docId}. Call pageImageUrl() again.`,
        "SERVICE_UNAVAILABLE",
      );
    }
    return url;
  }

  /** @deprecated Use `pageImageUrl()`. */
  async getPageImage(
    docId: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.pageImageUrl(docId, page, signal);
  }

  /**
   * One page, 1-based, as JPEG bytes: the image itself, where
   * `pageImageUrl()` gives a link to it. With `box`, only that part of the
   * page, drawn sharper, to read small print. A page past the document's
   * end, or a box the cloud cannot read, is refused with HTTP 422; a page
   * whose URL the server could not sign with `SERVICE_UNAVAILABLE`, as
   * `pageImageUrl()` does. An `AbortSignal` may be passed in place of the
   * options, as before.
   */
  async pageImage(
    docId: string,
    page: number,
    options?: PageImageOptions | AbortSignal,
  ): Promise<Uint8Array> {
    const { box, signal } =
      options instanceof AbortSignal ? { signal: options } : (options ?? {});
    const corners =
      box === undefined || Array.isArray(box)
        ? box
        : [box.x0, box.y0, box.x1, box.y1];
    const response =
      corners === undefined
        ? // a presigned URL: the API key stays off it
          await fetchWithRetry(await this.pageImageUrl(docId, page, signal), {
            signal,
          })
        : await this.pageImageRequest(
            `${encodeURIComponent(docId)}/images/region?${new URLSearchParams({ page: String(page), box: corners.join(",") })}`,
            signal,
          );
    if (!response.ok) await this.handleResponse(response);
    return new Uint8Array(await response.arrayBuffer());
  }

  async createFolder(
    options: CreateFolderOptions,
  ): Promise<CreateFolderResponse> {
    const payload: Record<string, string> = { name: options.name };
    if (options.description !== undefined) {
      payload.description = options.description;
    }
    if (options.parentFolderId !== undefined) {
      payload.parent_folder_id = options.parentFolderId;
    }
    return this.request<CreateFolderResponse>("/folder/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  async listFolders(
    options?: ListFoldersOptions,
  ): Promise<ListFoldersResponse> {
    const params = new URLSearchParams();
    if (options?.parentFolderId !== undefined) {
      params.set("parent_folder_id", options.parentFolderId);
    }
    const qs = params.toString();
    return this.request<ListFoldersResponse>(`/folders/${qs ? `?${qs}` : ""}`);
  }

  /** Deletes a folder, with every document and subfolder in it. */
  async deleteFolder(folderId: string): Promise<DeleteFolderResponse> {
    return this.deleteCounted<DeleteFolderResponse>(
      `/folder/${encodeURIComponent(folderId)}/`,
      ["deleted_documents", "deleted_folders"],
    );
  }

  async listCollections(): Promise<ListCollectionsResponse> {
    return this.request<ListCollectionsResponse>("/collections/");
  }

  /** One collection, as `listCollections()` gives it; `NOT_FOUND` (404) if there is none. */
  async getCollection(collectionId: string): Promise<Collection> {
    const { collections } = await this.listCollections();
    const found = collections.find((c) => c.id === collectionId);
    if (found) return found;
    throw new PageIndexError(
      `Collection not found: ${collectionId}`,
      "NOT_FOUND",
      undefined,
      404,
    );
  }

  /**
   * A collection's ID by its name, in any case and with outer spaces ignored
   * on both sides; `NOT_FOUND` (404) if none has it.
   */
  async getCollectionId(name: string): Promise<string> {
    const { collections } = await this.listCollections();
    const wanted = name.trim().toLowerCase();
    const found = collections.find(
      (c) => c.name.trim().toLowerCase() === wanted,
    );
    if (found) return found.id;
    throw new PageIndexError(
      `No collection named '${name}' found.`,
      "NOT_FOUND",
      undefined,
      404,
    );
  }

  async createCollection(
    options: CreateCollectionOptions,
  ): Promise<CreateCollectionResponse> {
    return this.requestJson<CreateCollectionResponse>("POST", "/collection/", {
      name: options.name,
      description: options.description,
    });
  }

  /**
   * Deletes a collection and every document in it. A document still queued
   * or processing stays, with the collection, while the rest is deleted, and
   * the call is refused with HTTP 409: call again once it has finished.
   */
  async deleteCollection(
    collectionId: string,
  ): Promise<DeleteCollectionResponse> {
    return this.deleteCounted<DeleteCollectionResponse>(
      `/collection/${encodeURIComponent(collectionId)}/`,
      ["deleted_documents"],
    );
  }

  /**
   * Judges each page of one document on how likely it helps answer each
   * question. Every page searched is charged. A document still processing is
   * refused with HTTP 409.
   */
  async searchPages(
    docId: string,
    options: SearchPagesOptions,
  ): Promise<SearchPagesResponse> {
    return this.requestJson<SearchPagesResponse>(
      "POST",
      `/doc/${encodeURIComponent(docId)}/page-search/`,
      {
        questions: options.questions,
        top_k: options.topK,
        include_text: options.includeText ?? false,
        start_page: options.startPage,
        end_page: options.endPage,
      },
      options.signal,
    );
  }

  /**
   * Judges each document in scope on how likely it holds what answers each
   * question. Every document judged is charged. Without `documentIds`, every
   * document in scope, up to 1,000; more is refused with HTTP 400.
   */
  async searchDocuments(
    options: SearchDocumentsOptions,
  ): Promise<SearchDocumentsResponse> {
    refuseEmptyIds("searchDocuments", {
      folderId: options.folderId,
      collectionId: options.collectionId,
    });
    return this.requestJson<SearchDocumentsResponse>(
      "POST",
      "/docs/search/",
      {
        questions: options.questions,
        document_ids: options.documentIds,
        collection_id: options.collectionId || undefined,
        folder_id:
          options.folderId ||
          (options.documentIds == null && !options.collectionId
            ? this.folderScope
            : undefined),
        recursive: options.recursive ?? false,
        metadata_filter: options.metadataFilter,
        top_k: options.topK,
      },
      options.signal,
    );
  }

  /**
   * Starts an extract job on an uploaded document (`docId`), or on a PDF sent
   * with it (`file`), read for the job alone and deleted 48 hours after it
   * ends. The job is deleted 7 days after it ends, unless `persistResults`
   * keeps it. A document still processing is refused with HTTP 409.
   */
  async createExtract<T = unknown>(
    options: CreateExtractOptions,
  ): Promise<ExtractJob<T>> {
    return this.request<ExtractJob<T>>("/extract/", {
      method: "POST",
      body: jobForm("createExtract", options, {
        configuration: JSON.stringify(options.configuration),
      }),
      signal: options.signal,
    });
  }

  /** An extract job, with its result once it is completed. */
  async getExtract<T = unknown>(
    jobId: string,
    signal?: AbortSignal,
  ): Promise<ExtractJob<T>> {
    return this.request<ExtractJob<T>>(
      `/extract/${encodeURIComponent(jobId)}/`,
      { signal },
    );
  }

  /** Your extract jobs, newest first, without their results. */
  async listExtracts(
    options?: ListExtractsOptions,
  ): Promise<ListExtractsResponse> {
    const params = new URLSearchParams({
      limit: String(options?.limit ?? 20),
    });
    if (options?.after !== undefined) {
      params.set("after", options.after);
    }
    return this.request<ListExtractsResponse>(
      `/extracts/?${params.toString()}`,
    );
  }

  /**
   * Stops a pending or running extract job; nothing is charged. A job that
   * has already ended is refused with HTTP 409.
   */
  async cancelExtract(jobId: string): Promise<ExtractJob> {
    return this.request<ExtractJob>(
      `/extract/${encodeURIComponent(jobId)}/cancel/`,
      { method: "POST" },
    );
  }

  /**
   * Deletes an extract job, its result and a PDF sent with it. A document it
   * read stays.
   */
  async deleteExtract(jobId: string): Promise<DeleteExtractResponse> {
    return this.request<DeleteExtractResponse>(
      `/extract/${encodeURIComponent(jobId)}/`,
      { method: "DELETE" },
    );
  }

  /**
   * Starts a classify job on an uploaded document (`docId`), or on a PDF sent
   * with it (`file`), read for the job alone and deleted 48 hours after it
   * ends. The job is deleted 7 days after it ends, unless `persistResults`
   * keeps it. A document still processing is refused with HTTP 409.
   */
  async createClassify(options: CreateClassifyOptions): Promise<ClassifyJob> {
    return this.request<ClassifyJob>("/classify/", {
      method: "POST",
      body: jobForm("createClassify", options, {
        configuration: JSON.stringify(options.configuration),
      }),
      signal: options.signal,
    });
  }

  /** A classify job, with its result once it is completed. */
  async getClassify(jobId: string, signal?: AbortSignal): Promise<ClassifyJob> {
    return this.request<ClassifyJob>(
      `/classify/${encodeURIComponent(jobId)}/`,
      { signal },
    );
  }

  /**
   * Deletes a classify job that has ended, its result and a PDF sent with it.
   * One still pending or running is refused with HTTP 409.
   */
  async deleteClassify(jobId: string): Promise<DeleteClassifyResponse> {
    return this.request<DeleteClassifyResponse>(
      `/classify/${encodeURIComponent(jobId)}/`,
      { method: "DELETE" },
    );
  }

  /**
   * Starts a split job on an uploaded document (`docId`), or on a PDF sent
   * with it (`file`), read for the job alone and deleted 48 hours after it
   * ends. The job is deleted 7 days after it ends, unless `persistResults`
   * keeps it. A document still processing is refused with HTTP 409.
   */
  async createSplit(options: CreateSplitOptions): Promise<SplitJob> {
    return this.request<SplitJob>("/split/", {
      method: "POST",
      body: jobForm("createSplit", options, {
        configuration: JSON.stringify(options.configuration),
      }),
      signal: options.signal,
    });
  }

  /** A split job, with its documents once it is completed. */
  async getSplit(jobId: string, signal?: AbortSignal): Promise<SplitJob> {
    return this.request<SplitJob>(`/split/${encodeURIComponent(jobId)}/`, {
      signal,
    });
  }

  /**
   * Deletes a split job that has ended, its result and a PDF sent with it.
   * One still pending or running is refused with HTTP 409.
   */
  async deleteSplit(jobId: string): Promise<DeleteSplitResponse> {
    return this.request<DeleteSplitResponse>(
      `/split/${encodeURIComponent(jobId)}/`,
      { method: "DELETE" },
    );
  }

  /**
   * Starts an outline job on an uploaded document (`docId`), or on a PDF sent
   * with it (`file`), which is not kept as a document. The PDF is deleted 48
   * hours after the job ends, and the job, with its outline, 7 days after,
   * unless `persistResults` keeps it; a job that fails is free. A document
   * still processing is refused with HTTP 409.
   */
  async createOutline(options: CreateOutlineOptions): Promise<OutlineJob> {
    return this.request<OutlineJob>("/outline/", {
      method: "POST",
      body: jobForm("createOutline", options, {
        outline_structure: options.outlineStructure,
        tier: options.tier,
        cache: options.cache === false ? "false" : undefined,
      }),
      signal: options.signal,
    });
  }

  /**
   * An outline job, with its outline once it is completed: as lines of text,
   * as `getOutline()` gives them, or with `format: "json"` as a list.
   */
  async getOutlineJob(
    jobId: string,
    options: { format: "json"; signal?: AbortSignal },
  ): Promise<OutlineJob>;
  async getOutlineJob(
    jobId: string,
    options?: { format?: "text"; signal?: AbortSignal },
  ): Promise<OutlineJob<string>>;
  async getOutlineJob(
    jobId: string,
    options?: { format?: "json" | "text"; signal?: AbortSignal },
  ): Promise<OutlineJob | OutlineJob<string>>;
  async getOutlineJob(
    jobId: string,
    options?: { format?: "json" | "text"; signal?: AbortSignal },
  ): Promise<OutlineJob | OutlineJob<string>> {
    const text = options?.format === "json" ? "" : "?format=text";
    return this.request<OutlineJob>(
      `/outline/${encodeURIComponent(jobId)}/${text}`,
      { signal: options?.signal },
    );
  }

  /**
   * Deletes an outline job that has ended, its outline and a PDF sent with it.
   * One still pending or running is refused with HTTP 409.
   */
  async deleteOutlineJob(jobId: string): Promise<DeleteOutlineResponse> {
    return this.request<DeleteOutlineResponse>(
      `/outline/${encodeURIComponent(jobId)}/`,
      { method: "DELETE" },
    );
  }

  async chatCompletions(
    params: ChatCompletionsParams & { stream: true },
  ): Promise<AsyncIterable<ChatCompletionChunk>>;
  async chatCompletions(
    params: ChatCompletionsParams & { stream?: false },
  ): Promise<ChatCompletionsResponse>;
  async chatCompletions(
    params: ChatCompletionsParams,
  ): Promise<ChatCompletionsResponse | AsyncIterable<ChatCompletionChunk>> {
    if (params.stream) {
      return this.requestStream("/chat/completions", params);
    }
    return this.request<ChatCompletionsResponse>("/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }

  private async pageImageRequest(path: string, signal?: AbortSignal) {
    const init = { headers: { api_key: this.apiKey }, signal };
    const response = await fetchWithRetry(`${this.baseUrl}/doc/${path}`, init);
    if (response.status === 404) {
      // Older servers lack the route. A missing document has its own detail.
      const body = (await response
        .clone()
        .json()
        .catch(() => null)) as { detail?: string } | null;
      if (body?.detail === "Not Found") {
        return fetchWithRetry(`${this.baseUrl}/doc/s3/${path}`, init);
      }
    }
    return response;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetchWithRetry(url, {
      ...init,
      headers: {
        api_key: this.apiKey,
        ...init?.headers,
      },
    });
    return this.handleResponse<T>(response);
  }

  /**
   * A DELETE that a server error may cut short, part done: the server asks
   * for it again, so it is sent again here, its counts added up over the tries.
   */
  private async deleteCounted<T>(path: string, counted: string[]): Promise<T> {
    const done: Record<string, number> = Object.fromEntries(
      counted.map((key) => [key, 0]),
    );
    for (let attempt = 0; ; attempt++) {
      const response = await fetchWithRetry(
        `${this.baseUrl}${path}`,
        { method: "DELETE", headers: { api_key: this.apiKey } },
        DELETE_RETRY,
      );
      const body = (await response
        .clone()
        .json()
        .catch(() => ({}))) as Record<string, unknown>;
      const counts = response.ok ? body : body?.detail;
      if (counts && typeof counts === "object") {
        for (const key of counted) {
          const n = (counts as Record<string, unknown>)[key];
          if (typeof n === "number") done[key] = (done[key] ?? 0) + n;
        }
      }
      if (response.ok) return { ...body, ...done } as T;
      if (response.status < 500 || attempt === REST_RETRY.retries) {
        try {
          await this.handleResponse(response);
        } catch (error) {
          if (attempt > 0 && error instanceof PageIndexError) {
            error.message = `${error.message.replace(/\.?$/, ".")} Over ${attempt + 1} tries: ${JSON.stringify(done)}.`;
          }
          throw error;
        }
      }
      await response.body?.cancel().catch(() => {});
      await sleep(REST_RETRY.delay(attempt, response));
    }
  }

  /** A JSON request; fields set to `undefined` are left out. */
  private requestJson<T>(
    method: string,
    path: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.request<T>(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
  }

  private async requestMultipart<T>(
    path: string,
    formData: FormData,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetchWithRetry(url, {
      method: "POST",
      headers: { api_key: this.apiKey },
      body: formData,
      signal,
    });
    return this.handleResponse<T>(response);
  }

  private async requestStream(
    path: string,
    params: ChatCompletionsParams,
  ): Promise<AsyncIterable<ChatCompletionChunk>> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetchWithRetry(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        api_key: this.apiKey,
      },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      await this.handleResponse(response);
    }

    if (!response.body) {
      throw new PageIndexError(
        "Response body is empty",
        "INTERNAL_ERROR",
        undefined,
        response.status,
      );
    }

    return this.parseSSEStream(response.body);
  }

  private async *parseSSEStream(
    body: ReadableStream<Uint8Array>,
  ): AsyncIterable<ChatCompletionChunk> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;
          const data = trimmed.slice(6);
          if (data === "[DONE]") return;
          const chunk = JSON.parse(data);
          // A failure part-way comes as { error }, with no [DONE].
          if (chunk.error) {
            throw new PageIndexError(
              messageOf(chunk.error) ?? "The streamed answer failed.",
              "INTERNAL_ERROR",
            );
          }
          // The usage and citations events have no choices.
          yield { choices: [], ...chunk } as ChatCompletionChunk;
        }
      }
    } finally {
      // Left early (break, throw): close the response, or the server goes on.
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  private async handleResponse<T>(response: Response): Promise<T> {
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      let message = `API request failed with status ${response.status}`;
      let errorCode: PageIndexErrorCode = this.mapStatusToErrorCode(
        response.status,
      );
      let details: Record<string, unknown> | undefined;

      try {
        const json = JSON.parse(text) as Record<string, unknown>;
        const said = messageOf(json.error) ?? messageOf(json.detail);
        if (said) message = said;
        if (response.status === 403) errorCode = forbiddenCode(json.error);
        if (json.errorCode && typeof json.errorCode === "string") {
          errorCode = json.errorCode as PageIndexErrorCode;
        }
        details = json;
      } catch {
        if (text) message = text;
      }

      throw new PageIndexError(message, errorCode, details, response.status);
    }

    return response.json() as Promise<T>;
  }

  private mapStatusToErrorCode(status: number) {
    switch (status) {
      case 401:
        return "UNAUTHORIZED" as const;
      case 402:
        return "USAGE_LIMIT_REACHED" as const;
      case 403:
        return "FORBIDDEN" as const;
      case 404:
        return "NOT_FOUND" as const;
      case 429:
        return "RATE_LIMITED" as const;
      case 503:
        return "SERVICE_UNAVAILABLE" as const;
      default:
        return "INTERNAL_ERROR" as const;
    }
  }
}

/**
 * A job's form: its `fields` that are set, `persist_results` when it is, and
 * what the job reads, a document (`doc_id`) or a PDF sent with it (`file`).
 */
function jobForm(
  method: string,
  options: JobSource & { persistResults?: boolean },
  fields: Record<string, string | undefined>,
): FormData {
  // null, which a caller without types may pass, is no docId or file either
  if ((options.docId == null) === (options.file == null)) {
    throw new PageIndexError(
      `${method} takes docId or file, not both or neither.`,
      "INVALID_INPUT",
    );
  }
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) formData.append(name, value);
  }
  if (options.persistResults === true) {
    formData.append("persist_results", "true");
  }
  if (options.docId != null) {
    formData.append("doc_id", options.docId);
  }
  if (options.file != null) {
    formData.append("file", options.file, options.fileName ?? "document.pdf");
  }
  return formData;
}

/** Rejects an empty ID: the API reads it as none given. */
function refuseEmptyIds(
  method: string,
  ids: Record<string, string | null | undefined>,
): void {
  for (const [name, value] of Object.entries(ids)) {
    if (value === "") {
      throw new PageIndexError(
        `${method}: ${name} is empty; pass an ID, or leave it out.`,
        "INVALID_INPUT",
      );
    }
  }
}

/** A message the API sent: a string, or an object's `message`. */
function messageOf(value: unknown): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (value && typeof value === "object") {
    const { message } = value as { message?: unknown };
    if (typeof message === "string" && message) return message;
  }
  return undefined;
}

/** The API's codes for a 403 that a plan or a subscription lifts. */
const PLAN_LIMITS = new Set([
  "page_limit_reached",
  "query_limit_reached",
  "thinking_limit_reached",
  "chat_page_limit_reached",
  "teamspace_page_limit_reached",
]);
const NO_SUBSCRIPTION = new Set([
  "subscription_required",
  "teamspace_no_subscription",
]);

/**
 * A 403 by the API's `error.code`: a plan's limit, no subscription, or
 * anything else (an invalid API key, a missing permission) as FORBIDDEN.
 */
function forbiddenCode(error: unknown) {
  const code =
    error && typeof error === "object"
      ? (error as { code?: unknown }).code
      : undefined;
  if (typeof code === "string" && PLAN_LIMITS.has(code)) {
    return "PLAN_REQUIRED" as const;
  }
  if (typeof code === "string" && NO_SUBSCRIPTION.has(code)) {
    return "SUBSCRIPTION_REQUIRED" as const;
  }
  return "FORBIDDEN" as const;
}
