import { Button, ErrorAlert, formatErrorDetails, ModalFrame } from "@tosklight/ui";
import { useEffect, useRef, useState } from "react";
import type { NetworkShowRequest } from "../../api/generated/light-wire";
import type { ShowLifecycleActions } from "../../features/showLifecycle/ShowLifecycleContext";

type Menu = ShowLifecycleActions["networkShowMenu"];

/** One server lease per visible menu. The long poll wakes immediately on a new request. */
export function NetworkShowMenu({ menu, standalone = false }: { menu: Menu; standalone?: boolean }) {
	const [menuId, setMenuId] = useState<string>();
	const [request, setRequest] = useState<NetworkShowRequest>();
	const [problem, setProblem] = useState("");
	const [answerError, setAnswerError] = useState<{ id: string; detail: string }>();
	const [busy, setBusy] = useState(false);
	const answering = useRef(false);
	const generation = useRef(0);

	useEffect(() => {
		if (!globalThis.crypto?.randomUUID) return;
		const id = crypto.randomUUID();
		let closed = false;
		let renewal: Promise<void> | undefined;
		const renew = () => {
			if (renewal) return;
			const revision = generation.current;
			renewal = menu.announce(id, true).then((requests) => {
				if (closed) return;
				setMenuId(id);
				setProblem("");
				if (!answering.current && generation.current === revision)
					setRequest(requests[0]);
			}).catch((error) => {
				if (!closed) setProblem(formatErrorDetails(error));
			}).finally(() => { renewal = undefined; });
		};
		renew();
		const heartbeat = window.setInterval(renew, 10_000);
		return () => {
			closed = true;
			generation.current++;
			window.clearInterval(heartbeat);
			// A delayed open must never arrive after its close. A lost close expires server-side.
			void Promise.resolve(renewal).then(() => menu.announce(id, false)).catch(() => undefined);
		};
	}, [menu]);

	useEffect(() => {
		if (!menuId || request || problem) return;
		const controller = new AbortController();
		const { signal } = controller;
		async function listen(id: string) {
			while (!signal.aborted) {
				const requests = await menu.wait(id, signal);
				if (signal.aborted || !requests.length) continue;
				generation.current++;
				setRequest(requests[0]);
				return;
			}
		}
		void listen(menuId).catch((error) => {
			if (!signal.aborted) setProblem(formatErrorDetails(error));
		});
		return () => controller.abort();
	}, [menu, menuId, request, problem]);

	async function answer(approve: boolean) {
		if (!menuId || !request || answering.current) return;
		answering.current = true;
		generation.current++;
		setBusy(true);
		setAnswerError(undefined);
		try {
			const remaining = await menu.answer(menuId, request.request_id, approve);
			setRequest(remaining[0]);
		} catch (error) {
			setAnswerError({ id: request.request_id, detail: formatErrorDetails(error) });
		} finally {
			generation.current++;
			answering.current = false;
			setBusy(false);
		}
	}

	if (!globalThis.crypto?.randomUUID) return <p>Use the desktop app for network show requests.</p>;
	return (
		<>
			{problem ? (
				<ErrorAlert role="alert" copyText={problem}>
					Network show sharing unavailable. Retrying. {problem.split("\n")[0]}
				</ErrorAlert>
			) : !standalone && (
				<div className="show-status-line">
					<strong>Network</strong>
					<span>{menuId ? "Show requests require your approval while this menu is open." : "Starting show sharing…"}</span>
				</div>
			)}
			{request && (
				<ModalFrame
					key={request.request_id}
					title="Send a copy of this show?"
					ariaLabel="Network show request"
					dialogClassName="nested-modal network-show-request"
					closeLabel="Decline show request"
					closeDisabled={busy}
					onClose={() => void answer(false)}
				>
					<p><strong>{request.requester}</strong> ({request.address}) wants a copy of <strong>{request.show}</strong>.</p>
					{answerError?.id === request.request_id && (
						<ErrorAlert role="alert" copyText={answerError.detail}>{answerError.detail.split("\n")[0]}</ErrorAlert>
					)}
					<footer>
						<Button disabled={busy} onClick={() => void answer(false)}>Decline</Button>
						<Button variant="primary" disabled={busy} onClick={() => void answer(true)}>Send copy</Button>
					</footer>
				</ModalFrame>
			)}
		</>
	);
}
