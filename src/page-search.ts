import type {
  DocumentFilter,
  DocumentTags,
  GetDocumentMetadataResponse,
  MatchedDocument,
  SearchDocumentsResponse,
  SearchPagesResponse,
  SearchedPage,
  SubmitDocumentResponse,
} from "./api/types.js";
import type { PageIndexClient } from "./client.js";
import { PageIndexError } from "./errors.js";
import {
  type FileInput,
  pageBoundsOf,
  readFileInput,
  renamed,
} from "./internal.js";
import { type ProductClientConfig, productClient } from "./product-client.js";

/** Documents whose pages are searched at once, across documents. */
const CONCURRENCY = 8;
const DEFAULT_MAX_DOCUMENTS = 3;
const DEFAULT_UPLOAD_TIMEOUT = 1_800_000;

export interface PageSearchUploadOptions {
  /** The name to store the file under. Default: the file's own name. */
  fileName?: string;
  /** The ID of the collection to store it in. */
  collectionId?: string;
  /**
   * The ID of the folder to store it in, in place of a collection: passing
   * `collectionId` too is refused with HTTP 400.
   */
  folderId?: string;
  /** @deprecated Use `collectionId`. */
  collection?: string;
  /** Your own tags for the document. */
  metadata?: DocumentTags;
  /**
   * Resolve once its pages can be searched (default), up to `timeout`, with
   * `status: "completed"`. Rejects if its processing failed or is not done in
   * time. `false` resolves at once.
   */
  wait?: boolean;
  /** Milliseconds to wait. Default: 1,800,000 (30 minutes). */
  timeout?: number;
  signal?: AbortSignal;
}

interface SearchOptionsBase {
  /**
   * List exactly this many pages of each document. Without it, each lists the
   * pages likely to help, possibly none, and the next most relevant as
   * `more_pages`.
   */
  topK?: number;
  /** Give each listed page's text. */
  includeText?: boolean;
  signal?: AbortSignal;
}

/** Search one document's pages. */
export interface SearchOneDocumentOptions extends SearchOptionsBase {
  /** The document's ID. A document still processing rejects with HTTP 409. */
  docId?: string;
  /**
   * Search these pages only: `"3-9"`, `[3, 9]` or `3`. `[30, null]` runs to
   * the last page, and `[null, 9]` from the first.
   */
  pages?: string | number | [number | null, number | null];
  /** @deprecated Use `docId`. */
  document?: string;
  /** @deprecated Use `pages`. */
  startPage?: number;
  /** @deprecated Use `pages`. */
  endPage?: number;
  collectionId?: undefined;
  folderId?: undefined;
  recursive?: undefined;
  filter?: undefined;
  maxDocuments?: undefined;
  documentTopK?: undefined;
  documents?: undefined;
  collection?: undefined;
  folder?: undefined;
}

/** Search across documents: the most relevant are found first. */
export interface SearchAcrossDocumentsOptions extends SearchOptionsBase {
  /** Search among these documents, by ID. */
  docId?: string[];
  /** Search among a collection's documents, by its ID. */
  collectionId?: string;
  /** Search among a folder's documents, by its ID; `"root"` is the library root. */
  folderId?: string;
  /** @deprecated Use `docId`. */
  documents?: string[];
  /** @deprecated Use `collectionId`. */
  collection?: string;
  /** @deprecated Use `folderId`. */
  folder?: string;
  pages?: undefined;
  document?: undefined;
  startPage?: undefined;
  endPage?: undefined;
  /** With `folderId`, the documents of its descendant folders too. */
  recursive?: boolean;
  /** Search among the documents whose metadata meets it, e.g. `{ year: { $gte: 2023 } }`. */
  filter?: DocumentFilter;
  /** The most documents a question's pages are searched in, 1 to 10. Default: 3. */
  maxDocuments?: number;
  /** Search exactly this many documents for each question, 1 to 10, in place of `maxDocuments`. */
  documentTopK?: number;
}

export type PageSearchOptions =
  | SearchOneDocumentOptions
  | SearchAcrossDocumentsOptions;

/** A document whose pages a search judged, with those pages. */
export interface PageSearchDocument {
  id: string;
  name: string | null;
  pageNum: number | null;
  folderId: string | null;
  collectionId: string | null;
  metadata: DocumentTags | null;
  /** How likely the document holds the answer, 0 to 1; `null` for the one named with one `docId`. */
  relevance: number | null;
  /** The pages that help answer the question, most relevant first. */
  pages: SearchedPage[];
  /** Without `topK`: the next most relevant pages. */
  more_pages?: SearchedPage[];
  /** Pages that could not be judged; not charged. */
  failed_pages: number[];
}

export interface PageSearchResult {
  id: string;
  /** One entry for each question, in the order asked. */
  results: Array<{ question: string; documents: PageSearchDocument[] }>;
  /** Documents that could not be judged or searched; not charged. */
  failed_documents: string[];
  /** Documents not ready yet; not searched. */
  processing_documents: string[];
  /** What the search cost, and what is left. */
  usage: {
    documents: number;
    billable_documents: number;
    pages: number;
    billable_pages: number;
    questions: number;
    credits: number;
    balance: number | null;
  };
  seconds: number;
}

export interface PageSearchDocumentsOptions {
  /**
   * Judge only these documents: one ID, or a list. Without it, every document
   * in scope, up to 1,000; more is refused with HTTP 400.
   */
  docId?: string | string[];
  /** A collection's ID. */
  collectionId?: string;
  /** A folder's ID; `"root"` is the library root. */
  folderId?: string;
  /** @deprecated Use `docId`. */
  documentIds?: string[];
  /** @deprecated Use `collectionId`. */
  collection?: string;
  /** @deprecated Use `folderId`. */
  folder?: string;
  /** With `folderId`, the documents of its descendant folders too. */
  recursive?: boolean;
  filter?: DocumentFilter;
  /**
   * List exactly this many documents for each question. Without it, each
   * lists the documents likely to help, possibly none, and the next most
   * relevant as `more_documents`.
   */
  topK?: number;
  signal?: AbortSignal;
}

/**
 * Page Search over your PageIndex cloud documents: the pages, and the
 * documents, that help answer a question.
 *
 * ```ts
 * const client = new PageSearchClient(); // reads PAGEINDEX_API_KEY
 * const doc = await client.upload({ path: "report.pdf" });
 * await client.search("What was revenue in 2024?", { docId: doc.doc_id });
 * ```
 *
 * `upload()` stores a document's pages and builds no outline. The
 * documents are the ones every other client sees with the same key;
 * `client.documents` is that `PageIndexClient`.
 */
export class PageSearchClient {
  readonly documents: PageIndexClient;

  constructor(config: ProductClientConfig = {}) {
    this.documents = productClient(
      config,
      "PageSearchClient",
      "PAGEINDEX_SEARCH_API_KEY",
    );
  }

  /** @deprecated Use `documents`. */
  get pageindex(): PageIndexClient {
    return this.documents;
  }

  /**
   * Uploads a PDF to search. Its pages are stored and no outline is
   * built, so the upload is charged less than one that builds it;
   * `client.documents.api.buildOutline()` builds one later. Uploading the
   * same file to the same place again returns the stored document. Once
   * it has waited, it resolves to the document as `waitDocument()` gives
   * it, with `doc_id`.
   */
  async upload(
    file: FileInput,
    options: PageSearchUploadOptions = {},
  ): Promise<SubmitDocumentResponse & Partial<GetDocumentMetadataResponse>> {
    const api = this.documents.api;
    const collectionId = renamed(
      "upload",
      "collectionId",
      options.collectionId,
      { collection: options.collection },
    );
    const { blob, fileName } = await readFileInput(file, options.fileName);
    const result = await api.submitDocument(blob, fileName, {
      collectionId,
      folderId: options.folderId,
      metadata: options.metadata,
      index: false,
      signal: options.signal,
    });
    if (options.wait === false) return result;
    const doc = await api.waitDocument(result.doc_id, {
      timeout: options.timeout ?? DEFAULT_UPLOAD_TIMEOUT,
      signal: options.signal,
    });
    return { ...result, ...doc };
  }

  /**
   * Asks up to 10 questions. For each, the pages that help answer it, under
   * the documents they are in.
   *
   * ```ts
   * client.search(questions, { docId });        // one document's pages
   * client.search(questions, { collectionId }); // across documents
   * client.search(questions);                   // across all of yours
   * ```
   *
   * Across documents, the most relevant documents for each question are found
   * first, as `searchDocuments()` finds them, and only their pages are
   * searched: the documents likely to answer, at most `maxDocuments`, or
   * exactly `documentTopK`. Every page searched is charged, and across
   * documents every document judged too.
   *
   * `document`, `documents`, `collection` and `folder` are the earlier names
   * of `docId` (one ID, a list), `collectionId` and `folderId`, and
   * `startPage` and `endPage` those of `pages`: they still work.
   */
  async search(
    questions: string | string[],
    options: PageSearchOptions = {},
  ): Promise<PageSearchResult> {
    const asked = typeof questions === "string" ? [questions] : [...questions];
    const docId = renamed<string | string[]>("search", "docId", options.docId, {
      document: options.document,
      documents: options.documents,
    });
    const collectionId = renamed(
      "search",
      "collectionId",
      options.collectionId,
      { collection: options.collection },
    );
    const folderId = renamed("search", "folderId", options.folderId, {
      folder: options.folder,
    });
    let pages = options.pages;
    if (options.startPage !== undefined || options.endPage !== undefined) {
      if (pages !== undefined) {
        throw invalid(
          "search takes pages once: startPage and endPage are its earlier names.",
        );
      }
      pages = [options.startPage ?? null, options.endPage ?? null];
    }
    const [first, last] =
      pages === undefined ? [null, null] : pageBoundsOf(pages);
    const across =
      Boolean(options.recursive) ||
      [
        collectionId,
        folderId,
        options.filter,
        options.maxDocuments,
        options.documentTopK,
      ].some((value) => value !== undefined);

    if (typeof docId === "string") {
      if (across) {
        throw invalid(
          "search takes one docId alone, or a list of them, collectionId, folderId, recursive, filter, maxDocuments and documentTopK.",
        );
      }
      return this.searchOneDocument(asked, docId, first, last, options);
    }
    if (pages !== undefined) {
      throw invalid("pages is for one document: pass its docId.");
    }
    if (
      options.maxDocuments !== undefined &&
      options.documentTopK !== undefined
    ) {
      throw invalid("Pass maxDocuments or documentTopK, not both.");
    }
    const most =
      options.documentTopK ?? options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS;
    if (!(most >= 1 && most <= 10)) {
      throw invalid("maxDocuments and documentTopK are from 1 to 10.");
    }
    return this.searchAcrossDocuments(
      asked,
      { docId, collectionId, folderId },
      options as SearchAcrossDocumentsOptions,
      most,
    );
  }

  /**
   * Asks up to 10 questions of your documents. For each, the documents likely
   * to hold the answer, most relevant first; `search()` then finds the pages.
   * Every document judged is charged.
   *
   * `documentIds`, `collection` and `folder` are the earlier names of
   * `docId`, `collectionId` and `folderId`: they still work.
   */
  async searchDocuments(
    questions: string | string[],
    options: PageSearchDocumentsOptions = {},
  ): Promise<SearchDocumentsResponse> {
    const docId = renamed<string | string[]>(
      "searchDocuments",
      "docId",
      options.docId,
      { documentIds: options.documentIds },
    );
    return this.documents.api.searchDocuments({
      questions: typeof questions === "string" ? [questions] : [...questions],
      documentIds: typeof docId === "string" ? [docId] : docId,
      collectionId: renamed(
        "searchDocuments",
        "collectionId",
        options.collectionId,
        { collection: options.collection },
      ),
      folderId: renamed("searchDocuments", "folderId", options.folderId, {
        folder: options.folder,
      }),
      recursive: options.recursive,
      metadataFilter: options.filter,
      topK: options.topK,
      signal: options.signal,
    });
  }

  private async searchOneDocument(
    questions: string[],
    docId: string,
    first: number | null,
    last: number | null,
    options: SearchOptionsBase,
  ): Promise<PageSearchResult> {
    const api = this.documents.api;
    const info = await api.getDocument(docId, options.signal);
    const entry = {
      id: info.id,
      name: info.name ?? null,
      pageNum: info.pageNum ?? null,
      folderId: info.folderId ?? null,
      collectionId: info.collectionId ?? null,
      metadata: info.metadata ?? null,
    };
    const found = await api.searchPages(docId, {
      questions,
      topK: options.topK,
      includeText: options.includeText,
      startPage: first ?? undefined,
      endPage: last ?? undefined,
      signal: options.signal,
    });
    return {
      id: found.id,
      results: found.results.map((item) => ({
        question: item.question,
        documents: [
          {
            ...entry,
            relevance: null,
            ...listed(item),
            failed_pages: found.failed_pages,
          },
        ],
      })),
      failed_documents: [],
      processing_documents: [],
      usage: { documents: 0, billable_documents: 0, ...found.usage },
      seconds: found.seconds,
    };
  }

  private async searchAcrossDocuments(
    questions: string[],
    scope: { docId?: string[]; collectionId?: string; folderId?: string },
    options: SearchAcrossDocumentsOptions,
    most: number,
  ): Promise<PageSearchResult> {
    const api = this.documents.api;
    const started = Date.now();
    const judged = await api.searchDocuments({
      questions,
      documentIds: scope.docId,
      collectionId: scope.collectionId,
      folderId: scope.folderId,
      recursive: options.recursive,
      metadataFilter: options.filter,
      topK: options.documentTopK,
      signal: options.signal,
    });
    const chosen = judged.results.map((item) => item.documents.slice(0, most));
    // Each document is searched once, for every question that chose it.
    const askedOf = new Map<string, number[]>();
    chosen.forEach((documents, k) => {
      for (const doc of documents) {
        askedOf.set(doc.id, [...(askedOf.get(doc.id) ?? []), k]);
      }
    });

    const docIds = [...askedOf.keys()];
    const searched = await mapWithConcurrency(docIds, CONCURRENCY, (docId) =>
      api
        .searchPages(docId, {
          questions: (askedOf.get(docId) ?? []).map((k) => questions[k] ?? ""),
          topK: options.topK,
          includeText: options.includeText,
          signal: options.signal,
        })
        .catch((error: unknown) => {
          // Out of credits, past the plan's limit or the account's rate limit,
          // the key refused, or a failure not understood (the network's)
          // part-way: never an answer with documents missing. Only the API's
          // answer for this document alone (not ready, gone, denied, down) is
          // this document's.
          if (
            !(error instanceof PageIndexError) ||
            [401, 402, 429].includes(error.statusCode ?? 0) ||
            error.code === "PLAN_REQUIRED" ||
            error.code === "SUBSCRIPTION_REQUIRED"
          ) {
            throw error;
          }
          return error;
        }),
    );
    const opened = new Map(docIds.map((docId, i) => [docId, searched[i]]));
    const done = searched.filter(
      (s): s is SearchPagesResponse => !(s instanceof PageIndexError),
    );
    const errors = searched.filter(
      (s): s is PageIndexError => s instanceof PageIndexError,
    );
    if (errors.length > 0 && done.length === 0) {
      throw errors[0];
    }

    const results = questions.map((question, k) => {
      const documents: PageSearchDocument[] = [];
      for (const doc of chosen[k] ?? []) {
        const found = opened.get(doc.id);
        if (!found || found instanceof PageIndexError) continue;
        const item = found.results[(askedOf.get(doc.id) ?? []).indexOf(k)];
        if (!item) continue;
        documents.push({
          ...(doc as MatchedDocument),
          ...listed(item),
          failed_pages: found.failed_pages,
        });
      }
      return { question, documents };
    });

    const charged = [judged.usage, ...done.map((s) => s.usage)];
    const balances = charged
      .map((u) => u.balance)
      .filter((b): b is number => b !== null && b !== undefined);
    return {
      id: judged.id,
      results,
      failed_documents: [
        ...judged.failed_documents,
        ...docIds.filter(
          (docId) => opened.get(docId) instanceof PageIndexError,
        ),
      ],
      processing_documents: judged.processing_documents,
      usage: {
        documents: judged.usage.documents,
        billable_documents: judged.usage.billable_documents,
        pages: sum(done.map((s) => s.usage.pages)),
        billable_pages: sum(done.map((s) => s.usage.billable_pages)),
        questions: questions.length,
        credits: round(sum(charged.map((u) => u.credits)), 6),
        balance: balances.length > 0 ? Math.min(...balances) : null,
      },
      seconds: round((Date.now() - started) / 1000, 2),
    };
  }
}

function listed(item: SearchPagesResponse["results"][number]): {
  pages: SearchedPage[];
  more_pages?: SearchedPage[];
} {
  return item.more_pages === undefined
    ? { pages: item.pages }
    : { pages: item.pages, more_pages: item.more_pages };
}

function invalid(message: string): PageIndexError {
  return new PageIndexError(message, "INVALID_INPUT");
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + (value ?? 0), 0);
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/**
 * `fn` over each item, at most `limit` at once, results in the items' order.
 * After one call rejects, no new call starts.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await fn(items[index] as T);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}
