import type { McpTransport } from "../transport.js";
import type { BrowseDocumentsResult } from "./browse-documents.js";

/**
 * @deprecated Use `browseDocuments()`, which also lists a collection.
 */
export interface ListDocumentsParams {
  /** Folder as a library path; `""` is the library root. Exclusive with `collection`. */
  path?: string;
  /** Include descendant folders. Server default: `true`. */
  recursive?: boolean;
  /** 1–50. Server default: 10. */
  limit?: number;
  offset?: number;
  /** List one collection, by name, instead of a folder. */
  collection?: string;
}

/** The server answers `list_documents` as `browse_documents`. */
export type ListDocumentsResult = BrowseDocumentsResult;

/**
 * @deprecated Use `browseDocuments()`, which lists a folder or a collection
 * the same way.
 */
export function listDocuments(
  transport: McpTransport,
  params?: ListDocumentsParams,
): Promise<ListDocumentsResult> {
  return transport.callTool<ListDocumentsResult>("list_documents", {
    path: params?.path,
    recursive: params?.recursive,
    limit: params?.limit,
    offset: params?.offset,
    collection: params?.collection,
  });
}
