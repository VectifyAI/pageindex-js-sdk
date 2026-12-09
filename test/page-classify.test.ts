import { afterEach, describe, expect, it, vi } from "vitest";
import { PageIndexError } from "../src/errors.js";
import { PageClassifyClient } from "../src/page-classify.js";
import { serve } from "./helpers.js";

vi.mock("../src/internal.js", async (original) => ({
  ...(await original<typeof import("../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function client() {
  return new PageClassifyClient({ apiKey: "k", apiUrl: "https://api.test" });
}

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answers in turn, one reply a request. */
function replies(...answers: unknown[]) {
  return serve(() => answers.shift());
}

describe("PageClassifyClient.classify", () => {
  it("sends a file with its job and waits for each page's type", async () => {
    const done = {
      id: "cls_1",
      status: "completed",
      doc_id: null,
      pages: [{ page: 3, type: null, confidence: 0.88 }],
      failed_pages: [],
    };
    const sent = replies(
      { id: "cls_1", status: "pending", doc_id: null },
      { id: "cls_1", status: "running", doc_id: null },
      done,
    );

    const job = await client().classify(
      pdf,
      { invoice: "A bill asking for payment", receipt: null },
      { granularity: "page", pages: [3, 9], fileName: "mixed.pdf" },
    );

    expect(job).toEqual(done);
    // No collection and no document: the file goes with the job.
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/classify/"],
      ["GET", "/classify/cls_1/"],
      ["GET", "/classify/cls_1/"],
    ]);
    expect(sent[0]?.file).toEqual({ name: "mixed.pdf", size: 4 });
    const { configuration, ...form } = sent[0]?.form ?? {};
    expect(form).toEqual({});
    expect(JSON.parse(configuration ?? "")).toEqual({
      types: [
        { name: "invoice", description: "A bill asking for payment" },
        { name: "receipt" },
      ],
      granularity: "page",
      target_pages: "3-9",
    });
  });

  it("classifies an uploaded document, waiting for its pages first", async () => {
    const done = {
      id: "cls_2",
      status: "completed",
      doc_id: "pi-1",
      type: "invoice",
      confidence: 0.96,
    };
    const notReady = [
      409,
      { detail: { message: "Not ready.", doc_id: "pi-1" } },
    ];
    const sent = replies(
      notReady,
      { id: "pi-1", status: "processing" },
      { id: "pi-1", status: "completed" },
      done,
    );

    expect(await client().classify("pi-1", ["invoice", "receipt"])).toEqual(
      done,
    );
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/classify/"],
      ["GET", "/doc/pi-1/metadata"],
      ["GET", "/doc/pi-1/metadata"],
      ["POST", "/classify/"],
    ]);
    expect(sent[3]?.form?.doc_id).toBe("pi-1");
    expect(sent[3]?.file).toBeUndefined();
    expect(JSON.parse(sent[3]?.form?.configuration ?? "")).toEqual({
      types: [{ name: "invoice" }, { name: "receipt" }],
      granularity: "document",
    });

    // Without waiting, a document not ready is the caller's to retry.
    replies(notReady);
    const error = await client()
      .classify("pi-1", ["invoice"], { wait: false })
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.statusCode).toBe(409);
  });

  it("keeps the job until it is deleted with persistResults", async () => {
    const sent = serve(() => ({ id: "cls_1", status: "pending" }));
    const options = { persistResults: true, wait: false };
    await client().classify(pdf, ["invoice"], options);
    await client().classify("pi-1", ["invoice"], options);
    await client().classify(pdf, ["invoice"], { wait: false });
    expect(sent.map((r) => r.form?.persist_results)).toEqual([
      "true",
      "true",
      undefined,
    ]);
  });

  it("rejects with the job when it fails", async () => {
    const failed = {
      id: "cls_4",
      status: "failed",
      doc_id: "pi-1",
      error_message: "The document could not be classified just now.",
    };
    replies({ id: "cls_4", status: "pending", doc_id: "pi-1" }, failed);

    const error = await client()
      .classify("pi-1", ["invoice"])
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.message).toBe(
      "Classify job cls_4 failed: The document could not be classified just now.",
    );
    expect(error.details).toEqual({ job: failed });
  });

  it("takes one name as one type", async () => {
    const sent = replies({ id: "cls_5", status: "pending", doc_id: "pi-1" });

    await client().classify("pi-1", "invoice", { wait: false });
    expect(JSON.parse(sent[0]?.form?.configuration ?? "").types).toEqual([
      { name: "invoice" },
    ]);
  });

  it("rejects with the job when it could not read some pages", async () => {
    const partial = {
      id: "cls_6",
      status: "completed",
      doc_id: "pi-1",
      type: "invoice",
      confidence: 0.95,
      failed_pages: [1, 2],
    };
    replies({ id: "cls_6", status: "pending", doc_id: "pi-1" }, partial);

    const error = await client()
      .classify("pi-1", ["invoice", "receipt"])
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.message).toBe(
      "Classify job cls_6 has pages it could not read: 1, 2. Its result leaves them out: read it with getClassify(jobId).",
    );
    expect(error.details).toEqual({ job: partial });

    // getClassify() returns it as it is.
    replies(partial);
    expect(await client().getClassify("cls_6")).toEqual(partial);
  });

  it("refuses a file name given as a doc_id", async () => {
    const sent = replies();
    const error = await client()
      .classify("scan.pdf", ["invoice"])
      .catch((e) => e);
    expect(error.code).toBe("INVALID_INPUT");
    expect(sent).toHaveLength(0);
  });

  it.each([
    ["no types", {}],
    ["an empty list", []],
    ["null", null],
    ["an empty name", ""],
    ["51 types", Array.from({ length: 51 }, (_, i) => `t${i}`)],
  ])("refuses %s as types before any request", async (_, types) => {
    const sent = replies();
    const error = await client()
      // biome-ignore lint/suspicious/noExplicitAny: invalid input on purpose
      .classify("pi-1", types as any)
      .catch((e) => e);
    expect(error.code).toBe("INVALID_INPUT");
    expect(sent).toHaveLength(0);
  });

  it.each([
    ["an empty string", ""],
    ["page 0", 0],
    ["a fraction", 1.5],
    ["a reversed range", [9, 3]],
  ])("refuses %s as pages before any request", async (_, pages) => {
    const sent = replies();
    const error = await client()
      // biome-ignore lint/suspicious/noExplicitAny: invalid input on purpose
      .classify("pi-1", ["invoice"], { pages: pages as any })
      .catch((e) => e);
    expect(error.code).toBe("INVALID_INPUT");
    expect(sent).toHaveLength(0);
  });
});

describe("PageIndexApi.createClassify", () => {
  it("takes docId or file, not both or neither", async () => {
    const sent = replies();
    const api = client().documents.api;
    const configuration = { types: [{ name: "invoice" }] };
    for (const options of [
      { configuration },
      { configuration, docId: "pi-1", file: new Blob([pdf]) },
    ]) {
      const error = await api.createClassify(options).catch((e) => e);
      expect(error.code).toBe("INVALID_INPUT");
    }
    expect(sent).toHaveLength(0);
  });
});

describe("PageClassifyClient types, folders and job reads", () => {
  const pending = { id: "cls_1", status: "pending", doc_id: "pi-1" };
  const failed = [500, { detail: "Server error." }];

  it("refuses one { name, description } as types: it could be one type or two", async () => {
    const sent = replies();
    for (const types of [
      { name: "invoice", description: "A bill" },
      { name: "invoice" },
      { description: "A bill" },
    ]) {
      const error = await client()
        .classify("pi-1", types)
        .catch((e) => e);
      expect(error.code).toBe("INVALID_INPUT");
      expect(error.message).toMatch("could be one type");
    }
    expect(sent).toHaveLength(0);

    // In a list, it is one type.
    const listed = replies(pending);
    await client().classify(
      "pi-1",
      [{ name: "invoice", description: "A bill" }],
      { wait: false },
    );
    expect(JSON.parse(listed[0]?.form?.configuration ?? "").types).toEqual([
      { name: "invoice", description: "A bill" },
    ]);
  });

  it("warns that collection and folderId are no longer used, and sends neither", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      const sent = replies(pending, pending);
      await client().classify(pdf, ["invoice"], {
        folderId: "f-1",
        collection: "Scans",
        wait: false,
      });
      await client().classify(pdf, ["invoice"], { wait: false });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(
        "classify(): collection and folderId are no longer used",
      );
      expect(sent.map((r) => [r.method, r.path])).toEqual([
        ["POST", "/classify/"],
        ["POST", "/classify/"],
      ]);
      const { configuration, ...form } = sent[0]?.form ?? {};
      expect(form).toEqual({});
    } finally {
      warn.mockRestore();
    }
  });

  it("deletes a job", async () => {
    const sent = serve(() => ({ id: "cls/1", deleted: true }));
    expect(await client().deleteClassify("cls/1")).toEqual({
      id: "cls/1",
      deleted: true,
    });
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["DELETE", "/classify/cls%2F1/"],
    ]);

    serve(() => [409, { detail: "Classify job cls_1 is still running." }]);
    const error = await client()
      .deleteClassify("cls_1")
      .catch((e) => e);
    expect(error.statusCode).toBe(409);
  });

  it("reads a job again after a failed read: gives up on the third in a row, or at once on a 404", async () => {
    let sent = replies(pending, failed, failed, failed, {
      ...pending,
      status: "completed",
      type: "invoice",
    });
    expect((await client().classify("pi-1", ["invoice"])).type).toBe(
      "invoice",
    );
    expect(sent).toHaveLength(5);

    sent = serve(({ method }) => (method === "POST" ? pending : failed));
    const failing = await client()
      .classify("pi-1", ["invoice"])
      .catch((e) => e);
    expect(failing.message).toMatch("read classify job cls_1");
    expect(failing.statusCode).toBe(500);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(9);

    sent = serve(({ method }) =>
      method === "POST" ? pending : [404, { detail: "Job not found." }],
    );
    const gone = await client()
      .classify("pi-1", ["invoice"])
      .catch((e) => e);
    expect(gone.statusCode).toBe(404);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(1);
  });

  it("gives a job that failed, left pages out, ran out of time or could not be read an error code", async () => {
    for (const job of [
      { status: "failed" },
      { status: "completed", failed_pages: [2] },
    ]) {
      replies(pending, { ...pending, ...job });
      await expect(
        client().classify("pi-1", ["invoice"]),
      ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    }
    serve(() => ({ ...pending, status: "running" }));
    await expect(
      client().waitClassify("cls_1", { timeout: -1 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    // Reads that fail outside the API, such as a lost connection.
    const offline = client();
    vi.spyOn(offline.documents.api, "getClassify")
      .mockResolvedValueOnce({ id: "cls_1", status: "running" } as never)
      .mockRejectedValue(new TypeError("fetch failed"));
    await expect(offline.waitClassify("cls_1")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("fetch failed"),
    });
  });
});
