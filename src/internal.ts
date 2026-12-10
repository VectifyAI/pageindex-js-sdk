import { PageIndexError } from "./errors.js";

/** Resolves after `ms`, or rejects with the signal's reason once it aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** A PDF to upload: its bytes, a Blob or File, or (in Node) a path on disk. */
export type FileInput = Blob | Uint8Array | ArrayBuffer | { path: string };

const DEFAULT_FILE_NAME = "document.pdf";

type BlobPart = NonNullable<ConstructorParameters<typeof Blob>[0]>[number];

/** The file as a Blob, with the name to upload it under. */
export async function readFileInput(
  file: FileInput,
  fileName?: string,
): Promise<{ blob: Blob; fileName: string }> {
  if (file instanceof Blob) {
    const own = (file as { name?: unknown }).name;
    return {
      blob: file,
      fileName:
        fileName ?? (typeof own === "string" && own ? own : DEFAULT_FILE_NAME),
    };
  }
  if (file instanceof Uint8Array || file instanceof ArrayBuffer) {
    return {
      blob: new Blob([file as BlobPart], { type: "application/pdf" }),
      fileName: fileName ?? DEFAULT_FILE_NAME,
    };
  }
  // A caller without types may pass anything: refuse it before reading it
  if (typeof (file as { path?: unknown } | null)?.path !== "string") {
    throw new PageIndexError(
      `A file is bytes, a Blob or { path }, and a document is its doc_id; not ${file === null ? "null" : typeof file}.`,
      "INVALID_INPUT",
    );
  }
  const { readFile } = await import("node:fs/promises");
  const { basename } = await import("node:path");
  const bytes = await readFile(file.path);
  return {
    blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
    fileName: fileName ?? basename(file.path),
  };
}

/**
 * An outline as lines of text, as the server writes it for `format: "text"`:
 * flat, a line a page, as `p.5 Our Markets|Data Center`; otherwise a line a
 * heading, four spaces of indent a level below 1 and its page after it, as
 * `Our Company p.4`.
 */
export function outlineText(
  outline: Array<{ title: string; level?: number; page: number }>,
  flat: boolean,
): string {
  const title = (h: { title: string }) =>
    h.title.split(/\s+/).filter(Boolean).join(" ");
  if (!flat) {
    return outline
      .map((h) => `${"    ".repeat((h.level ?? 1) - 1)}${title(h)} p.${h.page}`)
      .join("\n");
  }
  const lines: string[] = [];
  let page: number | undefined;
  for (const h of outline) {
    if (h.page === page) lines[lines.length - 1] += `|${title(h)}`;
    else lines.push(`p.${h.page} ${title(h)}`);
    page = h.page;
  }
  return lines.join("\n");
}

/**
 * `value`, or the one passed under an earlier name of the option `name`,
 * which still works. Both at once are refused.
 */
export function renamed<T>(
  method: string,
  name: string,
  value: T | undefined,
  earlier: Record<string, T | undefined>,
): T | undefined {
  // null is not given: from JS it would otherwise be sent, and lift the folder scope.
  let given = value ?? undefined;
  for (const [old, passed] of Object.entries(earlier)) {
    if (passed == null) continue;
    if (given !== undefined) {
      throw new PageIndexError(
        `${method} takes ${name} once: ${old} is its earlier name.`,
        "INVALID_INPUT",
      );
    }
    given = passed;
  }
  return given;
}

function isPage(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) > 0;
}

/** The pages a job reads, as the API takes them: `"3-9"`, `"3"`, or the string given. */
export function targetPagesOf(pages: string | number | number[]): string {
  if (typeof pages === "string" && pages.trim()) return pages.trim();
  if (isPage(pages)) return String(pages);
  if (
    Array.isArray(pages) &&
    pages.length === 2 &&
    isPage(pages[0]) &&
    isPage(pages[1]) &&
    pages[0] <= pages[1]
  ) {
    return `${pages[0]}-${pages[1]}`;
  }
  throw new PageIndexError(
    `pages must be a page number from 1, a range such as [3, 9], or a string such as "3-9", not ${JSON.stringify(pages)}.`,
    "INVALID_INPUT",
  );
}

/** The first and last page a search reads; `null` leaves that end open. */
export function pageBoundsOf(
  pages: string | number | Array<number | null>,
): [first: number | null, last: number | null] {
  let bounds: unknown[] | undefined;
  if (typeof pages === "number") {
    bounds = [pages, pages];
  } else if (typeof pages === "string") {
    const range = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(pages);
    if (range) bounds = [Number(range[1]), Number(range[2] ?? range[1])];
  } else if (Array.isArray(pages) && pages.length === 2) {
    bounds = pages;
  }
  const [first, last] = bounds ?? [];
  if (
    bounds?.every((n) => n === null || isPage(n)) &&
    !(isPage(first) && isPage(last) && first > last)
  ) {
    return [first as number | null, last as number | null];
  }
  throw new PageIndexError(
    `pages is one page or a range: "3-9", [3, 9] or 3, and [3, null] from page 3 on; not ${JSON.stringify(pages)}.`,
    "INVALID_INPUT",
  );
}

/** Warns when a file was stored under another name than the one it was sent with. */
export function warnStoredAs(
  sent: string,
  stored: string | null | undefined,
): void {
  if (!stored || stored === sent) return;
  warn(`Document "${sent}" was stored as "${stored}".`);
}

/** The methods that have warned about `collection`. */
const warnedKeepsNoFile = new Set<string>();

/**
 * Warns that `collection`, when passed, is no longer used: it placed the
 * document a file sent with a job was kept as, and a file sent is no longer
 * kept. `collection: null`, which kept it in no collection,
 * asks for what happens now, and is not warned about. Each method warns once
 * in a process, as a Python `FutureWarning` shows once for a call site.
 */
export function warnJobKeepsNoFile(
  method: string,
  options: { collection?: string | null },
): void {
  if (options.collection == null) return;
  if (warnedKeepsNoFile.has(method)) return;
  warnedKeepsNoFile.add(method);
  warn(
    `${method}(): collection is no longer used: a file sent with a job is read for it alone and not kept as a document. To keep one, upload it with PageSearchClient.upload() and pass its doc_id; upload() takes a collection by ID, which documents.api.getCollectionId(name) looks up. collection will be removed in a future release.`,
  );
}

/** A warning, as Node gives one, or on the console elsewhere. */
function warn(message: string): void {
  const node = (
    globalThis as { process?: { emitWarning?: (message: string) => void } }
  ).process;
  if (typeof node?.emitWarning === "function") node.emitWarning(message);
  else console.warn(message);
}
