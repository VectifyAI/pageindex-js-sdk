import { PageIndexClient } from "./client.js";
import { type ApiKeyEnv, resolveApiKey } from "./env.js";
import { PageIndexError } from "./errors.js";

/**
 * How a Page Search, Page Extract, Page Classify or Page Split client reaches
 * PageIndex: with an API key, or through a `PageIndexClient` you already have.
 */
export type ProductClientConfig =
  | {
      /**
       * Defaults to the `PAGEINDEX_API_KEY` environment variable, then to the
       * product's own key variable, then to the other product's. Page Classify
       * and Page Split have no key variable of their own: they read
       * `PAGEINDEX_SEARCH_API_KEY`, then `PAGEINDEX_EXTRACT_API_KEY`.
       */
      apiKey?: string;
      apiUrl?: string;
      client?: undefined;
    }
  | { client: PageIndexClient; apiKey?: undefined; apiUrl?: undefined };

export function productClient(
  config: ProductClientConfig,
  name: string,
  own?: ApiKeyEnv,
): PageIndexClient {
  if (config.client === undefined) {
    return new PageIndexClient({
      apiKey: resolveApiKey(config.apiKey, own),
      apiUrl: config.apiUrl,
    });
  }
  if (config.apiKey !== undefined || config.apiUrl !== undefined) {
    throw new PageIndexError(
      `${name} takes apiKey and apiUrl, or client, not both.`,
      "INVALID_INPUT",
    );
  }
  return config.client;
}
