import { afterEach, describe, expect, it, vi } from "vitest";
import { PageIndexClient } from "../src/client.js";
import { PageIndexError } from "../src/errors.js";
import {
  PageSearchClient,
  type SearchOneDocumentOptions,
} from "../src/page-search.js";
import { type SentRequest, serve } from "./helpers.js";

vi.mock("../src/internal.js", async (original) => ({
  ...(await original<typeof import("../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function client() {
  return new PageSearchClient({ apiKey: "k", apiUrl: "https://api.test" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const usageOfDocuments = {
  documents: 4,
  questions: 2,
  billable_documents: 3,
  credits: 0.12,
  balance: 50,
};

function foundDocument(id: string, relevance: number) {
  return {
    id,
    name: `${id}.pdf`,
    pageNum: 10,
    folderId: null,
    collectionId: "c-1",
    metadata: null,
    relevance,
  };
}

function documentsFound(first: unknown[], second: unknown[]) {
  return {
    id: "srch_d",
    results: [
      { question: "q1", documents: first, more_documents: [] },
      { question: "q2", documents: second, more_documents: [] },
    ],
    failed_documents: ["x"],
    processing_documents: ["y"],
    usage: usageOfDocuments,
    seconds: 0.5,
  };
}

function pagesFound(request: SentRequest) {
  const docId = request.path.split("/")[2];
  const questions = request.json?.questions as string[];
  return {
    id: `srch_${docId}`,
    doc_id: docId,
    results: questions.map((q) => ({
      question: q,
      pages: [{ page: Number(q[1]), relevance: 0.9, read: "text" }],
    })),
    failed_pages: [],
    seconds: 1,
    usage: {
      pages: 10,
      questions: questions.length,
      billable_pages: 10,
      credits: 0.11,
      balance: 49.89,
    },
  };
}

describe("PageSearchClient.search", () => {
  it("searches one document's pages", async () => {
    const info = {
      id: "pi/1",
      name: "q1.pdf",
      pageNum: 20,
      folderId: "f-1",
      collectionId: null,
      metadata: { year: 2025 },
      status: "completed",
    };
    const pages = [{ page: 4, relevance: 0.9, read: "text" }];
    const more = [{ page: 7, relevance: 0.2, read: "image" }];
    const usage = {
      pages: 20,
      questions: 1,
      billable_pages: 19,
      credits: 0.19,
      balance: 99.81,
    };
    const sent = serve(({ method }) =>
      method === "GET"
        ? info
        : {
            id: "srch_1",
            doc_id: "pi/1",
            results: [{ question: "revenue?", pages, more_pages: more }],
            failed_pages: [9],
            usage,
            seconds: 1.2,
          },
    );

    const found = await client().search("revenue?", {
      document: "pi/1",
      startPage: 2,
      endPage: 21,
    });

    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/doc/pi%2F1/metadata"],
      ["POST", "/doc/pi%2F1/page-search/"],
    ]);
    expect(sent[1]?.json).toEqual({
      questions: ["revenue?"],
      include_text: false,
      start_page: 2,
      end_page: 21,
    });
    expect(found).toEqual({
      id: "srch_1",
      results: [
        {
          question: "revenue?",
          documents: [
            {
              id: "pi/1",
              name: "q1.pdf",
              pageNum: 20,
              folderId: "f-1",
              collectionId: null,
              metadata: { year: 2025 },
              relevance: null,
              pages,
              more_pages: more,
              failed_pages: [9],
            },
          ],
        },
      ],
      failed_documents: [],
      processing_documents: [],
      usage: { documents: 0, billable_documents: 0, ...usage },
      seconds: 1.2,
    });
  });

  it("searches across documents, each document once", async () => {
    const [a, b, c] = [
      foundDocument("a", 0.9),
      foundDocument("b", 0.8),
      foundDocument("c", 0.7),
    ];
    const sent = serve((request) => {
      if (request.path === "/docs/search/") return documentsFound([a, b, c], [b]);
      if (request.path.startsWith("/doc/a/")) {
        return [409, { detail: "The document's pages are not ready." }];
      }
      return pagesFound(request);
    });

    const found = await client().search(["q1", "q2"], {
      collection: "c-1",
      filter: { year: 2025 },
      maxDocuments: 2,
      topK: 5,
      includeText: true,
    });

    expect(sent[0]?.json).toEqual({
      questions: ["q1", "q2"],
      collection_id: "c-1",
      recursive: false,
      metadata_filter: { year: 2025 },
    });
    // Each question opens its two most relevant; one both chose is searched once.
    const opened = Object.fromEntries(
      sent.slice(1).map((r) => [r.path, r.json]),
    );
    expect(opened).toEqual({
      "/doc/a/page-search/": {
        questions: ["q1"],
        top_k: 5,
        include_text: true,
      },
      "/doc/b/page-search/": {
        questions: ["q1", "q2"],
        top_k: 5,
        include_text: true,
      },
    });
    const page = (n: number) => [{ page: n, relevance: 0.9, read: "text" }];
    expect(found.results).toEqual([
      {
        question: "q1",
        documents: [{ ...b, pages: page(1), failed_pages: [] }],
      },
      {
        question: "q2",
        documents: [{ ...b, pages: page(2), failed_pages: [] }],
      },
    ]);
    expect(found.id).toBe("srch_d");
    expect(found.failed_documents).toEqual(["x", "a"]);
    expect(found.processing_documents).toEqual(["y"]);
    expect(found.usage).toEqual({
      documents: 4,
      billable_documents: 3,
      pages: 10,
      billable_pages: 10,
      questions: 2,
      credits: 0.23,
      balance: 49.89,
    });
  });

  it("searches exactly documentTopK documents a question", async () => {
    const [a, b] = [foundDocument("a", 0.9), foundDocument("b", 0.8)];
    const sent = serve((request) => {
      if (request.path === "/docs/search/") return documentsFound([a], [b]);
      if (request.path.startsWith("/doc/a/")) return [503, { detail: "down" }];
      return pagesFound(request);
    });

    const found = await client().search(["q1", "q2"], {
      documents: ["a", "b"],
      documentTopK: 1,
    });

    expect(sent[0]?.json).toEqual({
      questions: ["q1", "q2"],
      document_ids: ["a", "b"],
      recursive: false,
      top_k: 1,
    });
    // q1's one document is the one that cannot be searched.
    expect(found.results.map((r) => r.documents.length)).toEqual([0, 1]);
  });

  it("rejects what it cannot answer", async () => {
    const judged = documentsFound(
      [foundDocument("a", 0.9), foundDocument("b", 0.8)],
      [],
    );

    // Out of credits part-way: never an answer with documents missing.
    serve((request) =>
      request.path === "/docs/search/"
        ? judged
        : request.path.startsWith("/doc/b/")
          ? [402, { detail: "Insufficient credits." }]
          : pagesFound(request),
    );
    const outOfCredits = await client()
      .search(["q1", "q2"])
      .catch((e) => e);
    expect(outOfCredits).toBeInstanceOf(PageIndexError);
    expect(outOfCredits.statusCode).toBe(402);

    // Past the account's rate limit part-way: the same.
    serve((request) =>
      request.path === "/docs/search/"
        ? judged
        : request.path.startsWith("/doc/b/")
          ? [429, { detail: "Rate limit exceeded." }]
          : pagesFound(request),
    );
    const limited = await client()
      .search(["q1", "q2"])
      .catch((e) => e);
    expect(limited).toBeInstanceOf(PageIndexError);
    expect(limited.statusCode).toBe(429);

    // No document's pages could be searched.
    serve((request) =>
      request.path === "/docs/search/" ? judged : [503, { detail: "try again" }],
    );
    const unavailable = await client()
      .search(["q1", "q2"])
      .catch((e) => e);
    expect(unavailable.message).toBe("try again");
    expect(unavailable.statusCode).toBe(503);

    // No document likely to answer: nothing to search, and nothing failed.
    serve(() => documentsFound([], []));
    const nothing = await client().search(["q1", "q2"]);
    expect(nothing.results).toEqual([
      { question: "q1", documents: [] },
      { question: "q2", documents: [] },
    ]);
  });

  it("files a document denied as failed, and rejects past the plan's limit or on a network failure part-way", async () => {
    const judged = documentsFound(
      [foundDocument("a", 0.9), foundDocument("b", 0.8)],
      [],
    );

    serve((request) => {
      if (request.path === "/docs/search/") return judged;
      if (request.path.startsWith("/doc/b/")) {
        throw new TypeError("fetch failed");
      }
      return pagesFound(request);
    });
    const lost = await client()
      .search(["q1", "q2"])
      .catch((e) => e);
    expect(lost).toBeInstanceOf(TypeError);

    // One document the key may not read: that document's failure alone.
    serve((request) =>
      request.path === "/docs/search/"
        ? judged
        : request.path.startsWith("/doc/b/")
          ? [403, { detail: "Access denied." }]
          : pagesFound(request),
    );
    const denied = await client().search(["q1", "q2"]);
    expect(denied.failed_documents).toEqual(["x", "b"]);

    serve((request) =>
      request.path === "/docs/search/"
        ? judged
        : request.path.startsWith("/doc/b/")
          ? [
              403,
              {
                error: {
                  type: "permission_error",
                  code: "page_limit_reached",
                  message: "Page limit reached.",
                },
              },
            ]
          : pagesFound(request),
    );
    const pastLimit = await client()
      .search(["q1", "q2"])
      .catch((e) => e);
    expect(pastLimit.code).toBe("PLAN_REQUIRED");
  });

  it("takes a null ID from JS as none, and keeps to the folder scope", async () => {
    const sent = serve(() => documentsFound([], []));
    const scoped = new PageSearchClient({
      client: new PageIndexClient({
        apiKey: "k",
        apiUrl: "https://api.test",
        folderScope: "f-scope",
      }),
    });
    // biome-ignore lint/suspicious/noExplicitAny: null from JS on purpose
    await scoped.search("q1", { document: null } as any);
    expect(sent[0]?.json).toEqual({
      questions: ["q1"],
      folder_id: "f-scope",
      recursive: false,
    });
  });

  it("refuses options that do not go together, and sends nothing", async () => {
    const sent = serve(() => ({}));
    const refused = [
      { document: "d", collection: "c" },
      { document: "d", maxDocuments: 2 },
      { document: "d", recursive: true },
      { startPage: 2 },
      { collection: "c", endPage: 2 },
      { maxDocuments: 2, documentTopK: 2 },
      { maxDocuments: 11 },
      { documentTopK: 0 },
    ];
    for (const options of refused) {
      // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
      const error = await client().search("q", options as any).catch((e) => e);
      expect(error).toBeInstanceOf(PageIndexError);
      expect(error.code).toBe("INVALID_INPUT");
    }
    expect(sent).toEqual([]);
  });
});

describe("PageSearchClient", () => {
  it("searches documents", async () => {
    const sent = serve(() => ({ id: "srch_1", results: [] }));
    expect(
      await client().searchDocuments("q", {
        collection: "c-1",
        filter: { year: 2025 },
        topK: 5,
      }),
    ).toEqual({ id: "srch_1", results: [] });
    expect(sent[0]?.json).toEqual({
      questions: ["q"],
      collection_id: "c-1",
      recursive: false,
      metadata_filter: { year: 2025 },
      top_k: 5,
    });
  });

  it("uploads without an index and waits for the pages", async () => {
    const sent = serve(({ path }) =>
      path === "/doc/"
        ? { doc_id: "pi-1", name: "report.pdf" }
        : { id: "pi-1", status: "completed" },
    );

    const doc = await client().upload(new Uint8Array([1, 2]), {
      fileName: "report.pdf",
      collection: "c-1",
      metadata: { year: 2024 },
    });

    expect(doc).toEqual({
      doc_id: "pi-1",
      id: "pi-1",
      name: "report.pdf",
      status: "completed",
    });
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/doc/"],
      ["GET", "/doc/pi-1/metadata"],
    ]);
    expect(sent[0]?.form).toEqual({
      algorithm: "none",
      collection_id: "c-1",
      metadata: '{"year":2024}',
    });
    await expect(
      client().upload(new Uint8Array([1, 2]), {
        fileName: "report.pdf",
        wait: false,
      }),
    ).resolves.toEqual({ doc_id: "pi-1", name: "report.pdf" });
  });

  it("aborts the upload itself with its signal", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        signals.push(init?.signal);
        return new Response(JSON.stringify({ doc_id: "pi-1" }));
      }),
    );
    const signal = new AbortController().signal;
    await client().upload(new Uint8Array([1]), { signal, wait: false });
    expect(signals).toEqual([signal]);
  });

  it("works through a PageIndexClient, and refuses a key beside it", () => {
    const pageindex = new PageIndexClient({ apiKey: "k" });
    const client = new PageSearchClient({ client: pageindex });
    expect(client.documents).toBe(pageindex);
    expect(client.pageindex).toBe(pageindex);
    expect(
      () =>
        // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
        new PageSearchClient({ client: pageindex, apiKey: "k" } as any),
    ).toThrow("not both");
  });
});

describe("PageSearchClient names a document, a collection and a folder by their IDs", () => {
  const searched = (request: SentRequest) =>
    request.method === "GET"
      ? { id: "pi-1", status: "completed" }
      : request.path === "/docs/search/"
        ? documentsFound([foundDocument("a", 0.9)], [])
        : pagesFound(request);

  it("searches one document's pages by docId and pages", async () => {
    const sent = serve(searched);
    const forms: Array<NonNullable<SearchOneDocumentOptions["pages"]>> = [
      "2-21",
      [2, 21],
      5,
      "5",
      [3, null],
      [null, 9],
    ];
    for (const pages of forms) {
      await client().search("q1", { docId: "pi-1", pages });
    }
    expect(
      sent
        .filter((r) => r.method === "POST")
        .map((r) => [r.path, r.json?.start_page, r.json?.end_page]),
    ).toEqual([
      ["/doc/pi-1/page-search/", 2, 21],
      ["/doc/pi-1/page-search/", 2, 21],
      ["/doc/pi-1/page-search/", 5, 5],
      ["/doc/pi-1/page-search/", 5, 5],
      ["/doc/pi-1/page-search/", 3, undefined],
      ["/doc/pi-1/page-search/", undefined, 9],
    ]);
  });

  it("searches among the documents of a docId list, a collectionId or a folderId", async () => {
    const sent = serve(searched);
    await client().search(["q1", "q2"], { docId: ["a", "b"] });
    await client().search(["q1", "q2"], { collectionId: "c-1" });
    await client().search(["q1", "q2"], { folderId: "f-1", recursive: true });
    const judged = sent.filter((r) => r.path === "/docs/search/");
    expect(judged.map((r) => r.json)).toEqual([
      {
        questions: ["q1", "q2"],
        document_ids: ["a", "b"],
        recursive: false,
      },
      { questions: ["q1", "q2"], collection_id: "c-1", recursive: false },
      { questions: ["q1", "q2"], folder_id: "f-1", recursive: true },
    ]);
  });

  it("refuses a name beside its earlier name, and pages it cannot read, and sends nothing", async () => {
    const sent = serve(() => ({}));
    const refused = [
      { docId: "d", document: "d" },
      { docId: ["a"], documents: ["a"] },
      { document: "d", documents: ["a"] },
      { collectionId: "c", collection: "c" },
      { folderId: "f", folder: "f" },
      { docId: "d", pages: "2-3", startPage: 2 },
      { docId: "d", pages: "3-" },
      { docId: "d", pages: "x" },
      { docId: "d", pages: 0 },
      { docId: "d", pages: [5, 7, 9] },
      { docId: "d", pages: [9, 3] },
      { docId: "d", pages: [2.5, 3] },
      { docId: ["a"], pages: "2-3" },
      { collectionId: "c", pages: 2 },
      { pages: "2-3" },
      { docId: "d", collectionId: "c" },
    ];
    for (const options of refused) {
      const error = await client()
        // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
        .search("q", options as any)
        .catch((e) => e);
      expect(error, JSON.stringify(options)).toBeInstanceOf(PageIndexError);
      expect(error.code).toBe("INVALID_INPUT");
    }
    expect(sent).toEqual([]);
  });

  it("judges documents by docId, collectionId and folderId, and still by the earlier names", async () => {
    const sent = serve(() => ({ id: "srch_1", results: [] }));
    const search = client();
    await search.searchDocuments("q", { docId: "a" });
    await search.searchDocuments("q", { docId: ["a", "b"] });
    await search.searchDocuments("q", { collectionId: "c-1" });
    await search.searchDocuments("q", { folderId: "f-1", recursive: true });
    await search.searchDocuments("q", { documentIds: ["a"], folder: "f-1" });
    expect(sent.map((r) => r.json)).toEqual([
      { questions: ["q"], document_ids: ["a"], recursive: false },
      { questions: ["q"], document_ids: ["a", "b"], recursive: false },
      { questions: ["q"], collection_id: "c-1", recursive: false },
      { questions: ["q"], folder_id: "f-1", recursive: true },
      {
        questions: ["q"],
        document_ids: ["a"],
        folder_id: "f-1",
        recursive: false,
      },
    ]);
    await expect(
      search.searchDocuments("q", { docId: ["a"], documentIds: ["a"] }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("uploads to a collectionId or a folderId, and is completed once it has waited", async () => {
    const sent = serve(({ path }) =>
      path === "/doc/"
        ? { doc_id: "pi-1", name: "report.pdf", status: "queued" }
        : { id: "pi-1", status: "completed" },
    );
    const search = client();
    const bytes = new Uint8Array([1, 2]);

    const waited = await search.upload(bytes, {
      fileName: "report.pdf",
      collectionId: "c-1",
    });
    const sentOnly = await search.upload(bytes, {
      fileName: "report.pdf",
      folderId: "f-1",
      wait: false,
    });

    expect(waited.status).toBe("completed");
    expect(sentOnly.status).toBe("queued");
    expect(sent.map((r) => [r.method, r.path, r.form])).toEqual([
      ["POST", "/doc/", { algorithm: "none", collection_id: "c-1" }],
      ["GET", "/doc/pi-1/metadata", undefined],
      ["POST", "/doc/", { algorithm: "none", folder_id: "f-1" }],
    ]);
    await expect(
      search.upload(bytes, { collectionId: "c-1", collection: "c-1" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("warns when a file is stored under another name", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      serve(() => ({ doc_id: "pi-1", name: "report_1.pdf", status: "queued" }));
      await client().upload(new Uint8Array([1]), {
        fileName: "report.pdf",
        wait: false,
      });
      expect(warn).toHaveBeenCalledWith(
        'Document "report.pdf" was stored as "report_1.pdf".',
      );

      warn.mockClear();
      serve(() => ({ doc_id: "pi-1", name: "report.pdf", status: "queued" }));
      await client().upload(new Uint8Array([1]), {
        fileName: "report.pdf",
        wait: false,
      });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});
