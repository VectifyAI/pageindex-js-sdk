/**
 * Flat per-document metadata, keyed by the fields the user's metadata schema
 * declares.
 */
export type DocumentMetadata = Record<string, string | number | boolean>;

export interface NextSteps {
  summary: string;
  options: string[];
  auto_retry?: string;
}

/** A document as the listing and keyword-search tools return it. */
export interface DocumentListItem {
  name: string;
  description: string;
  status: string;
  created_at: string;
  folder_id?: string;
  /**
   * The document's own library path (folders included, e.g.
   * `"Research/2024/Q3 Report.pdf"`); pass it back as `path` to address it.
   * Collection documents have none.
   */
  path?: string;
  /** The collection holding the document; read it by `collection` + `docName`. */
  collection?: string;
  metadata?: DocumentMetadata;
  /** `false` when `searchPages()` cannot search the document: read it with `getDocumentStructure()` and `getPageContent()`. */
  page_search?: boolean;
}
