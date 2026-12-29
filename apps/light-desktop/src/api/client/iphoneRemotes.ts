import type {
	IPhoneRemotesAction,
	IPhoneRemotesSnapshot,
	IPhoneRemotesUpdate,
} from "../generated/light-wire";
import { type ClientTransport, jsonRequest } from "./transport";

const endpoint = "/api/v2/iphone-remotes";

export interface RemoteStatus {
	devices: Array<{ id: string; name: string }>;
	invitationId: string | null;
	expiresAt: number | null;
	qr: string | null;
}

function status(snapshot: IPhoneRemotesSnapshot): RemoteStatus {
	const { desk_id, port, addresses, fingerprint, invitation, invitation_id, expires_at } = snapshot;
	return {
		devices: snapshot.devices.map(({ id, name }) => ({ id, name })),
		invitationId: invitation_id,
		expiresAt: expires_at === null ? null : expires_at * 1000,
		qr: invitation
			? JSON.stringify({ version: 1, desk_id, port, addresses, fingerprint, invitation })
			: null,
	};
}

export function createIPhoneRemotesClient(transport: ClientTransport) {
	return {
		async snapshot(signal: AbortSignal, waitFor?: string): Promise<RemoteStatus> {
			const path = waitFor ? endpoint + "?wait_for=" + encodeURIComponent(waitFor) : endpoint;
			return status(await transport.request<IPhoneRemotesSnapshot>(path, { signal, cache: "no-store" }));
		},
		async update(action: IPhoneRemotesAction, requestId: string = crypto.randomUUID()): Promise<RemoteStatus> {
			const body: IPhoneRemotesUpdate = { request_id: requestId, action };
			return status(await transport.request<IPhoneRemotesSnapshot>(endpoint + "/update", {
				...jsonRequest("POST", body),
				cache: "no-store",
				keepalive: action.type === "cancel",
			}));
		},
	};
}

export type IPhoneRemotes = ReturnType<typeof createIPhoneRemotesClient>;
