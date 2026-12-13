import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PageIndexClient } from "../src/client.js";
import { PageIndexError } from "../src/errors.js";
import { PageExtractClient } from "../src/page-extract.js";
import { type SentRequest, serve } from "./helpers.js";

vi.mock("../src/internal.js", async (original) => ({
  ...(await original<typeof import("../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function client() {
  return new PageExtractClient({ apiKey: "k", apiUrl: "https://api.test" });
}

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const object = { type: "object" };
let dir: string;
let samplePath: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pageindex-extract-"));
  samplePath = join(dir, "sample.pdf");
  await writeFile(samplePath, pdf);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answers in turn, one reply a request. */
function replies(...answers: unknown[]) {
  return serve(() => answers.shift());
}

describe("PageExtractClient.extract", () => {
  it("sends a file with its job and waits for the result", async () => {
    const done = {
      id: "ext_1",
      status: "completed",
      doc_id: null,
      extract_result: { total: 5 },
    };
    const sent = replies(
      [202, { id: "ext_1", status: "pending", doc_id: null }],
      { id: "ext_1", status: "running", doc_id: null },
      done,
    );
    const schema = {
      type: "object",
      properties: { total: { type: "number" } },
    };

    const job = await client().extract<{ total: number }>(
      { path: samplePath },
      schema,
      {
        model: "page-extract-2",
        pages: [3, 9],
        citeSources: "box",
        confidenceScores: true,
        systemPrompt: "Totals in USD.",
      },
    );

    expect(job).toEqual(done);
    expect(job.extract_result?.total).toBe(5);
    // No upload and no collection: the file goes with the job.
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/extract/"],
      ["GET", "/extract/ext_1/"],
      ["GET", "/extract/ext_1/"],
    ]);
    expect(sent[0]?.file).toEqual({ name: "sample.pdf", size: 4 });
    const { configuration, ...form } = sent[0]?.form ?? {};
    expect(form).toEqual({});
    expect(JSON.parse(configuration ?? "")).toEqual({
      data_schema: schema,
      model: "page-extract-2",
      target_pages: "3-9",
      cite_sources: "box",
      confidence_scores: true,
      system_prompt: "Totals in USD.",
    });
  });

  it("keeps the job until it is deleted with persistResults", async () => {
    const sent = serve(() => [202, { id: "ext_1", status: "pending" }]);
    await client().extract(pdf, object, { persistResults: true, wait: false });
    await client().extract("pi-1", object, {
      persistResults: true,
      wait: false,
    });
    await client().extract(pdf, object, { persistResults: false, wait: false });
    expect(sent.map((r) => r.form?.persist_results)).toEqual([
      "true",
      "true",
      undefined,
    ]);
  });

  it("rejects a file the server refuses, and does not wait", async () => {
    const sent = replies([400, { detail: "The PDF is encrypted." }]);
    const error = await client()
      .extract(pdf, object)
      .catch((e) => e);
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe("The PDF is encrypted.");
    expect(sent).toHaveLength(1);
  });

  it("extracts from an uploaded document", async () => {
    const sent = replies([202, { id: "ext_1", status: "pending" }]);

    const job = await client().extract("pi-1", object, {
      tier: "pro",
      pages: 3,
      wait: false,
    });

    expect(job).toEqual({ id: "ext_1", status: "pending" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.file).toBeUndefined();
    expect(sent[0]?.form?.doc_id).toBe("pi-1");
    expect(JSON.parse(sent[0]?.form?.configuration ?? "")).toEqual({
      data_schema: object,
      tier: "pro",
      target_pages: "3",
    });
  });

  it("refuses a file name or a schema that is not an object", async () => {
    const sent = serve(() => ({}));
    const fileName = await client()
      .extract("invoice.pdf", object)
      .catch((e) => e);
    expect(fileName.message).toMatch('pass { path: "invoice.pdf" }');
    const notSchema = await client()
      // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
      .extract("pi-1", "an invoice's total" as any)
      .catch((e) => e);
    expect(notSchema.message).toMatch("JSON Schema");
    expect(sent).toEqual([]);
  });

  it("refuses a document that is neither a doc_id nor a file, and sends nothing", async () => {
    const sent = serve(() => ({}));
    for (const document of [undefined, null, 42, {}, { path: 7 }]) {
      const error = await client()
        // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
        .extract(document as any, object)
        .catch((e) => e);
      expect(error, JSON.stringify(document)).toBeInstanceOf(PageIndexError);
      expect(error.code).toBe("INVALID_INPUT");
      expect(error.message).toMatch("bytes, a Blob or { path }");
    }
    expect(sent).toEqual([]);
  });

  it("waits for a document still processing", async () => {
    const notReady = [409, { detail: "The document's pages are not ready." }];
    const done = { id: "ext_1", status: "completed", extract_result: {} };
    let sent = replies(
      notReady,
      { status: "processing" },
      { status: "completed" },
      [202, done],
    );
    expect(await client().extract("pi-1", object)).toEqual(done);
    expect(sent.map((r: SentRequest) => [r.method, r.path])).toEqual([
      ["POST", "/extract/"],
      ["GET", "/doc/pi-1/metadata"],
      ["GET", "/doc/pi-1/metadata"],
      ["POST", "/extract/"],
    ]);

    // Without wait, and for a ready document with no pages, the refusal stands.
    replies(notReady);
    await expect(
      client().extract("pi-1", object, { wait: false }),
    ).rejects.toThrow("not ready");
    // Ready only at the timeout: no charged job is started.
    sent = replies(notReady, { status: "completed" });
    await expect(
      client().extract("pi-1", object, { timeout: 0 }),
    ).rejects.toThrow("ready only after the timeout");
    expect(sent.map((r: SentRequest) => r.method)).toEqual(["POST", "GET"]);
    sent = replies(notReady, { status: "completed" }, notReady);
    const error = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(error.statusCode).toBe(409);
    expect(sent).toHaveLength(3);
  });

  it("rejects when the job does not complete", async () => {
    const ends = (job: Record<string, unknown>) =>
      serve(({ method }) =>
        method === "POST"
          ? [202, { id: "ext_1", status: "pending" }]
          : { id: "ext_1", ...job },
      );

    ends({ status: "failed", error_message: "The PDF has no text." });
    const failed = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(failed).toBeInstanceOf(PageIndexError);
    expect(failed.message).toBe(
      "Extract job ext_1 failed: The PDF has no text.",
    );
    expect(failed.details.job.status).toBe("failed");

    ends({ status: "cancelled" });
    await expect(client().extract("pi-1", object)).rejects.toThrow(
      "ext_1 cancelled",
    );

    ends({ status: "running" });
    await expect(
      client().extract("pi-1", object, { timeout: -1 }),
    ).rejects.toThrow("still pending after");

    serve(() => [402, { detail: "Insufficient credits." }]);
    const outOfCredits = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(outOfCredits.statusCode).toBe(402);
  });

  it("names the job when reading it fails", async () => {
    serve(({ method }) =>
      method === "POST"
        ? [202, { id: "ext_1", status: "pending" }]
        : [502, { detail: "Bad gateway" }],
    );
    const badGateway = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(badGateway.message).toMatch("read extract job ext_1");
    expect(badGateway.statusCode).toBe(502);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          return new Response(
            JSON.stringify({ id: "ext_1", status: "pending" }),
            {
              status: 202,
            },
          );
        }
        throw new TypeError("fetch failed");
      }),
    );
    await expect(client().extract("pi-1", object)).rejects.toThrow(
      "read extract job ext_1",
    );
  });
});

describe("PageExtractClient.documents", () => {
  it("is the PageIndexClient given, and pageindex is the same", () => {
    const pageindex = new PageIndexClient({ apiKey: "k" });
    const client = new PageExtractClient({ client: pageindex });
    expect(client.documents).toBe(pageindex);
    expect(client.pageindex).toBe(pageindex);
  });
});

describe("PageExtractClient jobs", () => {
  it("waits for a job", async () => {
    const done = {
      id: "ext_1",
      status: "completed",
      extract_result: { total: 5 },
    };
    const sent = replies({ id: "ext_1", status: "running" }, done);
    expect(await client().waitExtract("ext_1")).toEqual(done);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/extract/ext_1/"],
      ["GET", "/extract/ext_1/"],
    ]);

    serve(() => ({ id: "ext_1", status: "cancelled" }));
    await expect(client().waitExtract("ext_1")).rejects.toThrow(
      "ext_1 cancelled",
    );
    serve(() => ({ id: "ext_1", status: "running" }));
    await expect(
      client().waitExtract("ext_1", { timeout: -1 }),
    ).rejects.toThrow("still running after");
  });

  it("lists, reads, cancels and deletes jobs", async () => {
    let sent = serve(() => ({ jobs: [], next: null }));
    const extractor = client();
    expect(await extractor.listExtracts()).toEqual({ jobs: [], next: null });
    expect(sent[0]?.path).toBe("/extracts/?limit=20");

    sent = serve(() => ({ id: "ext/1", status: "cancelled" }));
    await extractor.getExtract("ext/1");
    await extractor.cancelExtract("ext/1");
    await extractor.deleteExtract("ext/1");
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/extract/ext%2F1/"],
      ["POST", "/extract/ext%2F1/cancel/"],
      ["DELETE", "/extract/ext%2F1/"],
    ]);

    serve(() => [409, { detail: "already completed" }]);
    const error = await extractor.cancelExtract("ext/1").catch((e) => e);
    expect(error.message).toBe("already completed");
    expect(error.statusCode).toBe(409);
  });
});

describe("PageExtractClient pages, folders and job reads", () => {
  const pending = [202, { id: "ext_1", status: "pending" }];

  it("refuses pages it cannot read, and sends nothing", async () => {
    const sent = serve(() => ({}));
    for (const pages of [[5, 7, 9], [9, 3], [0, 3], 0, 2.5, "", "  "]) {
      const error = await client()
        // biome-ignore lint/suspicious/noExplicitAny: invalid on purpose
        .extract("pi-1", object, { pages: pages as any })
        .catch((e) => e);
      expect(error, JSON.stringify(pages)).toBeInstanceOf(PageIndexError);
      expect(error.code).toBe("INVALID_INPUT");
    }
    expect(sent).toEqual([]);
  });

  it("warns that collection is no longer used, and does not send it", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      const sent = serve(() => [202, { id: "ext_1", status: "pending" }]);
      await client().extract(pdf, object, { wait: false });
      expect(warn).not.toHaveBeenCalled();
      for (const placed of [
        { collection: "Invoices" },
        { collection: null },
        { collection: "Receipts" },
      ]) {
        await client().extract(pdf, object, { ...placed, wait: false });
      }
      // collection: null is no placement; the others warn once in a process.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(
        "extract(): collection is no longer used",
      );
      expect(warn.mock.calls[0]?.[0]).toMatch("getCollectionId(name)");
      expect(sent.map((r) => r.path)).toEqual(Array(4).fill("/extract/"));
      expect(
        sent.some((r) => r.form?.collection_id ?? r.form?.folder_id),
      ).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("reads a job again after a failed read: gives up on the third in a row, or at once on a 404", async () => {
    const failed = [500, { detail: "Server error." }];
    const answers: unknown[] = [
      pending,
      // One failed read: the GET and the two it is sent again.
      failed,
      failed,
      failed,
      { id: "ext_1", status: "completed", extract_result: {} },
    ];
    let sent = serve(() => answers.shift());
    expect((await client().extract("pi-1", object)).status).toBe("completed");
    expect(sent).toHaveLength(5);

    sent = serve(({ method }) => (method === "POST" ? pending : failed));
    const failing = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(failing.message).toMatch("read extract job ext_1");
    expect(failing.statusCode).toBe(500);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(9);

    sent = serve(({ method }) =>
      method === "POST" ? pending : [404, { detail: "Job not found." }],
    );
    const gone = await client()
      .extract("pi-1", object)
      .catch((e) => e);
    expect(gone.statusCode).toBe(404);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(1);
  });

  it("gives a job that failed, ran out of time or could not be read an error code", async () => {
    serve(({ method }) =>
      method === "POST" ? pending : { id: "ext_1", status: "failed" },
    );
    await expect(client().extract("pi-1", object)).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
    serve(() => ({ id: "ext_1", status: "running" }));
    await expect(
      client().waitExtract("ext_1", { timeout: -1 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    // Reads that fail outside the API, such as a lost connection.
    const offline = client();
    vi.spyOn(offline.documents.api, "getExtract")
      .mockResolvedValueOnce({ id: "ext_1", status: "running" } as never)
      .mockRejectedValue(new TypeError("fetch failed"));
    await expect(offline.waitExtract("ext_1")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("fetch failed"),
    });
  });
});
