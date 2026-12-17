## [0.18.2](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.18.1...v0.18.2) (2026-12-17)


### Bug Fixes

* extract()'s model type takes "page-extract-2-pro", a stronger Page Extract 2 for the hardest documents ([#34](https://github.com/VectifyAI/pageindex-js-sdk/issues/34)) ([78f7cb1](https://github.com/VectifyAI/pageindex-js-sdk/commit/78f7cb16a2944ed8f0f6b88a7f39e9869f2383c1))

## [0.18.1](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.18.0...v0.18.1) (2026-12-15)


### Bug Fixes

* extract()'s docs say a job without model runs on page-extract-2, as the API now does, and that tier needs page-extract-1 ([#32](https://github.com/VectifyAI/pageindex-js-sdk/issues/32)) ([069c51c](https://github.com/VectifyAI/pageindex-js-sdk/commit/069c51cef336f1a3a31aeaeb4f69ec13cde9ce44))

# [0.18.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.17.2...v0.18.0) (2026-12-14)


### Features

* extract() takes model, citeSources "page" or "box" and confidenceScores: the version that runs the job, each value's box and a 0–1 confidence ([#30](https://github.com/VectifyAI/pageindex-js-sdk/issues/30)) ([75a5f07](https://github.com/VectifyAI/pageindex-js-sdk/commit/75a5f0712b78569cea3be5c5e5669c5845d57415))

## [0.17.2](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.17.1...v0.17.2) (2026-12-10)


### Bug Fixes

* an empty folderId or collectionId rejects, as in the Python SDK ([#29](https://github.com/VectifyAI/pageindex-js-sdk/issues/29)) ([afe23c5](https://github.com/VectifyAI/pageindex-js-sdk/commit/afe23c5182eb244440432b83df246516dfd97b82)), closes [VectifyAI/PageIndex#758](https://github.com/VectifyAI/PageIndex/issues/758) [VectifyAI/PageIndex#760](https://github.com/VectifyAI/PageIndex/issues/760)

## [0.17.1](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.17.0...v0.17.1) (2026-12-10)


### Bug Fixes

* Page API fixes from the review of [#27](https://github.com/VectifyAI/pageindex-js-sdk/issues/27) ([#28](https://github.com/VectifyAI/pageindex-js-sdk/issues/28)) ([0debf60](https://github.com/VectifyAI/pageindex-js-sdk/commit/0debf602657295e41c33788b825e8f61149f587c))

# [0.17.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.16.0...v0.17.0) (2026-12-09)


### Features

* pageImageUrl() names the link to a page, next to pageImage() for its bytes ([#25](https://github.com/VectifyAI/pageindex-js-sdk/issues/25)) ([976244d](https://github.com/VectifyAI/pageindex-js-sdk/commit/976244d7f6c11c2df0b77f3cd938be35a916c7a5))

# [0.16.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.15.0...v0.16.0) (2026-12-09)


* feat!: Extract, Split and Classify send a PDF with the job and keep no document; persistResults, deleteSplit() and deleteClassify(); outline() takes a doc_id ([#22](https://github.com/VectifyAI/pageindex-js-sdk/issues/22)) ([3e86ab6](https://github.com/VectifyAI/pageindex-js-sdk/commit/3e86ab6beda6245453071bcb998d1569086e5d1a)), closes [VectifyAI/pageindex-compute#1038](https://github.com/VectifyAI/pageindex-compute/issues/1038)
* feat!: Page Outline: the outline as text, tiers, and PageOutlineClient ([#20](https://github.com/VectifyAI/pageindex-js-sdk/issues/20)) ([091f680](https://github.com/VectifyAI/pageindex-js-sdk/commit/091f680acd5f59597bf22ccbf21eb3c3656e56c4)), closes [VectifyAI/pageindex-compute#1036](https://github.com/VectifyAI/pageindex-compute/issues/1036)


### Bug Fixes

* a job takes docId or file in its type, folderId is no option of extract(), split() or classify(), and getPageImage() rejects an unsigned URL as SERVICE_UNAVAILABLE ([#24](https://github.com/VectifyAI/pageindex-js-sdk/issues/24)) ([55b72e3](https://github.com/VectifyAI/pageindex-js-sdk/commit/55b72e39dce47a6fdf9b1d9be3fc970b54f1c00d))
* pageImage() takes a box as tools.zoomPage() does, and a job or upload refuses a document that is neither a doc_id nor a file as INVALID_INPUT ([ba41f9a](https://github.com/VectifyAI/pageindex-js-sdk/commit/ba41f9a3f4198d1c91bf40ec6fb404fca3a4fde9))


### Features

* PageIndexApi.getPageImage() gives a page's URL, and pageImage() takes a box, as the Python SDK's get_page_image() and page_image(box=) ([#23](https://github.com/VectifyAI/pageindex-js-sdk/issues/23)) ([b727c20](https://github.com/VectifyAI/pageindex-js-sdk/commit/b727c205d67790bb537e6411a7021ee42196b5f9))
* the Python SDK's parameter names (docId, collectionId, folderId, pages), deleteFolder, getCollection and getCollectionId, and errors where results were silently wrong ([#19](https://github.com/VectifyAI/pageindex-js-sdk/issues/19)) ([0bc0082](https://github.com/VectifyAI/pageindex-js-sdk/commit/0bc0082425b7ab121e712297e3323f4c31a7a834))


### BREAKING CHANGES

* a file given to extract(), split() or classify() is no
longer kept as a document; submitDocument() no longer takes extract, and
createSplit() and createClassify() no longer take collectionId or
folderId.

* fix: the collection and folderId warning shows once a method, collection: null gives none, and a null docId is no docId

extract(), split() and classify() warned that collection and folderId are
no longer used on every call, so a loop printed it again and again. Each
method now warns once in a process, as a Python FutureWarning shows once
for a call site. collection: null, which kept a file in no collection,
asks for what happens now and gives no warning, as collection=None gives
none in Python.

The job start of createExtract(), createClassify(), createSplit() and
createOutline() sent docId: null, which a caller without types may pass,
as the string "null". null is now no docId or file, and refused with
INVALID_INPUT before any request when neither is given.

deleteOutlineJob() says that it deletes a PDF sent with the job too, and
that a job still pending or running is refused with HTTP 409.
* getOutline() and waitOutline() of PageIndexApi give
result.outline as lines of text by default; { format: "json" } gives the
list of headings as before.

* fix: the outline methods take their options as the exported types, with the format chosen at run time

getOutline(), waitOutline() and getOutlineJob() of PageIndexApi, and
outline(), waitOutline() and getOutline() of PageOutlineClient, each had
one overload for format "json" and one for "text" or none. Options held
in the exported type (GetOutlineOptions, WaitOutlineOptions,
PageOutlineOptions, WaitOutlineJobOptions), whose format is "json" |
"text", matched neither and did not compile. A third overload takes them
and resolves with either shape.

* fix: outline() with wait: false gives an outline made before in the format asked for, and outline jobs reject with INTERNAL_ERROR

POST /outline/ takes no format: a job that reuses an outline made before
comes back completed, its outline as JSON. With wait: false, outline()
returned it as it came, though typed OutlineJob<string>, so a caller that
read the outline as text got a list. It is now read again in the format
asked for, as it is when outline() waits.

An outline job that failed, was not done within timeout, or could not be
read with an error from outside the API rejected with code undefined. It
now rejects with INTERNAL_ERROR, as Extract, Classify and Split do.

# [0.15.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.14.2...v0.15.0) (2026-12-08)


* feat(tools)!: drop the metadata query ([#21](https://github.com/VectifyAI/pageindex-js-sdk/issues/21)) ([918e75c](https://github.com/VectifyAI/pageindex-js-sdk/commit/918e75ce0b08a39a46d3f5b970b33a90198a465e))


### BREAKING CHANGES

* getMetadataSchema(), MetadataFilter, MetadataCondition and
MetadataAggregate are removed, and listDocuments() and searchDocuments() no
longer take metadataFilter, sort, aggregates or groupBy. The server refuses
a call that passes them. listDocuments() returns the browseDocuments() result.

## [0.14.2](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.14.1...v0.14.2) (2026-12-01)


### Bug Fixes

* **deps:** require @modelcontextprotocol/sdk 1.32.2 or later, and update dev and example dependencies with known vulnerabilities ([#18](https://github.com/VectifyAI/pageindex-js-sdk/issues/18)) ([6a4233c](https://github.com/VectifyAI/pageindex-js-sdk/commit/6a4233c4a70f99e39d47226fc40206a1085c10af))

## [0.14.1](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.14.0...v0.14.1) (2026-12-01)


### Bug Fixes

* PageClassifyClient.classify() and PageSplitClient.split() wait, with wait: false too, for a file's stored document still processing, as extract() and the Python SDK do ([#16](https://github.com/VectifyAI/pageindex-js-sdk/issues/16)) ([8bfcdbc](https://github.com/VectifyAI/pageindex-js-sdk/commit/8bfcdbc4de0e2aefa888bf637e8597199ae67950))

# [0.14.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.13.0...v0.14.0) (2026-11-30)


### Bug Fixes

* PageClassifyClient takes one name as one class, and classify() and waitClassify() reject a job with pages it could not read ([472d27e](https://github.com/VectifyAI/pageindex-js-sdk/commit/472d27e4fa873a7edbef2abdc57f3cbb46e7e751))
* PageClassifyClient.classify() with wait: false rejects a file still processing with its 409, and refuses empty or invalid types and pages before any request ([67dc46f](https://github.com/VectifyAI/pageindex-js-sdk/commit/67dc46f02fc09c75940f38f4c6505b3d138908dd))
* PageSplitClient.split() with wait: false rejects a file still processing with its 409, and refuses more than 100 types, an unnamed type or types that are not types before any request ([611dccf](https://github.com/VectifyAI/pageindex-js-sdk/commit/611dccf98af592aa977a96a3f697bbebf9ce83ea))


### Features

* **api:** buildOutline(docId, outlineStructure) builds a flat or hierarchical outline, getOutline(docId) reads it, waitOutline(docId) waits for it, and submitDocument() takes outlineStructure ([#13](https://github.com/VectifyAI/pageindex-js-sdk/issues/13)) ([69bc8f6](https://github.com/VectifyAI/pageindex-js-sdk/commit/69bc8f6932f543c639d600a413d3e4ce963b6e0b))
* PageClassifyClient classifies a PDF, or each of its pages, among the classes you name ([169210e](https://github.com/VectifyAI/pageindex-js-sdk/commit/169210e221dd6ca9dd059d135ed0d592d039850f))
* PageClassifyClient.classify() takes the `types` to choose among and a job answers `type`, as compute names them ([4c5e8f8](https://github.com/VectifyAI/pageindex-js-sdk/commit/4c5e8f8d4e1e395da7395600ead7d5ec456e5407)), closes [VectifyAI/pageindex-compute#1014](https://github.com/VectifyAI/pageindex-compute/issues/1014)
* PageSplitClient splits a PDF that bundles several documents into those documents, each with its pages and its type among the types you name ([a31432a](https://github.com/VectifyAI/pageindex-js-sdk/commit/a31432a281d3fd08e48a503b02b7b11f91ad666d))

# [0.13.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.12.1...v0.13.0) (2026-11-27)


### Bug Fixes

* **tools:** say searchPages() returns page numbers without their text ([#11](https://github.com/VectifyAI/pageindex-js-sdk/issues/11)) ([83e9524](https://github.com/VectifyAI/pageindex-js-sdk/commit/83e95243ae2f82e1e4c4d884c41531c74a50a085))


### Features

* PageExtractClient.extract() takes tier "max", the most accurate ([#12](https://github.com/VectifyAI/pageindex-js-sdk/issues/12)) ([55cfc36](https://github.com/VectifyAI/pageindex-js-sdk/commit/55cfc3699fcad1dd5e237f526fc7449518f6b5d0))
* PageIndexApi.pageImage() returns one page as JPEG bytes, as the Python SDK's page_image() does ([#10](https://github.com/VectifyAI/pageindex-js-sdk/issues/10)) ([7eea4af](https://github.com/VectifyAI/pageindex-js-sdk/commit/7eea4af42d1b6c34856889427d62f8c6db63d9ca))
* PageSearchClient and PageExtractClient give their PageIndexClient as documents, and pageindex stays as a deprecated alias ([#9](https://github.com/VectifyAI/pageindex-js-sdk/issues/9)) ([89a192b](https://github.com/VectifyAI/pageindex-js-sdk/commit/89a192b1c7e6ccb57a5a28239e3ed4b38d09e039))

## [0.12.1](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.12.0...v0.12.1) (2026-11-19)


### Bug Fixes

* extract(file) uploads the file again when the stored document it waited for is deleted, and its docs say only a completed job is charged ([#7](https://github.com/VectifyAI/pageindex-js-sdk/issues/7)) ([fdfc811](https://github.com/VectifyAI/pageindex-js-sdk/commit/fdfc811b1e5b26e5a29bf8dcfa88e1aaff628ef2))
* retry requests and name account-limit errors as the Python SDK does ([#8](https://github.com/VectifyAI/pageindex-js-sdk/issues/8)) ([8825b7f](https://github.com/VectifyAI/pageindex-js-sdk/commit/8825b7f77e2c7efc9bdd42cf926500876468d76d))

# [0.12.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.11.0...v0.12.0) (2026-11-19)


### Features

* PageExtractClient.extract(file) uploads the file with its job, so the upload is not charged on its own ([c6e45bf](https://github.com/VectifyAI/pageindex-js-sdk/commit/c6e45bf54a8ab2b59c34c0b27ea6bee4c570c95c))

# [0.11.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.10.0...v0.11.0) (2026-11-19)


### Features

* add PageSearchClient and PageExtractClient ([0729c27](https://github.com/VectifyAI/pageindex-js-sdk/commit/0729c274785ce0f6092570ab23bed82d38f3407e))

# [0.10.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.9.0...v0.10.0) (2026-11-17)


### Features

* **tools:** list a collection with browseDocuments and deprecate the metadata tools ([#4](https://github.com/VectifyAI/pageindex-js-sdk/issues/4)) ([8efff37](https://github.com/VectifyAI/pageindex-js-sdk/commit/8efff371bed2bcbedbec100d404a87b9f0c816a2))

# [0.9.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.8.0...v0.9.0) (2026-11-14)


* feat(api)!: remove undocumented mode option from submitDocument ([9458a56](https://github.com/VectifyAI/pageindex-js-sdk/commit/9458a56441e75e680a5392d26f9edf9f4915580b))
* feat(tools)!: follow the MCP server's document and page tools ([cfff20a](https://github.com/VectifyAI/pageindex-js-sdk/commit/cfff20a75d1961ff74bcde48ba75c052197f1604))
* fix(tools)!: type tool results as the MCP server returns them ([1767987](https://github.com/VectifyAI/pageindex-js-sdk/commit/1767987604185fd79a5e5847f78a7e0bb8a3e6b9))


### Bug Fixes

* **tools:** type the outline as text and declare page_search ([a640ac0](https://github.com/VectifyAI/pageindex-js-sdk/commit/a640ac0e2fa9ecd070d57e473c6793593335855c))


### Features

* **tools:** add browseDocuments, getFolderStructure, searchDocuments ([00ad538](https://github.com/VectifyAI/pageindex-js-sdk/commit/00ad5388536898f080c5ba193bf3a91bb1bfcde6))
* **tools:** address a collection document by its collection and name ([72f712e](https://github.com/VectifyAI/pageindex-js-sdk/commit/72f712e0a238b2a420bc768ffbbaafbfe9877d2d))
* **tools:** address documents and folders by library path ([4de36eb](https://github.com/VectifyAI/pageindex-js-sdk/commit/4de36eb8ac2adc00cc9a03cef470d21eee86a492))
* **transport:** identify the SDK via User-Agent ([4a628b6](https://github.com/VectifyAI/pageindex-js-sdk/commit/4a628b67fcd79a824beb261057f24c5b648dc709))
* **transport:** read the pictures a tool returns beside its JSON ([24d446d](https://github.com/VectifyAI/pageindex-js-sdk/commit/24d446dfe5f9b7f836f278fabde7dd4d0afd6aa7))


### BREAKING CHANGES

* findRelevantDocuments is removed and browseDocuments no
longer takes sort: "relevance" or query; the server dropped both. Use
searchDocuments({ questions }). getPageContent results gain a required
pictures array, and BrowseFolderItem's counts and created_at are optional.
* GetDocumentResult drops `id`, `createdAt` and `pageNum`
(always undefined at runtime) for `created_at`, `page_count` and
`folder_id`; SearchDocumentResultItem drops `score`.
* SubmitDocumentOptions no longer accepts `mode`.

# [0.8.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.7.0...v0.8.0) (2026-03-24)


### Bug Fixes

* sort imports to satisfy biome lint ([6e66ee5](https://github.com/VectifyAI/pageindex-js-sdk/commit/6e66ee55e60f9c63999f3b716b39034e11c06f54))


### Features

* **api:** add folder REST API and remove deprecated MCP createFolder ([d01e353](https://github.com/VectifyAI/pageindex-js-sdk/commit/d01e353f0cc0de4e7f69e9edcf8024bfaa6e4b11))

# [0.7.0](https://github.com/VectifyAI/pageindex-js-sdk/compare/v0.6.0...v0.7.0) (2026-03-23)


### Bug Fixes

* **ci:** add packageManager field for pnpm/action-setup ([48ce485](https://github.com/VectifyAI/pageindex-js-sdk/commit/48ce485647ae0ef9e8752a7573a988c2b0278be6))


### Features

* **api:** add document tree retrieval and streaming chat completions ([0da4699](https://github.com/VectifyAI/pageindex-js-sdk/commit/0da4699a291137380b533a83893dab0c7c6e100e))
* **examples:** add chat-completions example and rename chat-demo ([c17cbae](https://github.com/VectifyAI/pageindex-js-sdk/commit/c17cbae2bafd76014fa817a0543cca04dc0fa3ea))
