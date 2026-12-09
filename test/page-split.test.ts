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
const collections = {
  collections: [{ id: "c-9", name: "Page Split" }],
  total: 1,
};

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
      doc_id: "pi-1",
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
      collections,
      { id: "spl_1", status: "pending", doc_id: "pi-1" },
      { id: "pi-1", name: "returns.pdf", status: "processing" },
      { id: "spl_1", status: "running", doc_id: "pi-1" },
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
    // The document's stored name is read once the job has started.
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/collections/"],
      ["POST", "/split/"],
      ["GET", "/doc/pi-1/metadata"],
      ["GET", "/split/spl_1/"],
      ["GET", "/split/spl_1/"],
    ]);
    expect(sent[1]?.file).toEqual({ name: "returns.pdf", size: 4 });
    const { configuration, ...form } = sent[1]?.form ?? {};
    expect(form).toEqual({ collection_id: "c-9" });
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

  it("splits the stored document of a file sent again while it processes", async () => {
    const done = { id: "spl_3", status: "completed", doc_id: "pi-7" };
    const sent = replies(
      collections,
      [409, { detail: { message: "Still processing.", doc_id: "pi-7" } }],
      { id: "pi-7", status: "completed" },
      done,
    );

    expect(await client().split(pdf, { invoice: null })).toEqual(done);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/collections/"],
      ["POST", "/split/"],
      ["GET", "/doc/pi-7/metadata"],
      ["POST", "/split/"],
    ]);
    expect(sent[3]?.form?.doc_id).toBe("pi-7");
    expect(sent[3]?.file).toBeUndefined();
  });

  it("waits for the stored document of a file sent again, with wait: false too, until the job starts", async () => {
    const pending = { id: "spl_9", status: "pending", doc_id: "pi-7" };
    const sent = replies(
      collections,
      [409, { detail: { message: "Still processing.", doc_id: "pi-7" } }],
      { id: "pi-7", status: "processing" },
      { id: "pi-7", status: "completed" },
      pending,
    );

    expect(await client().split(pdf, ["invoice"], { wait: false })).toEqual(
      pending,
    );
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/collections/"],
      ["POST", "/split/"],
      ["GET", "/doc/pi-7/metadata"],
      ["GET", "/doc/pi-7/metadata"],
      ["POST", "/split/"],
    ]);
    expect(sent[4]?.form?.doc_id).toBe("pi-7");
  });

  it("keeps the wait's error when the stored document's status cannot be read", async () => {
    replies(
      collections,
      [409, { detail: { message: "Still processing.", doc_id: "pi-7" } }],
      [403, { detail: "Waiting was refused." }],
      [403, { detail: "Reading was refused." }],
    );

    const error = await client()
      .split(pdf, ["invoice"])
      .catch((e) => e);
    expect(error).toBeInstanceOf(PageIndexError);
    expect(error.message).toContain("Waiting was refused.");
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

  it("keeps a file in the folder named, and warns when it is stored under another name", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      const sent = replies(pending, {
        id: "pi-1",
        name: "returns_1.pdf",
        status: "processing",
      });
      await client().split(pdf, ["Form 1040"], {
        folderId: "f-1",
        fileName: "returns.pdf",
        wait: false,
      });
      expect(sent.map((r) => [r.method, r.path])).toEqual([
        ["POST", "/split/"],
        ["GET", "/doc/pi-1/metadata"],
      ]);
      const { configuration, ...form } = sent[0]?.form ?? {};
      expect(form).toEqual({ folder_id: "f-1" });
      expect(warn).toHaveBeenCalledWith(
        'Document "returns.pdf" was stored as "returns_1.pdf".',
      );
    } finally {
      warn.mockRestore();
    }

    const both = await client()
      .split(pdf, ["Form 1040"], { folderId: "f-1", collection: "Returns" })
      .catch((e) => e);
    expect(both.code).toBe("INVALID_INPUT");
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
