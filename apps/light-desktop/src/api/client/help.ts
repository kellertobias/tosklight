import type { HelpCatalog, HelpSearchResponse, HelpTopic } from "../types";
import type { ClientTransport } from "./transport";

export class HelpApiClient {
	constructor(private readonly transport: ClientTransport) {}

	helpAssetUrl(path: string): string {
		return this.transport.absoluteUrl(path);
	}

	helpCatalog(): Promise<HelpCatalog> {
		return this.transport.request("/api/v2/help", {}, false);
	}

	helpSearch(query: string, signal?: AbortSignal): Promise<HelpSearchResponse> {
		const params = new URLSearchParams({ q: query });
		return this.transport.request(`/api/v2/help/search?${params}`, { signal }, false);
	}

	helpTopic(id: string): Promise<HelpTopic> {
		return this.transport.request(
			`/api/v2/help/topics/${encodeURIComponent(id)}`,
			{},
			false,
		);
	}
}
