import { afterEach, describe, expect, it, vi } from "vitest";
import { PageIndexError } from "../src/errors.js";
import { PageSplitClient } from "../src/page-split.js";
import { serve } from "./helpers.js";

vi.mock("../src/internal.js", async (original) => ({
  ...(await original<typeof import("../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function client() {
  return new PageSplitClient({ apiKey: "k", apiUrl: "https://api.test" });
}

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answers in turn, one reply a request. */
function replies(...answers: unknown[]) {
  return serve(() => answers.shift());
}

describe("PageSplitClient.split", () => {
  it("sends a file with its job and waits for its documents", async () => {
    const done = {
      id: "spl_1",
      status: "completed",
      doc_id: null,
      documents: [
        { start_page: 1, end_page: 3, type: "Form 1040" },
        {
          start_page: 4,
          end_page: 5,
          type: "Schedule K-1",
          identifier: "ABC Partners LP",
        },
        { start_page: 6, end_page: 6, type: null },
      ],
      usage: { pages: 6, credits: 3 },
    };
    const sent = replies(
      { id: "spl_1", status: "pending", doc_id: null },
      { id: "spl_1", status: "running", doc_id: null },
      done,
    );

    const job = await client().split(
      pdf,
      [
        { name: "Form 1040", description: "An individual return" },
        { name: "Schedule K-1", identifier_key: "the partner the K-1 is for" },
        "W-2",
      ],
      { rules: "One return a taxpayer.", fileName: "returns.pdf" },
    );

    expect(job).toEqual(done);
    // No collection and no document: the file goes with the job.
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/split/"],
      ["GET", "/split/spl_1/"],
      ["GET", "/split/spl_1/"],
    ]);
    expect(sent[0]?.file).toEqual({ name: "returns.pdf", size: 4 });
    const { configuration, ...form } = sent[0]?.form ?? {};
    expect(form).toEqual({});
    expect(JSON.parse(configuration ?? "")).toEqual({
      types: [
        { name: "Form 1040", description: "An individual return" },
        { name: "Schedule K-1", identifier_key: "the partner the K-1 is for" },
        { name: "W-2" },
      ],
      rules: "One return a taxpayer.",
    });
  });

  it("splits an uploaded document without types, waiting for its pages first", async () => {
    const done = {
      id: "spl_2",
      status: "completed",
      doc_id: "pi-1",
      documents: [{ start_page: 1, end_page: 2, type: null }],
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

    expect(await client().split("pi-1")).toEqual(done);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/split/"],
      ["GET", "/doc/pi-1/metadata"],
      ["GET", "/doc/pi-1/metadata"],
      ["POST", "/split/"],
    ]);
    expect(sent[3]?.form).toEqual({ configuration: "{}", doc_id: "pi-1" });
    expect(sent[3]?.file).toBeUndefined();

    // Without waiting, a document not ready is the caller's to retry.
    replies(notReady);
    const error = await client()
      .split("pi-1", null, { wait: false })
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.statusCode).toBe(409);
  });

  it("keeps the job until it is deleted with persistResults", async () => {
    const sent = serve(() => ({ id: "spl_1", status: "pending" }));
    await client().split(pdf, null, { persistResults: true, wait: false });
    await client().split("pi-1", null, { persistResults: true, wait: false });
    await client().split(pdf, null, { wait: false });
    expect(sent.map((r) => r.form?.persist_results)).toEqual([
      "true",
      "true",
      undefined,
    ]);
  });

  it("rejects with the job when it fails", async () => {
    const failed = {
      id: "spl_4",
      status: "failed",
      doc_id: "pi-1",
      error_message: "The document could not be split just now; try again.",
    };
    replies({ id: "spl_4", status: "pending", doc_id: "pi-1" }, failed);

    const error = await client()
      .split("pi-1", "invoice")
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.message).toBe(
      "Split job spl_4 failed: The document could not be split just now; try again.",
    );
    expect(error.details).toEqual({ job: failed });
  });

  it("takes one name as one type, and { name: description } by name", async () => {
    const sent = replies(
      { id: "spl_5", status: "pending", doc_id: "pi-1" },
      { id: "spl_6", status: "pending", doc_id: "pi-1" },
    );

    await client().split("pi-1", "invoice", { wait: false });
    await client().split(
      "pi-1",
      { invoice: "A bill", receipt: null },
      { wait: false },
    );

    expect(JSON.parse(sent[0]?.form?.configuration ?? "").types).toEqual([
      { name: "invoice" },
    ]);
    expect(JSON.parse(sent[1]?.form?.configuration ?? "").types).toEqual([
      { name: "invoice", description: "A bill" },
      { name: "receipt" },
    ]);
  });

  it.each([
    ["one type written as types by name", { name: "Schedule K-1" }],
    ["a type field among the names", { invoice: null, identifier: "x" }],
    ["options in place of types", { rules: "Keep each form with its return." }],
    ["101 types", Array.from({ length: 101 }, (_, i) => `t${i}`)],
    ["a null type in a list", ["invoice", null]],
    ["a type with an empty name", [{ name: " " }]],
    ["a number", 5],
  ])("refuses %s before sending it", async (_, types) => {
    const sent = replies();
    const error = await client()
      // biome-ignore lint/suspicious/noExplicitAny: invalid input on purpose
      .split("pi-1", types as any)
      .catch((e) => e);
    expect(error.code).toBe("INVALID_INPUT");
    expect(sent).toHaveLength(0);
  });

  it("refuses a file name given as a doc_id", async () => {
    const sent = replies();
    const error = await client()
      .split("returns.pdf", ["invoice"])
      .catch((e) => e);
    expect(error.code).toBe("INVALID_INPUT");
    expect(sent).toHaveLength(0);
  });
});

describe("PageIndexApi.createSplit", () => {
  it("takes docId or file, not both or neither", async () => {
    const sent = replies();
    const api = client().documents.api;
    const configuration = {};
    for (const options of [
      { configuration },
      { configuration, docId: "pi-1", file: new Blob([pdf]) },
      // A caller without types may pass null: it is no docId, not "null".
      { configuration, docId: null as unknown as string },
    ]) {
      const error = await api.createSplit(options).catch((e) => e);
      expect(error.code).toBe("INVALID_INPUT");
    }
    expect(sent).toHaveLength(0);
  });
});

describe("PageSplitClient folders and job reads", () => {
  const pending = { id: "spl_1", status: "pending", doc_id: "pi-1" };
  const failed = [500, { detail: "Server error." }];

  it("warns that collection is no longer used, and does not send it", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      const sent = replies(pending, pending);
      await client().split(pdf, ["Form 1040"], {
        collection: "Returns",
        wait: false,
      });
      await client().split(pdf, ["Form 1040"], { wait: false });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(
        "split(): collection is no longer used",
      );
      expect(sent.map((r) => [r.method, r.path])).toEqual([
        ["POST", "/split/"],
        ["POST", "/split/"],
      ]);
      const { configuration, ...form } = sent[0]?.form ?? {};
      expect(form).toEqual({});
    } finally {
      warn.mockRestore();
    }
  });

  it("deletes a job", async () => {
    const sent = serve(() => ({ id: "spl/1", deleted: true }));
    expect(await client().deleteSplit("spl/1")).toEqual({
      id: "spl/1",
      deleted: true,
    });
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["DELETE", "/split/spl%2F1/"],
    ]);

    serve(() => [409, { detail: "Split job spl_1 is still running." }]);
    const error = await client()
      .deleteSplit("spl_1")
      .catch((e) => e);
    expect(error.statusCode).toBe(409);
  });

  it("reads a job again after a failed read: gives up on the third in a row, or at once on a 404", async () => {
    let sent = replies(pending, failed, failed, failed, {
      ...pending,
      status: "completed",
      documents: [],
    });
    expect((await client().split("pi-1")).status).toBe("completed");
    expect(sent).toHaveLength(5);

    sent = serve(({ method }) => (method === "POST" ? pending : failed));
    const failing = await client()
      .split("pi-1")
      .catch((e) => e);
    expect(failing.message).toMatch("read split job spl_1");
    expect(failing.statusCode).toBe(500);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(9);

    sent = serve(({ method }) =>
      method === "POST" ? pending : [404, { detail: "Job not found." }],
    );
    const gone = await client()
      .split("pi-1")
      .catch((e) => e);
    expect(gone.statusCode).toBe(404);
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(1);
  });

  it("gives a job that failed, ran out of time or could not be read an error code", async () => {
    replies(pending, { ...pending, status: "failed" });
    await expect(client().split("pi-1")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
    serve(() => ({ ...pending, status: "running" }));
    await expect(
      client().waitSplit("spl_1", { timeout: -1 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    // Reads that fail outside the API, such as a lost connection.
    const offline = client();
    vi.spyOn(offline.documents.api, "getSplit")
      .mockResolvedValueOnce({ id: "spl_1", status: "running" } as never)
      .mockRejectedValue(new TypeError("fetch failed"));
    await expect(offline.waitSplit("spl_1")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("fetch failed"),
    });
  });
});
