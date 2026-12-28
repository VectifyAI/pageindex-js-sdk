# @pageindex/sdk

TypeScript SDK for [PageIndex](https://pageindex.ai). Upload documents, retrieve tree structures, and chat with your PDFs. Find the pages that answer a question (Page Search), extract JSON from a PDF (Page Extract), name what a PDF or each of its pages is (Page Classify), and split a PDF that bundles several documents into those documents (Page Split).

Get your API Key at [developer.pageindex.ai](https://developer.pageindex.ai/api-keys). Full docs at [pageindex.ai/docs](https://pageindex.ai/docs).

## Installation

```bash
npm install @pageindex/sdk
```

## Quick Start

```typescript
import { PageIndexClient } from '@pageindex/sdk';
import { readFileSync } from 'fs';

const client = new PageIndexClient({ apiKey: 'YOUR_API_KEY' });

// Upload a document
const file = readFileSync('./report.pdf');
const { doc_id } = await client.api.submitDocument(file, 'report.pdf');

// Get tree structure
const tree = await client.api.getTree(doc_id);

// Chat with the document
const response = await client.api.chatCompletions({
  messages: [{ role: 'user', content: 'What are the key findings?' }],
  doc_id,
});
console.log(response.choices[0].message.content);

// Stream a response
const stream = await client.api.chatCompletions({
  messages: [{ role: 'user', content: 'Summarize this document' }],
  doc_id,
  stream: true,
});
for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
}
```

## Configuration

```typescript
const client = new PageIndexClient({
  apiKey: 'YOUR_API_KEY', // Default: the PAGEINDEX_API_KEY environment variable
  apiUrl: 'https://...', // Default: https://api.pageindex.ai
  folderScope: 'folder-id', // Keeps MCP tools to a folder; client.api uploads, listings and searches default to it
});
```

If you do not pass `apiKey`, the client reads `PAGEINDEX_API_KEY`. If that variable is not set, it reads `PAGEINDEX_SEARCH_API_KEY`, then `PAGEINDEX_EXTRACT_API_KEY`.

For a custom `apiUrl`, page images and cropped regions require a server that supports `GET /doc/{doc_id}/images` and `GET /doc/{doc_id}/images/region`. Upgrade a server that only supports the previous image paths before upgrading the SDK.

## REST API (`client.api`)

| Method                                     | Description                                     |
| ------------------------------------------ | ----------------------------------------------- |
| `submitDocument(file, fileName, options?)` | Upload a document                               |
| `waitDocument(docId, options?)`            | Wait until a document's processing is done      |
| `getTree(docId, options?)`                 | Get tree structure and processing status        |
| `buildOutline(docId, outlineStructure?, options?)` | Build a missing, flat or hierarchical outline, of a tier (`{ tier }`) |
| `getOutline(docId, options?)`              | Get the page count and outline headings, as text for an LLM; `{ format: "json" }` gives them as a list |
| `waitOutline(docId, outlineStructure?, options?)` | Wait until a document's outline is built, and get it as `getOutline()` does |
| `getDocument(docId)`                       | Get document metadata                           |
| `pageImageUrl(docId, page)`                | Get a short-lived URL to one page, as a JPEG    |
| `pageImage(docId, page, options?)`         | Get one page as JPEG bytes; `{ box: [x0, y0, x1, y1] }` gives only that part, sharper |
| `listDocuments(options?)`                  | List a folder's or a collection's documents (paginated) |
| `deleteDocument(docId)`                    | Delete a document                               |
| `createFolder(options)`                    | Create a folder                                 |
| `listFolders(options?)`                    | List folders                                    |
| `deleteFolder(folderId)`                   | Delete a folder, its documents and its subfolders |
| `listCollections()`                        | List collections                                |
| `getCollection(collectionId)`              | Get one collection                              |
| `getCollectionId(name)`                    | Find a collection's ID by its name, in any case |
| `createCollection(options)`                | Create a collection                             |
| `deleteCollection(collectionId)`           | Delete a collection and its documents           |
| `searchPages(docId, options)`              | Judge one document's pages against questions    |
| `searchDocuments(options)`                 | Judge documents against questions               |
| `createExtract(options)`                   | Start an extract job on a document or a file    |
| `getExtract(jobId)`                        | Get an extract job and its result               |
| `listExtracts(options?)`                   | List extract jobs                               |
| `cancelExtract(jobId)`                     | Cancel an extract job                           |
| `deleteExtract(jobId)`                     | Delete an extract job                           |
| `createClassify(options)`                  | Start a classify job on a document or a file    |
| `getClassify(jobId)`                       | Get a classify job and its result               |
| `deleteClassify(jobId)`                    | Delete a classify job that has ended            |
| `createSplit(options)`                     | Start a split job on a document or a file       |
| `getSplit(jobId)`                          | Get a split job and its documents               |
| `deleteSplit(jobId)`                       | Delete a split job that has ended               |
| `createOutline(options)`                   | Start an outline job on a document or a file    |
| `getOutlineJob(jobId, options?)`           | Get an outline job and its outline              |
| `deleteOutlineJob(jobId)`                  | Delete an outline job that has ended            |
| `chatCompletions(params)`                  | Chat with documents (streaming & non-streaming) |

`submitDocument` takes `{ outlineStructure: "hierarchical" }` to build an outline whose headings are nested, each with its level, in place of the flat one; `waitOutline(docId, "hierarchical")` waits until it is built. It takes `{ index: false }` to store the pages and build no outline. Such an upload costs less. `buildOutline()` builds the outline later.

A job (`createExtract`, `createClassify`, `createSplit`, `createOutline`) reads an uploaded document (`docId`) or a PDF sent with it (`file`). A PDF sent is read for the job alone: it isn't kept as a document, and it is deleted 48 hours after the job ends. The job is deleted 7 days after it ends, unless `persistResults: true` keeps it until you delete it, at no charge.

## Page Search (`PageSearchClient`)

`PageSearchClient` finds the pages that help answer each question. It has the same methods as the Python SDK's `PageSearchClient`.

```typescript
import { PageSearchClient } from '@pageindex/sdk';

const search = new PageSearchClient(); // Reads PAGEINDEX_API_KEY

// Upload a PDF. Its pages are stored and no outline is built.
const { doc_id } = await search.upload({ path: './report.pdf' });

// Search one document's pages
const one = await search.search('What was revenue in 2024?', { docId: doc_id });

// Search across documents: a collection's, a folder's, or all of yours
const many = await search.search(['What was revenue in 2024?'], {
  collectionId: 'collection-id',
  maxDocuments: 3,
  includeText: true,
});
for (const { question, documents } of many.results) {
  for (const doc of documents) {
    console.log(question, doc.name, doc.pages.map((p) => p.page));
  }
}

// Find the documents only
await search.searchDocuments('What was revenue in 2024?', { topK: 5 });
```

Across documents, `search()` first finds the most relevant documents for each question. Then it searches the pages of those documents only. Every page searched is charged. Across documents, every document judged is charged too. `result.usage` gives the cost in credits and the balance that is left. One credit is one US cent.

`PageSearchClient` addresses documents by their ID and calls the REST API. `client.tools.searchPages()` addresses a document by its library path and calls the MCP server, for AI agents.

`upload()` takes bytes, a `Blob`, or `{ path }` in Node. To share a connection and a key with other code, pass `{ client: pageIndexClient }` in place of `apiKey`.

## Page Extract (`PageExtractClient`)

`PageExtractClient` extracts JSON that fits a JSON Schema from a PDF. It has the same methods as the Python SDK's `PageExtractClient`.

```typescript
import { PageExtractClient } from '@pageindex/sdk';

const extract = new PageExtractClient(); // Reads PAGEINDEX_API_KEY

const schema = {
  type: 'object',
  properties: { total: { type: 'number' }, currency: { type: 'string' } },
};

// From a file: it is sent with the job, and not kept as a document
const job = await extract.extract<{ total: number; currency: string }>(
  { path: './invoice.pdf' },
  schema,
  { pages: [1, 3], citeSources: true },
);
console.log(job.extract_result?.total);

// From an uploaded document, without waiting for the result
const pending = await extract.extract('doc-id', schema, { wait: false });
const completed = await extract.waitExtract(pending.id);
```

A string is a `doc_id`. To send a file, pass bytes, a `Blob`, or `{ path }`. With Zod, pass `z.toJSONSchema(schema)` as the schema.

A file is sent with the job and read for it alone: it isn't kept as a document, and it is deleted 48 hours after the job ends. To extract from the same file more than once, upload it with `PageSearchClient.upload()` and pass its `doc_id`. Only the extraction is charged, once the job completes; a job that fails or is cancelled is not charged. The job is deleted 7 days after it ends, or sooner with `deleteExtract(jobId)`; `persistResults: true` keeps it until you delete it, at no charge.

A job can take a minute or more. `extract()` waits up to `timeout`, which is one hour by default. If a job fails, is cancelled, or does not end within `timeout`, `extract()` rejects with a `PageIndexError` whose `details.job` holds the job. A job that does not end in time continues in the cloud: read it later with `getExtract(jobId)`.

With `citeSources: true` (or `"page"`), `extract_metadata.field_metadata` gives the page each value was read on by its JSON Pointer, e.g. `{ "/items/0/total": { page: 3 } }`. `citeSources: "box"` also gives the value's `box` on that page, `[x0, y0, x1, y1]` as fractions of the page from its top left, the form `pageImage()`'s `box` takes.

With `confidenceScores: true`, `field_metadata` also gives each value a `confidence` from 0 to 1, e.g. `{ "/items/0/total": { confidence: 0.95 } }`. The scores rank a job's values for review, the lowest first; they are not probabilities.

A job runs on `"page-extract-2"` by default. `model: "page-extract-2-pro"` is stronger, for the hardest documents, at a higher price. Only these two take `citeSources: "box"` and `confidenceScores`. With `model: "page-extract-1"`, a job runs at its `tier`: `"standard"` (default), `"pro"` or `"max"`.

## Page Classify (`PageClassifyClient`)

`PageClassifyClient` gives the type of a PDF, or of each of its pages, among the types you name. It has the same methods as the Python SDK's `PageClassifyClient`.

```typescript
import { PageClassifyClient } from '@pageindex/sdk';

const classify = new PageClassifyClient(); // Reads PAGEINDEX_API_KEY

const types = {
  invoice: 'A bill asking for payment',
  receipt: 'Proof of a purchase already paid',
  bank_statement: "A bank's statement of an account's transactions",
  utility_bill: null, // the name alone is clear enough
};

// One type for the document: the file is sent with the job, and not kept as a document
const job = await classify.classify({ path: './scan.pdf' }, types);
console.log(job.type, job.confidence); // invoice 0.96

// A type for each page of an uploaded document
const pages = await classify.classify('doc-id', types, { granularity: 'page' });
for (const p of pages.pages ?? []) console.log(p.page, p.type, p.confidence);
```

A string is a `doc_id`. To send a file, pass bytes, a `Blob`, or `{ path }`. Types are `{ name: description }` or a list of names. A document or page that is none of them gets the type `null`.

A document is classified on its first 5 pages, and `"page"` reads every page, unless `pages` names others, such as `pages: [2, 6]`. Classifying costs $0.001 a page read, charged once the job completes; a job that fails is not charged. A file is sent with the job and read for it alone: it isn't kept as a document, and it is deleted 48 hours after the job ends. The job is deleted 7 days after it ends, or sooner with `deleteClassify(jobId)`; `persistResults: true` keeps it until you delete it, at no charge.

`classify()` waits up to `timeout`, 30 minutes by default; a job usually takes seconds. If it fails, could not read some of its pages (listed in the job's `failed_pages` and left out of its result), or does not end in time, `classify()` rejects with a `PageIndexError` whose `details.job` holds the job. With `wait: false` it resolves with the job pending: `waitClassify(jobId)` or `getClassify(jobId)` reads it later.

## Page Split (`PageSplitClient`)

`PageSplitClient` splits a PDF that bundles several documents into those documents, each with its pages and its type among the types you name. It has the same methods as the Python SDK's `PageSplitClient`.

```typescript
import { PageSplitClient } from '@pageindex/sdk';

const split = new PageSplitClient(); // Reads PAGEINDEX_API_KEY

// The file is sent with the job, and not kept as a document
const job = await split.split(
  { path: './returns.pdf' },
  [
    { name: 'Form 1040', description: 'An individual return' },
    { name: 'Schedule K-1', description: "A partner's share", identifier_key: 'the partner the K-1 is for' },
  ],
  { rules: "Keep each state's forms with its return." },
);
for (const d of job.documents ?? []) console.log(d.start_page, d.end_page, d.type, d.identifier);
// 1 3 Form 1040 undefined
// 4 5 Schedule K-1 ABC Partners LP
```

A string is a `doc_id`. To send a file, pass bytes, a `Blob`, or `{ path }`. Types are `{ name: description }`, a list of names, or a list of `{ name, description, identifier_key }`; they are optional. A document none of them fits gets the type `null`. `identifier_key` says what tells two documents of a type apart: two with different identifiers are always split, and each answers its `identifier`. `rules` says how you want your documents split, in your words.

Every page is read. Splitting costs $0.005 a page ($5 for 1,000 pages), charged once the job completes; a job that fails is not charged. A file is sent with the job and read for it alone: it isn't kept as a document, and it is deleted 48 hours after the job ends. The job is deleted 7 days after it ends, or sooner with `deleteSplit(jobId)`; `persistResults: true` keeps it until you delete it, at no charge.

`split()` waits up to `timeout`, one hour by default; 1,000 scanned pages take about 9 minutes. If it fails or does not end in time, `split()` rejects with a `PageIndexError` whose `details.job` holds the job. With `wait: false` it resolves with the job pending: `waitSplit(jobId)` or `getSplit(jobId)` reads it later.

## Page Outline (`PageOutlineClient`)

`PageOutlineClient` gives a PDF's outline, its headings in reading order, without keeping the PDF as a document. It has the cloud methods of the Python SDK's `PageOutlineClient`.

```typescript
import { PageOutlineClient } from '@pageindex/sdk';

const outlines = new PageOutlineClient(); // Reads PAGEINDEX_API_KEY

const job = await outlines.outline({ path: './annual-report.pdf' }, {
  tier: 'pro',
  outlineStructure: 'hierarchical',
});
console.log(job.result?.outline);
// Our Company p.4
//     Our Markets p.5
```

A string is a `doc_id`: the outline is the job's, and the document's own is not changed. To send a file, pass bytes, a `Blob`, or `{ path }`. The PDF is deleted 48 hours after the job ends, and the job, with its outline, 7 days after, or sooner with `deleteOutline(jobId)`; `persistResults: true` keeps the job until you delete it, at no charge. The same PDF sent again, or the same document, with the same `tier` and `outlineStructure` within those 7 days gets the outline at once, free; `cache: false` makes it again.

| Tier | What finds the headings | Flat | Hierarchical |
| --- | --- | --- | --- |
| `"lite"` | The PDF's text layer, read with no model; a scan has none and fails | $0.50 | — |
| `"standard"` (default) | A model reading each page | $1 | $2 |
| `"pro"` | Our most accurate model | $3 | $5 |

Prices are per 1,000 pages, charged once the outline is made; a job that fails is free. `outlineStructure` is `"flat"` by default. The outline comes as lines of text, about half the tokens of the list, to give an LLM; `format: "json"` gives the list, each heading `{ title, level, page }`. With `wait: false`, `outline()` resolves with the job pending: `waitOutline(jobId)` or `getOutline(jobId)` reads it later.

An uploaded document's outline takes the same tiers: `submitDocument(file, name, { tier: 'pro' })` or `buildOutline(docId, 'flat', { tier: 'pro' })`. An outline serves one of its tier or a lower one. A build replaces the document's outline and costs its price less what the document paid for that outline when it serves in that one's place, as pro flat does for standard flat ($2 per 1,000 pages), and its full price when not, as pro flat over standard hierarchical ($3).

## Chat API

Supports non-streaming, streaming, multi-document, metadata streaming, and citations. See [Use with your LLM](https://pageindex.ai/docs/sdk/chat) for full reference.

```typescript
// Multi-document chat
await client.api.chatCompletions({
  messages: [{ role: 'user', content: 'Compare these' }],
  doc_id: ['doc-1', 'doc-2'],
});

// Streaming with tool call metadata
const stream = await client.api.chatCompletions({
  messages,
  doc_id,
  stream: true,
  stream_metadata: true,
});
for await (const chunk of stream) {
  if (chunk.block_metadata?.type === 'mcp_tool_use_start') {
    console.log(`[Using: ${chunk.block_metadata.tool_name}]`);
  }
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
}
```

## MCP Tools (`client.tools`)

Typed wrappers for PageIndex MCP — for building custom AI agent integrations. See [Use with your agent](https://pageindex.ai/docs/sdk/agents#give-your-agent-the-tools).

| Method                         | Description                                                          |
| ------------------------------ | -------------------------------------------------------------------- |
| `browseDocuments(params?)`     | A folder's sub-folders and documents, or a collection's documents    |
| `listCollections()`            | The account's collections                                            |
| `getFolderStructure(params?)`  | Folder hierarchy as a tree                                           |
| `searchDocuments(params)`      | Documents likely to answer `questions` (priced)                      |
| `getDocument(params)`          | Get document details by library path                                 |
| `getDocumentStructure(params)` | Extract document outline                                             |
| `searchPages(params)`          | Pages of one document that answer `questions` (priced)               |
| `getPageContent(params)`       | Read page content; picture pages come back in `pictures`             |
| `viewPages(params)`            | Up to 5 pages as pictures, with their text                           |
| `zoomPage(params)`             | A region of a page, rendered sharper                                 |
| `getDocumentImage(params)`     | Retrieve embedded image                                              |
| `removeDocument(params)`       | Delete documents (batch)                                             |

List first, search second: `browseDocuments()` and `listCollections()` are free; `searchDocuments({ questions })` and `searchPages()` are charged by what they read, so use them when a listing cannot pick the documents or pages out.

A collection's documents have no `path`. List them with `browseDocuments({ collection })`, then read one by `collection` and its name as `docName`.

`listDocuments()` is deprecated: it answers as `browseDocuments()`. The metadata query (`getMetadataSchema()` and the `metadataFilter`, `sort`, `aggregates` and `groupBy` parameters) is removed; the server refuses a call that still passes one.

```typescript
const { results } = await client.tools.searchDocuments({
  questions: ["What was Q3 revenue?"],
  topK: 3,
});
const doc = results[0]?.documents[0];
if (doc?.path) {
  const pages = await client.tools.searchPages({ path: doc.path, questions: ["Q3 revenue table"] });
}
```

Documents and folders are addressed by their **library path**: `"Research/2024/Q3 Report.pdf"` for a document (a root document is just its file name), `"Research/2024"` for a folder, `""` for the library root. Copy `path` verbatim from a `browseDocuments()`, `searchDocuments()` or `getDocument()` result:

```typescript
const { documents } = await client.tools.browseDocuments({ path: "Research" });
const doc = documents[0];
if (doc?.path) {
  const pages = await client.tools.getPageContent({ path: doc.path, pages: "1-3" });
}
```

The `docName` / `docNames` / `folderId` parameters are deprecated in favor of `path` / `paths`; the server still accepts them. Documents in a collection have no path: address one by `collection` (its name from `listCollections()`) and `docName`, e.g. `getDocument({ collection: "Filings", docName: "10-K.pdf" })`.

**Deprecated** (still callable for backward compatibility, hidden from the live MCP `tools/list`):

| Method                           | Replacement                                          |
| -------------------------------- | ---------------------------------------------------- |
| `recentDocuments(params?)`       | `browseDocuments()`                                  |
| `listFolders(params?)`           | `getFolderStructure()`                               |
| `searchDocuments({ query })`     | `searchDocuments({ questions })` (keyword form)      |

## Error Handling

```typescript
import { PageIndexError } from '@pageindex/sdk';

try {
  await client.api.getDocument('invalid-id');
} catch (error) {
  if (error instanceof PageIndexError) {
    console.log(error.code); // "NOT_FOUND" | "USAGE_LIMIT_REACHED" | "FORBIDDEN" | ...
    console.log(error.statusCode); // The HTTP status
    console.log(error.message);
  }
}
```

| Status | `code` | Cause |
| --- | --- | --- |
| 402 | `USAGE_LIMIT_REACHED` | The account has not enough credits |
| 403 | `PLAN_REQUIRED` | A limit of the account's plan is reached |
| 403 | `SUBSCRIPTION_REQUIRED` | The account needs a subscription |
| 403 | `FORBIDDEN` | The API key is invalid, or the key may not do this |
| 429 | `RATE_LIMITED` | Too many requests, after the SDK's retries |
| 404 | `NOT_FOUND` | The document, collection or job does not exist |
| 409 | `INTERNAL_ERROR` | The document is still processing, or the job has already ended. Read `statusCode`, not `code` |
| (none) | `INTERNAL_ERROR` | A job failed, or was not done within `timeout`. `details.job` is the job as last read: its `status` is `pending` or `running` if the time ran out, and the job goes on in the cloud. A failed read of the job rejects with the read's own `code` and `statusCode` |
| (none) | `SERVICE_UNAVAILABLE` | `pageImageUrl()` got no URL for the page, which can succeed when tried again |
| (none) | `INVALID_INPUT` | The SDK refused the arguments before it sent a request |

An MCP tool (`client.tools`) that fails for want of credits or for too many requests rejects with `USAGE_LIMIT_REACHED` and `statusCode` 402, or `RATE_LIMITED` and 429, as a REST call does. `details.open_url` links to the billing page.

The SDK retries as the Python SDK does:

- A REST request that gets 408, 429 or 5xx is sent up to two more times. The SDK waits the server's `Retry-After` (up to 60 s), or 1 s and then 2 s. A 409 is never sent again: the document is still processing.
- While a job is waited for, a failed read of it is tried again. The third failed read in a row rejects, and a 401, 403 or 404 rejects at once.
- A POST carries no idempotency key, so it is sent again only after a 429, or when it never reached the server. A search or an extract job is never started twice.
- An MCP request that gets 429 or 5xx is sent up to three more times, after 0, 2 and 4 s.
- A 402 is never retried: add credits, then call again. Across documents, a search that runs out of credits part-way rejects, and the searches it already ran are charged.

## Examples

- [examples/chat-with-tools](./examples/chat-with-tools) — Next.js + AI SDK with MCP tools
- [examples/chat-completions](./examples/chat-completions) — Direct Chat Completions API usage

## Migrating from `@pageindex/search`

See [docs/migrating-from-pageindex-search.md](./docs/migrating-from-pageindex-search.md).

## Links

- [Docs](https://pageindex.ai/docs) · [Page Search](https://pageindex.ai/docs/search/quick-start) · [Page Extract](https://pageindex.ai/docs/extract/quick-start) · [Page Classify](https://pageindex.ai/docs/classify/quick-start) · [Page Split](https://pageindex.ai/docs/split/quick-start) · [MCP](https://pageindex.ai/docs/api-reference/chat) · [REST API](https://pageindex.ai/docs/api-reference) · [Python SDK](https://github.com/VectifyAI/PageIndex)
- [Discord](https://discord.gg/VuXuf29EUj) · [GitHub](https://github.com/VectifyAI/pageindex-js-sdk)

## License

MIT
