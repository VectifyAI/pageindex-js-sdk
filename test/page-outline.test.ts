import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PageOutlineClient,
  type PageOutlineOptions,
} from "../src/page-outline.js";
import { serve } from "./helpers.js";

vi.mock("../src/internal.js", async (original) => ({
  ...(await original<typeof import("../src/internal.js")>()),
  sleep: vi.fn(async () => {}),
}));

function client() {
  return new PageOutlineClient({ apiKey: "k", apiUrl: "https://api.test" });
}

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answers in turn, one reply a request. */
function replies(...answers: unknown[]) {
  return serve(() => answers.shift());
}

describe("PageOutlineClient", () => {
  it("sends a PDF with its job and waits for the outline", async () => {
    const done = {
      id: "otl_1",
      status: "completed",
      outline_structure: "flat",
      tier: "pro",
      result: { pages: 9, outline: "p.4 Our Company" },
      usage: { pages: 9, credits: 0.027 },
    };
    const sent = replies(
      [202, { id: "otl_1", status: "pending" }],
      { id: "otl_1", status: "running" },
      done,
    );

    const job = await client().outline(pdf, { tier: "pro" });

    expect(job).toEqual(done);
    expect(sent.map((r) => [r.method, r.path, r.form])).toEqual([
      ["POST", "/outline/", { tier: "pro" }],
      ["GET", "/outline/otl_1/?format=text", undefined],
      ["GET", "/outline/otl_1/?format=text", undefined],
    ]);
    expect(sent[0]?.file).toEqual({ name: "document.pdf", size: 4 });
  });

  it("returns the job pending with wait: false", async () => {
    const sent = replies([202, { id: "otl_1", status: "pending" }]);
    const job = await client().outline(pdf, { wait: false });
    expect(job.status).toBe("pending");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.form).toEqual({});
  });

  it("takes options typed as PageOutlineOptions, the format chosen at run time", async () => {
    const done = {
      id: "otl_1",
      status: "completed",
      result: { pages: 1, outline: [] },
    };
    const sent = replies(
      [202, { id: "otl_1", status: "running" }],
      done,
      done,
      done,
    );
    const options: PageOutlineOptions = { format: "json" };
    const outlines = client();
    await expect(outlines.outline(pdf, options)).resolves.toEqual(done);
    await expect(outlines.waitOutline("otl_1", options)).resolves.toEqual(done);
    await expect(outlines.getOutline("otl_1", options)).resolves.toEqual(done);
    expect(sent.slice(1).map((r) => r.path)).toEqual([
      "/outline/otl_1/",
      "/outline/otl_1/",
      "/outline/otl_1/",
    ]);
  });

  it("sends cache=false to make the outline again", async () => {
    const sent = replies([202, { id: "otl_1", status: "pending" }]);
    await client().outline(pdf, { wait: false, cache: false });
    expect(sent[0]?.form).toEqual({ cache: "false" });
  });

  it("sends persist_results=true to keep the job until it is deleted", async () => {
    const sent = replies([202, { id: "otl_1", status: "pending" }]);
    await client().outline(pdf, { wait: false, persistResults: true });
    expect(sent[0]?.form).toEqual({ persist_results: "true" });
  });

  it("reads an outline made before in the format asked for", async () => {
    const made = {
      id: "otl_2",
      status: "completed",
      result: { pages: 1, outline: [{ title: "Hello", page: 1 }] },
    };
    const text = { ...made, result: { pages: 1, outline: "p.1 Hello" } };
    const sent = replies([202, made], text, [202, made], [202, made], text);

    await expect(client().outline(pdf)).resolves.toEqual(text);
    await expect(client().outline(pdf, { format: "json" })).resolves.toEqual(
      made,
    );
    await expect(client().outline(pdf, { wait: false })).resolves.toEqual(text);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/outline/"],
      ["GET", "/outline/otl_2/?format=text"],
      ["POST", "/outline/"],
      ["POST", "/outline/"],
      ["GET", "/outline/otl_2/?format=text"],
    ]);
  });

  it("rejects when the job failed, with its error, or ran out of time", async () => {
    replies([202, { id: "otl_1", status: "pending" }], {
      id: "otl_1",
      status: "failed",
      error_message: "No text layer.",
    });
    await expect(client().outline(pdf, { tier: "lite" })).rejects.toMatchObject(
      {
        code: "INTERNAL_ERROR",
        message: "Outline job otl_1 failed: No text layer.",
      },
    );
    serve(() => ({ id: "otl_1", status: "running" }));
    await expect(
      client().waitOutline("otl_1", { timeout: -1 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("goes on after a failed poll, and rejects after three", async () => {
    const busy = [503, { detail: "try again" }];
    // A poll that fails is sent three times: the first try and two retries.
    replies(
      [202, { id: "otl_1", status: "pending" }],
      busy,
      busy,
      busy,
      { id: "otl_1", status: "completed", result: { pages: 1, outline: [] } },
    );
    await expect(client().outline(pdf)).resolves.toMatchObject({
      status: "completed",
    });

    serve((r) =>
      r.method === "POST" ? [202, { id: "otl_1", status: "pending" }] : busy,
    );
    await expect(client().outline(pdf)).rejects.toThrow(
      "Could not read outline job otl_1",
    );

    // Reads that fail outside the API, such as a lost connection.
    const offline = client();
    vi.spyOn(offline.documents.api, "getOutlineJob")
      .mockResolvedValueOnce({ id: "otl_1", status: "running" } as never)
      .mockRejectedValue(new TypeError("fetch failed"));
    await expect(offline.waitOutline("otl_1")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      message: expect.stringContaining("fetch failed"),
    });
  });

  it("outlines an uploaded document, waiting for its pages first", async () => {
    const notReady = [409, { detail: "The document's pages are not ready." }];
    const made = {
      id: "otl_3",
      status: "completed",
      doc_id: "pi-1",
      result: { pages: 1, outline: [{ title: "Hello", level: 1, page: 1 }] },
    };
    const sent = replies(
      notReady,
      { id: "pi-1", status: "processing" },
      { id: "pi-1", status: "completed" },
      [202, made],
    );

    const job = await client().outline("pi-1", {
      outlineStructure: "hierarchical",
      persistResults: true,
      format: "json",
    });

    expect(job).toEqual(made);
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["POST", "/outline/"],
      ["GET", "/doc/pi-1/metadata"],
      ["GET", "/doc/pi-1/metadata"],
      ["POST", "/outline/"],
    ]);
    expect(sent[3]?.form).toEqual({
      outline_structure: "hierarchical",
      persist_results: "true",
      doc_id: "pi-1",
    });
    expect(sent[3]?.file).toBeUndefined();

    // Without waiting, a document not ready is the caller's to retry.
    replies(notReady);
    const error = await client()
      .outline("pi-1", { wait: false })
      .catch((e) => e);
    expect(error.statusCode).toBe(409);
  });

  it("refuses a file name given as a doc_id, and sends nothing", async () => {
    const sent = replies();
    await expect(client().outline("report.pdf")).rejects.toThrow(
      'pass { path: "report.pdf" }',
    );
    expect(sent).toHaveLength(0);
  });

  it("waits for, reads and deletes a job", async () => {
    const sent = replies(
      { id: "otl_1", status: "running" },
      { id: "otl_1", status: "completed", result: { pages: 1, outline: [] } },
      { id: "otl_1", status: "completed" },
      { id: "otl_1", deleted: true },
    );
    const outlines = client();
    await outlines.waitOutline("otl_1");
    await outlines.getOutline("otl_1", { format: "json" });
    await expect(outlines.deleteOutline("otl_1")).resolves.toEqual({
      id: "otl_1",
      deleted: true,
    });
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ["GET", "/outline/otl_1/?format=text"],
      ["GET", "/outline/otl_1/?format=text"],
      ["GET", "/outline/otl_1/"],
      ["DELETE", "/outline/otl_1/"],
    ]);
  });
});
