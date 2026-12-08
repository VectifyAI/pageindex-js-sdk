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
