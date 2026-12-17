import type { PageBox } from "../tools/zoom-page.js";

/** Your own tags for a document, keyed by name. */
export type DocumentTags = Record<string, string | number | boolean>;

export interface SubmitDocumentOptions {
  /** Defaults to the client's `folderScope` when no `collectionId` is given. */
  folderId?: string;
  /** The collection to store the document in, in place of a folder. */
  collectionId?: string;
  metadata?: DocumentTags;
  /**
   * `false` stores the document's pages and builds no outline: the upload is
   * charged less, and `buildOutline()` builds the outline later. Defaults to
   * `true`.
   */
  index?: boolean;
  /**
   * The outline the upload builds: `"flat"` lists the headings at one level;
   * `"hierarchical"` nests them, each with its `level`. Without it, or
   * `tier`, the upload builds a flat standard outline. A file that is stored
   * already gets the outline named, as `buildOutline()` gives it: named
   * `"flat"`, a stored Flash tree becomes a flat outline, charged.
   * `waitOutline()` waits until it is built. With `index: false` the upload
   * rejects with status 400, unless the collection it goes to builds outlines.
   */
  outlineStructure?: OutlineStructure;
  /** What finds the outline's headings: see `OutlineTier`. Default: `"standard"`. */
  tier?: OutlineTier;
  /** Aborts the upload. */
  signal?: AbortSignal;
}

export interface SubmitDocumentResponse {
  doc_id: string;
  /**
   * The stored name; a taken name gains a numeric suffix, and the upload
   * warns.
   */
  name?: string;
  /**
   * `"queued"`, or `"completed"` once `PageSearchClient.upload()` has waited
   * for the pages.
   */
  status?: string;
  /** The same file was stored already; this is that document. */
  duplicate?: boolean;
}

export interface GetDocumentMetadataResponse {
  id: string;
  name: string;
  description: string | null;
  status: string;
  createdAt: string;
  pageNum?: number;
  folderId?: string | null;
  collectionId?: string | null;
  metadata?: DocumentTags | null;
}

export interface WaitDocumentOptions {
  /** Milliseconds to wait. Default: 1,800,000 (30 minutes). */
  timeout?: number;
  signal?: AbortSignal;
}

export interface ListDocumentsOptions {
  limit?: number;
  offset?: number;
  /** Defaults to the client's `folderScope` when no `collectionId` is given. */
  folderId?: string;
  /** A collection's documents. */
  collectionId?: string;
  /** The documents whose metadata meets it, e.g. `{ year: { $gte: 2023 } }`. */
  metadataFilter?: DocumentFilter;
}

export interface DocumentItem {
  id: string;
  name: string;
  description: string | null;
  status: string;
  createdAt: string;
  pageNum?: number;
  folderId?: string | null;
  collectionId?: string | null;
  metadata?: DocumentTags | null;
}

export interface ListDocumentsResponse {
  documents: DocumentItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface PageImageOptions {
  /**
   * `[x0, y0, x1, y1]`, or `{ x0, y0, x1, y1 }` as `tools.zoomPage()` takes
   * it: only this part of the page, drawn sharper, as fractions of the page's
   * width and height from its top left, each from 0 to 1, with x0 < x1 and
   * y0 < y1.
   */
  box?: [x0: number, y0: number, x1: number, y1: number] | PageBox;
  signal?: AbortSignal;
}

export interface DeleteDocumentResponse {
  message: string;
}

export interface GetTreeOptions {
  nodeSummary?: boolean;
}

export interface TreeNode {
  title: string;
  node_id: string;
  page_index: number;
  text: string;
  summary?: string;
  nodes?: TreeNode[];
}

export interface GetTreeResponse {
  doc_id: string;
  status: string;
  retrieval_ready?: boolean;
  /** `"skipped"` for a document stored without an outline. */
  index_status?: string;
  result?: TreeNode[];
}

export interface BuildOutlineResponse {
  doc_id: string;
  index_status: "queued" | "processing" | "completed";
  /** What this request costs, in credits, charged once the outline is built. */
  usage?: { credits: number };
}

/** @deprecated Use `BuildOutlineResponse`. */
export type BuildOutlineIndexResponse = BuildOutlineResponse;

/** `"flat"` lists an outline's headings at one level; `"hierarchical"` nests them, each with its level. A hierarchical outline serves as the flat one. */
export type OutlineStructure = "flat" | "hierarchical";

/**
 * What finds an outline's headings. `"lite"`, flat only, reads the PDF's text
 * layer with Flash and no model, at $0.50 per 1,000 pages. `"standard"`, a
 * model reading each page, at $1 flat and $2 hierarchical. `"pro"`, our most
 * accurate model, at $3 flat and $5 hierarchical. An outline serves one of its
 * tier or a lower one. A build replaces the document's outline and costs its
 * price less what the document paid for that outline when it serves in that
 * one's place, as pro flat does for standard flat ($2 per 1,000 pages), and
 * its full price when not, as pro flat over standard hierarchical ($3).
 */
export type OutlineTier = "lite" | "standard" | "pro";

export interface BuildOutlineOptions {
  /** Default: `"standard"`. */
  tier?: OutlineTier;
}

export interface WaitOutlineOptions extends WaitDocumentOptions {
  /** Rejects unless the outline built is of this tier or a higher one. */
  tier?: OutlineTier;
  /** The outline's format, as in `getOutline()`: `"text"` (the default) or `"json"`. */
  format?: "json" | "text";
}

/** A heading of an outline, in reading order. `level` is 1 for a top heading; a flat outline has none. */
export interface OutlineHeading {
  title: string;
  level?: number;
  page: number;
}

export interface GetOutlineResponse {
  doc_id: string;
  status: string;
  retrieval_ready?: boolean;
  index_status?: string;
  /** The document's page count and its headings; `null` before it has an outline. */
  result?: { pages: number; outline: OutlineHeading[] } | null;
  /** Which outline `result` is; `null` for a Flash or v1 tree. After a failed build, the document keeps the outline it had. */
  outline_structure?: OutlineStructure | null;
  /** The outline's tier; `null` for a Flash or v1 tree. */
  tier?: OutlineTier | null;
}

export interface GetOutlineOptions {
  /**
   * `"text"` (the default) gives the headings as lines of text, about half
   * the tokens of the list, to give an LLM: a flat outline a line a page, as
   * `p.5 Our Markets|Data Center`, any other a line a heading, four spaces of
   * indent a level below 1 and its page after it, as `Our Company p.4`.
   * `"json"` gives them as a list.
   */
  format?: "json" | "text";
  /**
   * The outline to give, in place of the document's own: `"flat"` gives a
   * hierarchical outline without its levels; `"hierarchical"` rejects for a
   * document whose outline is flat (`buildOutline(docId, "hierarchical")`
   * builds it).
   */
  outlineStructure?: OutlineStructure;
  signal?: AbortSignal;
}

/** `getOutline()` in text, its default: `result.outline` is the outline as lines of text. */
export interface GetOutlineTextResponse
  extends Omit<GetOutlineResponse, "result"> {
  result?: { pages: number; outline: string } | null;
}

export interface ChatCompletionsParams {
  messages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }>;
  doc_id?: string | string[];
  model?: string;
  stream?: boolean;
  temperature?: number;
  enable_citations?: boolean;
  stream_metadata?: boolean;
}

export interface ChatCompletionsResponse {
  id: string;
  object?: string;
  created?: number;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface CreateFolderOptions {
  name: string;
  description?: string;
  parentFolderId?: string;
}

export interface FolderItem {
  id: string;
  name: string;
  description: string | null;
  parent_folder_id: string | null;
  created_at: string;
  updated_at: string;
  file_count: number;
  children_count: number;
}

export interface CreateFolderResponse {
  folder: FolderItem;
}

export interface ListFoldersOptions {
  /**
   * Use "root" for root-level folders only, a folder ID for subfolders, or omit for all folders.
   */
  parentFolderId?: string;
}

export interface ListFoldersResponse {
  folders: FolderItem[];
  total: number;
}

export interface ChatCompletionChunk {
  choices: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string;
    };
    finish_reason?: string | null;
  }>;
  block_metadata?: {
    type: string;
    tool_name?: string;
    [key: string]: unknown;
  };
  /** On the last events of an answer; their `choices` is empty or has no content. */
  usage?: ChatCompletionsResponse["usage"];
  /** With `enable_citations`, on an event of its own after the answer. */
  citations?: Array<Record<string, unknown>>;
}

export interface Collection {
  id: string;
  name: string;
  description: string | null;
  created_at?: string;
  document_count?: number;
}

export interface ListCollectionsResponse {
  collections: Collection[];
  total: number;
}

export interface CreateCollectionOptions {
  /** Unique among your collections. */
  name: string;
  description?: string;
}

export interface CreateCollectionResponse {
  collection: Collection;
}

export interface DeleteCollectionResponse {
  collection_id: string;
  deleted: true;
  /** Over every try, when a server error cut one short. */
  deleted_documents?: number;
}

export interface DeleteFolderResponse {
  folder_id: string;
  deleted: true;
  /** Over every try, when a server error cut one short; so is `deleted_folders`. */
  deleted_documents?: number;
  deleted_folders?: number;
  surviving_folders?: number;
}

/**
 * A filter over documents' metadata, e.g. `{ year: { $gte: 2023 } }`.
 */
export type DocumentFilter = Record<string, unknown>;

/** A page that page search judged. */
export interface SearchedPage {
  /** Numbered from 1. */
  page: number;
  /** How likely the page helps answer the question, 0 to 1. */
  relevance: number;
  /** `"image"`: the page is held as a picture (a scan, a chart). */
  read: "text" | "image";
  /** Present with `includeText`. */
  text?: string;
}

export interface SearchPagesOptions {
  /** 1 to 10 questions. */
  questions: string[];
  /**
   * List exactly this many pages for each question. Without it, the pages
   * likely to help, possibly none, and the next most relevant as `more_pages`.
   */
  topK?: number;
  includeText?: boolean;
  /** The first page to search, from 1. */
  startPage?: number;
  /** The last page to search, included. */
  endPage?: number;
  signal?: AbortSignal;
}

export interface SearchPagesResponse {
  id: string;
  doc_id: string;
  /** One entry for each question, in the order asked. */
  results: Array<{
    question: string;
    pages: SearchedPage[];
    more_pages?: SearchedPage[];
  }>;
  /** Pages that could not be judged; not charged. */
  failed_pages: number[];
  usage: {
    pages: number;
    questions: number;
    billable_pages: number;
    credits: number;
    balance: number | null;
  };
  seconds: number;
}

export interface SearchDocumentsOptions {
  /** 1 to 10 questions. */
  questions: string[];
  /** Judge only these documents. */
  documentIds?: string[];
  collectionId?: string;
  /** A folder ID; `"root"` is the library root. */
  folderId?: string;
  /** With `folderId`, the documents of its descendant folders too. */
  recursive?: boolean;
  metadataFilter?: DocumentFilter;
  /**
   * List exactly this many documents for each question. Without it, the
   * documents likely to help, possibly none, and the next most relevant as
   * `more_documents`.
   */
  topK?: number;
  signal?: AbortSignal;
}

/** A document that document search judged. */
export interface MatchedDocument {
  id: string;
  name: string;
  pageNum: number;
  folderId: string | null;
  collectionId: string | null;
  metadata: DocumentTags | null;
  /** How likely the document holds the answer, 0 to 1. */
  relevance: number;
}

export interface SearchDocumentsResponse {
  id: string;
  /** One entry for each question, in the order asked. */
  results: Array<{
    question: string;
    documents: MatchedDocument[];
    more_documents?: MatchedDocument[];
  }>;
  /** Documents that could not be judged; not charged. */
  failed_documents: string[];
  /** Documents not ready yet; not judged. */
  processing_documents: string[];
  usage: {
    documents: number;
    questions: number;
    billable_documents: number;
    credits: number;
    balance: number | null;
  };
  seconds: number;
}

export type ExtractTier = "standard" | "pro" | "max";

/** The version of Page Extract that runs a job. */
export type ExtractModel =
  | "page-extract-1"
  | "page-extract-2"
  | "page-extract-2-pro";

export interface ExtractConfiguration {
  /** A JSON Schema whose top is an object or an array. */
  data_schema: Record<string, unknown>;
  model?: ExtractModel;
  tier?: ExtractTier;
  cite_sources?: boolean | "page" | "box";
  confidence_scores?: boolean;
  /** E.g. `"3-9"`. */
  target_pages?: string;
  system_prompt?: string;
}

export type ExtractJobStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface ExtractJob<T = unknown> {
  id: string;
  status: ExtractJobStatus;
  /** `null` for a PDF sent with the job. */
  doc_id: string | null;
  configuration: ExtractConfiguration;
  /** Whether the job, with its result, is kept until it is deleted. */
  persist_results: boolean;
  created_at: string;
  updated_at: string;
  /** Present once completed: the JSON that fits the schema. */
  extract_result?: T;
  /**
   * Present once completed. With `cite_sources`, `field_metadata` gives the
   * page of each value by its JSON Pointer, as `{ "/rows/0/total": { page: 3 } }`;
   * with `"box"` also its `box`, as fractions of the page from its top left,
   * the form `pageImage()`'s `box` takes. With `confidence_scores`, each
   * value's `confidence`, from 0 to 1.
   */
  extract_metadata?: {
    field_metadata?: Record<
      string,
      {
        page?: number;
        box?: [x0: number, y0: number, x1: number, y1: number];
        confidence?: number;
      }
    >;
    [key: string]: unknown;
  };
  /** Present once completed. */
  usage?: { pages: number; credits: number };
  /** Present once failed. */
  error_message?: string;
}

/** What a job reads: `docId` or `file`, one of the two. */
export type JobSource =
  | {
      /** An uploaded document whose pages are ready. */
      docId: string;
      file?: never;
      fileName?: never;
    }
  | {
      /**
       * A PDF, read for the job alone and not kept as a document: it is
       * deleted 48 hours after the job ends.
       */
      file: Blob;
      fileName?: string;
      docId?: never;
    };

export type CreateExtractOptions = JobSource & {
  configuration: ExtractConfiguration;
  /**
   * `true` keeps the job, with its result, until it is deleted, at no
   * charge. Default: deleted 7 days after it ends.
   */
  persistResults?: boolean;
  signal?: AbortSignal;
};

export interface ListExtractsOptions {
  /** 1 to 100. Default: 20. */
  limit?: number;
  /** The previous page's `next`. */
  after?: string;
}

export interface ListExtractsResponse {
  /** Newest first, without their results. */
  jobs: ExtractJob[];
  /** The value to pass as `after` for the next page; `null` on the last page. */
  next: string | null;
}

export interface DeleteExtractResponse {
  id: string;
  deleted: true;
}

/**
 * An outline job: the outline of an uploaded document, or of a PDF sent with
 * it, which is not kept as a document. The PDF is deleted 48 hours after the
 * job ends, and the job, with its outline, 7 days after, unless it persists
 * its results. `Outline` is `string`, the outline as text, or
 * `OutlineHeading[]` with `format: "json"`.
 */
export interface OutlineJob<Outline = OutlineHeading[]> {
  id: string;
  status: "pending" | "running" | "completed" | "failed";
  /** `null` for a PDF sent with the job. */
  doc_id: string | null;
  outline_structure: OutlineStructure;
  tier: OutlineTier;
  /** Whether the job, with its outline, is kept until it is deleted. */
  persist_results: boolean;
  created_at: string;
  updated_at: string;
  finished_at?: string;
  /** Present once completed: the page count and the headings. */
  result?: { pages: number; outline: Outline };
  /** Present once completed. */
  usage?: { pages: number; credits: number };
  /** Present once failed. */
  error_message?: string;
}

export type CreateOutlineOptions = JobSource & {
  /** Default: `"flat"`. */
  outlineStructure?: OutlineStructure;
  /** Default: `"standard"`. */
  tier?: OutlineTier;
  /**
   * The same PDF sent again, or the same document, with the same `tier` and
   * `outlineStructure`, within 7 days of the job that made its outline, gets
   * that outline at once, free (default). `false` makes the outline again,
   * charged.
   */
  cache?: boolean;
  /**
   * `true` keeps the job, with its outline, until it is deleted, at no
   * charge. Default: deleted 7 days after it ends. The PDF is deleted 48
   * hours after the job ends either way.
   */
  persistResults?: boolean;
  signal?: AbortSignal;
};

export interface DeleteOutlineResponse {
  id: string;
  deleted: true;
}

export interface ClassifyType {
  name: string;
  /** What the type is, where its name alone may not be enough. */
  description?: string;
}

/**
 * `"document"`: one type for the document. `"page"`: a type for each page.
 */
export type ClassifyGranularity = "document" | "page";

export interface ClassifyConfiguration {
  /** 1 to 50; names and descriptions hold 8,000 characters, all told. */
  types: ClassifyType[];
  granularity?: ClassifyGranularity;
  /**
   * E.g. `"3-9"`. By default, `"document"` reads the first 5 pages and
   * `"page"` every page; a job's configuration names the pages it read.
   */
  target_pages?: string;
}

export type ClassifyJobStatus = "pending" | "running" | "completed" | "failed";

export interface ClassifiedPage {
  page: number;
  /** `null`: none of the types. */
  type: string | null;
  /** How sure the type is, 0 to 1. */
  confidence: number;
}

export interface ClassifyJob {
  id: string;
  status: ClassifyJobStatus;
  /** `null` for a PDF sent with the job. */
  doc_id: string | null;
  configuration: ClassifyConfiguration;
  /** Whether the job, with its result, is kept until it is deleted. */
  persist_results: boolean;
  created_at: string;
  updated_at: string;
  /** Present once completed, for `"document"`; `null`: none of the types. */
  type?: string | null;
  /** Present once completed, for `"document"`: how sure the type is, 0 to 1. */
  confidence?: number;
  /** Present once completed, for `"page"`. */
  pages?: ClassifiedPage[];
  /** Present once completed: pages that could not be read, and were not charged. */
  failed_pages?: number[];
  /** Present once completed. */
  usage?: { pages: number; credits: number };
  /** Present once failed. */
  error_message?: string;
  /** Present once completed or failed. */
  finished_at?: string;
}

export type CreateClassifyOptions = JobSource & {
  configuration: ClassifyConfiguration;
  /**
   * `true` keeps the job, with its result, until it is deleted, at no
   * charge. Default: deleted 7 days after it ends.
   */
  persistResults?: boolean;
  signal?: AbortSignal;
};

export interface DeleteClassifyResponse {
  id: string;
  deleted: true;
}

export interface SplitType {
  name: string;
  /** What the type is, where its name alone may not be enough. */
  description?: string;
  /**
   * What tells two documents of this type apart, e.g. `"the partner the K-1
   * is for"`: two with different identifiers are split, and each document
   * answers its `identifier`.
   */
  identifier_key?: string;
}

export interface SplitConfiguration {
  /**
   * Up to 100. Without types, every document's type is `null`. The types and
   * `rules` hold 50,000 characters, all told.
   */
  types?: SplitType[];
  /** How you want your documents split, in your words. */
  rules?: string;
}

export type SplitJobStatus = "pending" | "running" | "completed" | "failed";

export interface SplitDocument {
  start_page: number;
  end_page: number;
  /** `null`: none of the types fits it, or no types were given. */
  type: string | null;
  /** For a type with an `identifier_key`; left out when none is read. */
  identifier?: string;
}

export interface SplitJob {
  id: string;
  status: SplitJobStatus;
  /** `null` for a PDF sent with the job. */
  doc_id: string | null;
  configuration: SplitConfiguration;
  /** Whether the job, with its result, is kept until it is deleted. */
  persist_results: boolean;
  created_at: string;
  updated_at: string;
  /** Present once completed: every page, in page order. */
  documents?: SplitDocument[];
  /** Present once completed. */
  usage?: { pages: number; credits: number };
  /** Present once failed. */
  error_message?: string;
  /** Present once completed or failed. */
  finished_at?: string;
}

export type CreateSplitOptions = JobSource & {
  configuration: SplitConfiguration;
  /**
   * `true` keeps the job, with its result, until it is deleted, at no
   * charge. Default: deleted 7 days after it ends.
   */
  persistResults?: boolean;
  signal?: AbortSignal;
};

export interface DeleteSplitResponse {
  id: string;
  deleted: true;
}
