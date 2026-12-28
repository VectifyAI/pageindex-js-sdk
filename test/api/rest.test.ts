import { afterEach, describe, expect, it, vi } from "vitest";
import { PageIndexApi } from "../../src/api/client.js";
import type {
  GetOutlineOptions,
  WaitOutlineOptions,
} from "../../src/api/types.js";
import { PageIndexClient } from "../../src/client.js";
import { resolveApiKey } from "../../src/env.js";
import { PageIndexError } from "../../src/errors.js";
import { sleep } from "../../src/internal.js";
import { serve } from "../helpers.js";

vi.mock("../../src/internal.js", async (original) => ({
  ...(await original<typeof import("../../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function api(folderScope?: string) {
  return new PageIndexApi({
    apiUrl: "https://api.test",
    apiKey: "k",
    folderScope,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("submitDocument", () => {
  it("stores a document in a collection without an index", async () => {
    const sent = serve(() => ({ doc_id: "pi-1", name: "a.pdf" }));

    const result = await api("f-scope").submitDocument(
      new Uint8Array([1, 2, 3]),
      "a.pdf",
      { collectionId: "c-1", metadata: { year: 2025 }, index: false },
    );

    expect(result).toEqual({ doc_id: "pi-1", name: "a.pdf" });
    expect(sent[0]?.path).toBe("/doc/");
    expect(sent[0]?.file).toEqual({ name: "a.pdf", size: 3 });
    expect(sent[0]?.form).toEqual({
      algorithm: "none",
      collection_id: "c-1",
      metadata: '{"year":2025}',
    });
  });

  it("uses the folder scope when no collection is given", async () => {
    const sent = serve(() => ({ doc_id: "pi-1" }));
    await api("f-scope").submitDocument(new Uint8Array([1]), "a.pdf");
    expect(sent[0]?.form).toEqual({ folder_id: "f-scope" });
  });

  it("rejects an empty folderId or collectionId before sending anything", async () => {
    const sent = serve(() => ({}));
    const calls = [
      () =>
        api("f-scope").submitDocument(new Uint8Array([1]), "a.pdf", {
          folderId: "",
        }),
      () =>
        api().submitDocument(new Uint8Array([1]), "a.pdf", {
          collectionId: "",
        }),
      () => api("f-scope").listDocuments({ folderId: "" }),
      () => api().listDocuments({ collectionId: "" }),
      () => api("f-scope").searchDocuments({ questions: ["q"], folderId: "" }),
      () => api().searchDocuments({ questions: ["q"], collectionId: "" }),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({
        code: "INVALID_INPUT",
        message: expect.stringContaining("is empty"),
      });
    }
    expect(sent).toEqual([]);
  });

  it("names the outline the upload builds", async () => {
    const sent = serve(() => ({ doc_id: "pi-1" }));
    await api().submitDocument(new Uint8Array([1]), "a.pdf", {
      outlineStructure: "hierarchical",
      tier: "pro",
    });
    expect(sent[0]?.form).toEqual({
      outline_structure: "hierarchical",
      tier: "pro",
    });
  });
});

describe("errors", () => {
  it("reads the message from the API's detail", async () => {
    serve(() => [409, { detail: "The document's pages are not ready." }]);
    const error = await api()
      .searchPages("d", { questions: ["q"] })
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.message).toBe("The document's pages are not ready.");
    expect(error.statusCode).toBe(409);

    // A detail or an error that is an object: its message, and the body kept.
    const detail = { message: "Still being read.", doc_id: "pi-7" };
    serve(() => [409, { detail }]);
    const stored = await api()
      .searchPages("d", { questions: ["q"] })
      .catch((e) => e);
    expect(stored.message).toBe("Still being read.");
    expect(stored.details.detail).toEqual(detail);
    serve(() => [
      400,
      {
        detail: "Bad",
        error: { type: "invalid_request", message: "Bad page range." },
      },
    ]);
    const invalid = await api()
      .searchPages("d", { questions: ["q"] })
      .catch((e) => e);
    expect(invalid.message).toBe("Bad page range.");
  });

  it("names a 403 by the API's error code", async () => {
    const refused = async (code: string | null, detail: string) => {
      serve(() => [
        403,
        { detail, error: { type: "permission_error", code, message: detail } },
      ]);
      return api()
        .listCollections()
        .catch((e) => e);
    };
    const invalid = await refused(null, "Invalid API key");
    expect(invalid.code).toBe("FORBIDDEN");
    expect(invalid.statusCode).toBe(403);
    expect(invalid.message).toBe("Invalid API key");
    expect((await refused("page_limit_reached", "Limit")).code).toBe(
      "PLAN_REQUIRED",
    );
    expect((await refused("subscription_required", "Subscribe")).code).toBe(
      "SUBSCRIPTION_REQUIRED",
    );
    // A body without the error object.
    serve(() => [403, { detail: "Forbidden" }]);
    expect(
      (
        await api()
          .listCollections()
          .catch((e) => e)
      ).code,
    ).toBe("FORBIDDEN");
  });

  it("names a 402 USAGE_LIMIT_REACHED", async () => {
    serve(() => [402, { detail: "Insufficient credits." }]);
    const error = await api()
      .searchDocuments({ questions: ["q"] })
      .catch((e) => e);
    expect(error.code).toBe("USAGE_LIMIT_REACHED");
  });
});

describe("search", () => {
  it("sends a page search and leaves out what is not set", async () => {
    const sent = serve(() => ({ id: "s" }));
    await api().searchPages("pi/1", {
      questions: ["q"],
      startPage: 2,
      endPage: 21,
    });
    expect(sent[0]).toMatchObject({
      method: "POST",
      path: "/doc/pi%2F1/page-search/",
      json: {
        questions: ["q"],
        include_text: false,
        start_page: 2,
        end_page: 21,
      },
    });
  });

  it("sends a document search", async () => {
    const sent = serve(() => ({ id: "s" }));
    await api().searchDocuments({
      questions: ["a", "b"],
      documentIds: ["d1"],
      folderId: "f-1",
      recursive: true,
      metadataFilter: { year: 2025 },
      topK: 5,
    });
    expect(sent[0]).toMatchObject({
      method: "POST",
      path: "/docs/search/",
      json: {
        questions: ["a", "b"],
        document_ids: ["d1"],
        folder_id: "f-1",
        recursive: true,
        metadata_filter: { year: 2025 },
        top_k: 5,
      },
    });
  });
});

describe("extract jobs", () => {
  it("creates, reads, lists, cancels and deletes jobs", async () => {
    const sent = serve(({ method }) =>
      method === "POST" ? [202, { id: "ext/1" }] : { id: "ext/1" },
    );
    const client = api();
    const configuration = {
      data_schema: { type: "object" },
      tier: "pro" as const,
    };

    await client.createExtract({ docId: "pi-1", configuration });
    await client.getExtract("ext/1");
    await client.listExtracts({ limit: 5, after: "ext_0" });
    await client.cancelExtract("ext/1");
    await client.deleteExtract("ext/1");

    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/extract/"],
      ["GET", "/extract/ext%2F1/"],
      ["GET", "/extracts/?limit=5&after=ext_0"],
      ["POST", "/extract/ext%2F1/cancel/"],
      ["DELETE", "/extract/ext%2F1/"],
    ]);
    expect(sent[0]?.form).toEqual({
      configuration: JSON.stringify(configuration),
      doc_id: "pi-1",
    });
  });
});

describe("collections and outlines", () => {
  it("lists, creates and deletes collections, and builds an outline", async () => {
    const sent = serve(() => ({}));
    const client = api();
    await client.listCollections();
    await client.createCollection({ name: "Invoices" });
    await client.deleteCollection("c/1");
    await client.buildOutline("pi-1");
    await client.buildOutline("pi-1", "hierarchical");
    await client.buildOutline("pi-1", undefined, { tier: "pro" });
    await client.buildOutlineIndex("pi-1");
    await client.getOutline("pi-1");
    await client.getOutline("pi-1", { format: "text" });
    await client.getOutline("pi-1", { format: "json" });
    await client.getOutline("pi-1", new AbortController().signal);
    expect(sent.map((r) => [r.method, r.path, r.json])).toEqual([
      ["GET", "/collections/", undefined],
      ["POST", "/collection/", { name: "Invoices" }],
      ["DELETE", "/collection/c%2F1/", undefined],
      ["POST", "/doc/pi-1/index", undefined],
      ["POST", "/doc/pi-1/index", { outline_structure: "hierarchical" }],
      ["POST", "/doc/pi-1/index", { tier: "pro" }],
      ["POST", "/doc/pi-1/index", undefined],
      ["GET", "/doc/pi-1/?type=outline&format=text", undefined],
      ["GET", "/doc/pi-1/?type=outline&format=text", undefined],
      ["GET", "/doc/pi-1/?type=outline", undefined],
      ["GET", "/doc/pi-1/?type=outline&format=text", undefined],
    ]);
  });

  it("takes outline options typed as their exported types, the format chosen at run time", async () => {
    const sent = serve(() => ({
      id: "otl_1",
      status: "completed",
      index_status: "completed",
      result: { pages: 1, outline: [] },
    }));
    const read: GetOutlineOptions = { format: "json" };
    const wait: WaitOutlineOptions = { format: "json" };
    const job: { format?: "json" | "text" } = { format: "json" };
    const client = api();
    await client.getOutline("pi-1", read);
    await client.waitOutline("pi-1", undefined, wait);
    await client.getOutlineJob("otl_1", job);
    expect(sent.map((r) => r.path)).toEqual([
      "/doc/pi-1/?type=outline",
      "/doc/pi-1/?type=outline",
      "/outline/otl_1/",
    ]);
  });

  it("gives a hierarchical outline as the flat one, and refuses a flat one as hierarchical", async () => {
    const outline = [
      { title: "Our Company", level: 1, page: 4 },
      { title: "Our  Markets", level: 2, page: 5 },
      { title: "Data Center", level: 2, page: 5 },
    ];
    let sent = serve(() => ({
      doc_id: "pi-1",
      outline_structure: "hierarchical",
      tier: "standard",
      result: { pages: 9, outline },
    }));
    const flat = await api().getOutline("pi-1", {
      outlineStructure: "flat",
      format: "json",
    });
    expect(flat.outline_structure).toBe("flat");
    expect(flat.result?.outline[0]).toEqual({ title: "Our Company", page: 4 });
    const text = await api().getOutline("pi-1", { outlineStructure: "flat" });
    expect(text.result?.outline).toBe(
      "p.4 Our Company\np.5 Our Markets|Data Center",
    );
    const nested = await api().getOutline("pi-1", {
      outlineStructure: "hierarchical",
      format: "text",
    });
    expect(nested.result?.outline).toBe(
      "Our Company p.4\n    Our Markets p.5\n    Data Center p.5",
    );
    // The JSON is fetched and rendered here, to strip the levels first.
    expect(sent.map((r) => r.path)).toEqual(
      Array(3).fill("/doc/pi-1/?type=outline"),
    );

    sent = serve(() => ({
      doc_id: "pi-1",
      outline_structure: "flat",
      result: { pages: 9, outline: [] },
    }));
    await expect(
      api().getOutline("pi-1", { outlineStructure: "hierarchical" }),
    ).rejects.toThrow('buildOutline(docId, "hierarchical")');
  });
});

describe("outline jobs", () => {
  it("sends a PDF with its job, reads it as text, and deletes it", async () => {
    const sent = serve((r) =>
      r.method === "POST"
        ? [202, { id: "otl_1", status: "pending" }]
        : { id: "otl_1", deleted: true },
    );
    const client = api("f-scope");
    const job = await client.createOutline({
      file: new Blob([new Uint8Array([1, 2])]),
      outlineStructure: "hierarchical",
      tier: "pro",
    });
    expect(job.id).toBe("otl_1");
    await client.getOutlineJob("otl_1");
    await client.getOutlineJob("otl_1", { format: "json" });
    await client.deleteOutlineJob("otl_1");
    expect(sent.map((r) => [r.method, r.path, r.form])).toEqual([
      [
        "POST",
        "/outline/",
        { outline_structure: "hierarchical", tier: "pro" },
      ],
      ["GET", "/outline/otl_1/?format=text", undefined],
      ["GET", "/outline/otl_1/", undefined],
      ["DELETE", "/outline/otl_1/", undefined],
    ]);
    // No folder scope: the PDF is not kept as a document.
    expect(sent[0]?.file).toEqual({ name: "document.pdf", size: 2 });
  });
});

describe("waitDocument", () => {
  it("polls until the document is completed", async () => {
    const statuses = ["queued", "processing", "completed"];
    const sent = serve(() => ({ id: "pi-1", status: statuses.shift() }));
    const doc = await api().waitDocument("pi-1");
    expect(doc.status).toBe("completed");
    expect(sent).toHaveLength(3);
  });

  it("rejects when the processing failed", async () => {
    serve(() => ({ id: "pi-1", status: "failed" }));
    await expect(api().waitDocument("pi-1")).rejects.toThrow(
      "Document processing failed",
    );
  });

  it("rejects at once on a 404, and after three poll failures", async () => {
    let sent = serve(() => [404, { detail: "Document not found." }]);
    await expect(api().waitDocument("pi-1")).rejects.toThrow(
      "Document not found.",
    );
    expect(sent).toHaveLength(1);

    sent = serve(() => [503, { detail: "try again" }]);
    await expect(api().waitDocument("pi-1")).rejects.toThrow(
      "Could not poll document status",
    );
    // Three polls, each sent three times: the first try and two retries.
    expect(sent).toHaveLength(9);
  });

  it("never sleeps past its timeout", async () => {
    const statuses = ["processing", "completed"];
    serve(() => ({ id: "pi-1", status: statuses.shift() }));
    vi.mocked(sleep).mockClear();
    await api().waitDocument("pi-1", { timeout: 500 });
    expect(vi.mocked(sleep).mock.calls[0]?.[0]).toBeLessThanOrEqual(500);
  });

  it("rejects once the timeout has passed", async () => {
    serve(() => ({ id: "pi-1", status: "processing" }));
    await expect(api().waitDocument("pi-1", { timeout: 0 })).rejects.toThrow(
      "Timed out after 0s",
    );
  });
});

describe("waitOutline", () => {
  it("polls until the outline is built, and returns it", async () => {
    const statuses = ["queued", "processing", "completed"];
    const sent = serve(() => ({
      doc_id: "pi-1",
      index_status: statuses.shift(),
      outline_structure: "hierarchical",
      tier: "standard",
      result: { pages: 2, outline: [] },
    }));
    const read = await api().waitOutline("pi-1", "hierarchical");
    expect(read.result?.pages).toBe(2);
    expect(sent.map((r) => r.path)).toEqual(
      Array(3).fill("/doc/pi-1/?type=outline&format=text"),
    );
    statuses.push("completed");
    await api().waitOutline("pi-1", "hierarchical", { format: "json" });
    expect(sent[3]?.path).toBe("/doc/pi-1/?type=outline");
  });

  it("rejects when the build failed, kept another outline, or ran out of time", async () => {
    serve(() => ({ doc_id: "pi-1", index_status: "failed" }));
    await expect(api().waitOutline("pi-1")).rejects.toThrow(
      "could not be built",
    );

    serve(() => ({
      doc_id: "pi-1",
      index_status: "completed",
      outline_structure: "flat",
      tier: "standard",
    }));
    await expect(api().waitOutline("pi-1", "hierarchical")).rejects.toThrow(
      "kept the outline the document had",
    );
    await expect(api().waitOutline("pi-1", "flat")).resolves.toMatchObject({
      outline_structure: "flat",
    });

    serve(() => ({ doc_id: "pi-1", index_status: "processing" }));
    await expect(
      api().waitOutline("pi-1", undefined, { timeout: 0 }),
    ).rejects.toThrow("Timed out after 0s");
  });

  it("polls again on a missing or unknown index_status, and takes a hierarchical outline as the flat one", async () => {
    const answers = [
      { doc_id: "pi-1", status: "processing" },
      { doc_id: "pi-1", index_status: "pending" },
      {
        doc_id: "pi-1",
        index_status: "completed",
        outline_structure: "hierarchical",
        tier: "standard",
      },
    ];
    const sent = serve(() => answers.shift());
    await expect(api().waitOutline("pi-1", "flat")).resolves.toMatchObject({
      outline_structure: "hierarchical",
    });
    expect(sent).toHaveLength(3);
  });

  it("takes an outline of the tier asked for or a higher one", async () => {
    let tier: string | null = "standard";
    serve(() => ({
      doc_id: "pi-1",
      index_status: "completed",
      outline_structure: "flat",
      tier,
    }));
    await expect(
      api().waitOutline("pi-1", "flat", { tier: "lite" }),
    ).resolves.toMatchObject({ tier: "standard" });
    await expect(
      api().waitOutline("pi-1", "flat", { tier: "pro" }),
    ).rejects.toThrow("not pro");
    tier = "lite";
    await expect(api().waitOutline("pi-1", "flat")).rejects.toThrow(
      "of tier lite, not standard",
    );
    tier = null;
    await expect(
      api().waitOutline("pi-1", undefined, { tier: "lite" }),
    ).rejects.toThrow("of tier none");
  });

  it("rejects at once when the document has no outline being built", async () => {
    const sent = serve(() => ({ doc_id: "pi-1", index_status: "skipped" }));
    await expect(api().waitOutline("pi-1")).rejects.toThrow(
      "none is being built",
    );
    expect(sent).toHaveLength(1);
  });

  it("goes on after a failed poll, and rejects at once on a 404 or after three poll failures", async () => {
    const answers: unknown[] = [
      // One poll fails: the first try and two retries.
      [503, { detail: "try again" }],
      [503, { detail: "try again" }],
      [503, { detail: "try again" }],
      {
        doc_id: "pi-1",
        index_status: "completed",
        outline_structure: "flat",
        tier: "standard",
      },
    ];
    serve(() => answers.shift());
    await expect(api().waitOutline("pi-1", "flat")).resolves.toMatchObject({
      index_status: "completed",
    });

    let sent = serve(() => [404, { detail: "Document not found." }]);
    await expect(api().waitOutline("pi-1")).rejects.toThrow(
      "Document not found.",
    );
    expect(sent).toHaveLength(1);

    sent = serve(() => [503, { detail: "try again" }]);
    await expect(api().waitOutline("pi-1")).rejects.toThrow(
      "Could not poll the outline status",
    );
    expect(sent).toHaveLength(9);
  });
});

describe("API key", () => {
  it("reads PAGEINDEX_API_KEY first, then the product's own key", () => {
    vi.stubEnv("PAGEINDEX_API_KEY", "");
    vi.stubEnv("PAGEINDEX_SEARCH_API_KEY", "search");
    vi.stubEnv("PAGEINDEX_EXTRACT_API_KEY", "extract");
    expect(resolveApiKey(undefined)).toBe("search");
    expect(resolveApiKey(undefined, "PAGEINDEX_EXTRACT_API_KEY")).toBe(
      "extract",
    );
    vi.stubEnv("PAGEINDEX_API_KEY", "main");
    expect(resolveApiKey(undefined, "PAGEINDEX_EXTRACT_API_KEY")).toBe("main");
    expect(resolveApiKey("passed")).toBe("passed");
  });

  it("refuses a client without a key", () => {
    vi.stubEnv("PAGEINDEX_API_KEY", "");
    vi.stubEnv("PAGEINDEX_SEARCH_API_KEY", "");
    vi.stubEnv("PAGEINDEX_EXTRACT_API_KEY", "");
    expect(() => new PageIndexClient()).toThrow("No API key");
  });
});

describe("pageImage", () => {
  it("downloads the page from its presigned URL, without the API key", async () => {
    const sent: { url: string; headers?: HeadersInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        sent.push({ url: String(input), headers: init?.headers });
        if (String(input).startsWith("https://api.test")) {
          return Response.json({
            images: [{ page: 3, url: "https://bucket.test/page-3.jpg" }],
          });
        }
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]));
      }),
    );

    const image = await api().pageImage("pi-1", 3);

    expect(image).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(sent).toEqual([
      {
        url: "https://api.test/doc/pi-1/images?start=3&end=3",
        headers: { api_key: "k" },
      },
      { url: "https://bucket.test/page-3.jpg", headers: undefined },
    ]);
  });

  it("rejects a page with no URL, which the server gives when signing fails, as SERVICE_UNAVAILABLE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ images: [{ page: 3, url: null }] })),
    );

    for (const call of [
      api().pageImage("pi-1", 3),
      api().pageImageUrl("pi-1", 3),
    ]) {
      const error = await call.catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      expect((error as PageIndexError).statusCode).toBeUndefined();
    }
  });

  it("gives the page's URL with pageImageUrl(), and getPageImage(), its earlier name", async () => {
    const sent = serve(() => ({
      images: [{ page: 3, url: "https://bucket.test/page-3.jpg" }],
    }));
    expect(await api().pageImageUrl("pi/1", 3)).toBe(
      "https://bucket.test/page-3.jpg",
    );
    expect(await api().getPageImage("pi/1", 3)).toBe(
      "https://bucket.test/page-3.jpg",
    );
    expect(sent.map((r) => r.path)).toEqual([
      "/doc/pi%2F1/images?start=3&end=3",
      "/doc/pi%2F1/images?start=3&end=3",
    ]);
  });

  it("reads images on older servers without retrying a missing document", async () => {
    const link = "https://bucket.test/page.jpg";
    const sent = serve(({ path }) => {
      if (path === "/doc/s3/pi%2F1/images?start=3&end=3") {
        return { images: [{ page: 3, url: link }] };
      }
      if (path.startsWith("/doc/s3/pi%2F1/images/region?")) return "crop";
      return [404, { detail: "Not Found" }];
    });
    expect(await api().pageImageUrl("pi/1", 3)).toBe(link);
    await api().pageImage("pi/1", 3, { box: [0, 0, 1, 1] });
    expect(sent.at(-1)?.path).toBe(
      "/doc/s3/pi%2F1/images/region?page=3&box=0%2C0%2C1%2C1",
    );

    const missing = serve(() => [404, { detail: "Document not found." }]);
    await expect(api().pageImageUrl("missing", 3)).rejects.toMatchObject({
      message: "Document not found.",
      statusCode: 404,
    });
    expect(missing).toHaveLength(1);
  });

  it("renders a box of the page with the API key, and passes on a 422", async () => {
    const sent: { url: string; headers?: HeadersInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        sent.push({ url: String(input), headers: init?.headers });
        return new Response(new Uint8Array([0xff, 0xd8]));
      }),
    );

    const crop = await api().pageImage("pi-1", 12, {
      box: [0.1, 0.4, 0.9, 0.7],
    });

    expect(crop).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(sent).toHaveLength(1);
    const url = new URL(sent[0]?.url ?? "");
    expect(url.pathname).toBe("/doc/pi-1/images/region");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: "12",
      box: "0.1,0.4,0.9,0.7",
    });
    expect(sent[0]?.headers).toEqual({ api_key: "k" });

    // The box as tools.zoomPage() takes it asks for the same region
    await api().pageImage("pi-1", 12, {
      box: { x0: 0.1, y0: 0.4, x1: 0.9, y1: 0.7 },
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.url).toBe(sent[0]?.url);

    serve(() => [422, { detail: "box must be four numbers from 0 to 1." }]);
    const error = await api()
      .pageImage("pi-1", 12, { box: [0.9, 0.4, 0.1, 0.7] })
      .catch((e) => e);
    expect(error.statusCode).toBe(422);
    expect(error.message).toBe("box must be four numbers from 0 to 1.");
  });

  it("still takes a signal in place of the options", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        signals.push(init?.signal);
        return String(input).startsWith("https://api.test")
          ? Response.json({
              images: [{ page: 1, url: "https://bucket.test/page-1.jpg" }],
            })
          : new Response(new Uint8Array([0xff]));
      }),
    );
    await api().pageImage("pi-1", 1, controller.signal);
    expect(signals).toEqual([controller.signal, controller.signal]);
  });
});

describe("folders and collections", () => {
  it("deletes a folder, with the counts the server gives", async () => {
    const deleted = {
      folder_id: "f/1",
      deleted: true,
      deleted_documents: 2,
      deleted_folders: 1,
      surviving_folders: 0,
    };
    const sent = serve(() => deleted);
    expect(await api().deleteFolder("f/1")).toEqual(deleted);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["DELETE", "/folder/f%2F1/"],
    ]);
  });

  it("adds up a delete's counts when a server error cut it short", async () => {
    const answers: unknown[] = [
      [500, { detail: { deleted_documents: 3, deleted_folders: 1 } }],
      { folder_id: "f-1", deleted: true, deleted_documents: 2 },
    ];
    let sent = serve(() => answers.shift());
    expect(await api().deleteFolder("f-1")).toEqual({
      folder_id: "f-1",
      deleted: true,
      deleted_documents: 5,
      deleted_folders: 1,
    });
    expect(sent).toHaveLength(2);

    sent = serve(() => [500, { detail: { deleted_documents: 1 } }]);
    const failed = await api()
      .deleteCollection("c-1")
      .catch((e) => e);
    expect(sent).toHaveLength(3);
    expect(failed).toBeInstanceOf(PageIndexError);
    expect(failed.statusCode).toBe(500);
    expect(failed.message).toMatch('Over 3 tries: {"deleted_documents":3}.');

    // A document still processing: the 409 is the answer, sent once.
    sent = serve(() => [409, { detail: "A document is still processing." }]);
    const busy = await api()
      .deleteCollection("c-1")
      .catch((e) => e);
    expect(busy.statusCode).toBe(409);
    expect(sent).toHaveLength(1);
  });

  it("finds a collection by its ID, and its ID by its name in any case, outer spaces ignored", async () => {
    const collections = [
      { id: "c-1", name: "Annual Reports", description: null },
      { id: "c-2", name: "Invoices", description: null },
      { id: "c-3", name: " Receipts ", description: null },
    ];
    serve(() => ({ collections, total: 3 }));
    expect(await api().getCollectionId(" annual reports ")).toBe("c-1");
    expect(await api().getCollectionId("receipts")).toBe("c-3");
    expect(await api().getCollection("c-2")).toEqual(collections[1]);
    await expect(api().getCollectionId("Payslips")).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
    await expect(api().getCollection("c-4")).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("lists a collection's documents, by their metadata too", async () => {
    const sent = serve(() => ({ documents: [], total: 0, limit: 50, offset: 0 }));
    await api("f-scope").listDocuments({
      collectionId: "c-1",
      metadataFilter: { year: 2025 },
    });
    await api("f-scope").listDocuments();
    expect(sent.map((r) => r.path)).toEqual([
      `/docs?collection_id=c-1&metadata_filter=${encodeURIComponent('{"year":2025}')}`,
      "/docs?folder_id=f-scope",
    ]);
  });
});

describe("searchDocuments and the folder scope", () => {
  it("searches the folder scope's documents when no other scope is named", async () => {
    const sent = serve(() => ({ id: "s", results: [] }));
    const scoped = api("f-scope");
    await scoped.searchDocuments({ questions: ["q"] });
    await scoped.searchDocuments({ questions: ["q"], collectionId: "c-1" });
    await scoped.searchDocuments({ questions: ["q"], documentIds: ["a"] });
    await scoped.searchDocuments({ questions: ["q"], folderId: "f-2" });
    expect(sent.map((r) => r.json?.folder_id)).toEqual([
      "f-scope",
      undefined,
      undefined,
      "f-2",
    ]);
  });

  it("takes a null collectionId from JS as none", async () => {
    const sent = serve(() => ({ documents: [] }));
    // biome-ignore lint/suspicious/noExplicitAny: null from JS on purpose
    await api("f-scope").listDocuments({ collectionId: null as any });
    expect(sent[0]?.path).toBe("/docs?folder_id=f-scope");
  });

  it("follows the client's setFolderScope()", async () => {
    const sent = serve(() => ({ documents: [] }));
    const client = new PageIndexClient({
      apiKey: "k",
      apiUrl: "https://api.test",
      folderScope: "f-a",
    });
    await client.setFolderScope("f-b");
    await client.api.listDocuments();
    expect(sent[0]?.path).toBe("/docs?folder_id=f-b");
  });
});
