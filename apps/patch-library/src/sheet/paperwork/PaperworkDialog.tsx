import { Button, formatErrorDetails, ModalFrame, SelectField } from "@tosklight/ui";
import { useEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { PatchedFixture } from "../../wire";
import {
	buildPaperwork,
	PAPERWORK_REPORTS,
	type PaperworkKind,
	type PaperworkOptions,
	type PaperworkReport,
	paperworkCsv,
	UNPATCHED,
} from "./paperwork";
import "./paperwork.css";

function fileName(report: PaperworkReport, show: string) {
	return `${show ? `${show} - ` : ""}${report.title}.csv`.replace(/[\\/:*?"<>|]/g, "-");
}

function download(name: string, text: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function errorMessage(reason: unknown) {
	return reason instanceof Error ? reason.message : formatErrorDetails(reason);
}

function ReportTable({ report }: { report: PaperworkReport }) {
	return (
		<table className="paperwork-table" aria-label={report.title}>
			<thead>
				<tr>
					{report.columns.map((column) => (
						<th key={column} scope="col">{column}</th>
					))}
				</tr>
			</thead>
			<tbody>
				{report.rows.map((row, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: Report rows have no identity beyond their order.
					<tr key={index}>
						{row.map((cell, column) => (
							<td key={report.columns[column]} className={cell === UNPATCHED ? "is-unpatched" : undefined}>
								{cell}
							</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function PaperworkDialog({
	fixtures,
	fixtureNotes,
	notesUnavailable,
	showName = "",
	print,
	onClose,
}: {
	fixtures: readonly PatchedFixture[];
	fixtureNotes?: PaperworkOptions["fixtureNotes"];
	notesUnavailable?: string;
	showName?: string;
	print?: () => Promise<void>;
	onClose: () => void;
}) {
	const [kind, setKind] = useState<PaperworkKind>("fixture_list");
	const [includeNotes, setIncludeNotes] = useState(false);
	const [status, setStatus] = useState("");
	const [error, setError] = useState("");
	const [printCopy, setPrintCopy] = useState<{ report: PaperworkReport; date: string } | null>(null);
	const [printing, setPrinting] = useState(false);
	const report = useMemo(
		() => buildPaperwork(kind, fixtures, { includeNotes, fixtureNotes }),
		[fixtures, fixtureNotes, includeNotes, kind],
	);
	useEffect(() => {
		const finish = () => setPrintCopy(null);
		window.addEventListener("afterprint", finish);
		return () => window.removeEventListener("afterprint", finish);
	}, []);
	const resetFeedback = () => {
		setStatus("");
		setError("");
	};
	const printReport = async () => {
		resetFeedback();
		// The native and browser print handlers need the print-only table in the DOM before starting.
		flushSync(() => {
			setPrinting(true);
			setPrintCopy({ report, date: new Date().toLocaleDateString() });
		});
		try {
			if (print) await print();
			else window.print();
		} catch (reason) {
			setPrintCopy(null);
			setError(`Could not open the print dialog. ${errorMessage(reason)}`);
		} finally {
			setPrinting(false);
		}
	};
	const copy = async () => {
		resetFeedback();
		try {
			await navigator.clipboard.writeText(paperworkCsv(report));
			setStatus(`Copied ${report.title} as CSV.`);
		} catch (reason) {
			setError(`Could not copy ${report.title}. ${errorMessage(reason)}`);
		}
	};
	const exportCsv = () => {
		resetFeedback();
		try {
			const name = fileName(report, showName);
			download(name, paperworkCsv(report));
			setStatus(`Exported ${name}.`);
		} catch (reason) {
			setError(`Could not export ${report.title}. ${errorMessage(reason)}`);
		}
	};
	const exportDisabled = report.rows.length === 0 || printing;
	return (
		<>
			<ModalFrame
				title="Paperwork"
				ariaLabel="Paperwork"
				dialogClassName="paperwork-modal"
				closeLabel="Close Paperwork"
				onClose={onClose}
			>
				<div className="paperwork-body">
					<div className="paperwork-toolbar">
						<SelectField
							label="Report"
							ariaLabel="Report"
							value={kind}
							options={PAPERWORK_REPORTS.map((item) => ({ value: item.kind, label: item.title }))}
							onChange={(value) => {
								setKind(value as PaperworkKind);
								setPrintCopy(null);
								resetFeedback();
							}}
						/>
						{kind === "fixture_list" && (
							<label className="paperwork-notes">
								<input
									type="checkbox"
									checked={includeNotes}
									disabled={Boolean(notesUnavailable)}
									onChange={(event) => {
										setIncludeNotes(event.currentTarget.checked);
										setPrintCopy(null);
										resetFeedback();
									}}
								/>
								Include notes
							</label>
						)}
						<div className="paperwork-actions">
							<Button disabled={exportDisabled} onClick={() => void copy()}>Copy CSV</Button>
							<Button disabled={exportDisabled} onClick={exportCsv}>Export CSV</Button>
							<Button disabled={exportDisabled} onClick={() => void printReport()}>Print / PDF</Button>
						</div>
					</div>
					{kind === "fixture_list" && notesUnavailable && <p role="status" className="paperwork-status">{notesUnavailable}</p>}
					{error && <p role="alert" className="paperwork-error">{error}</p>}
					{status && <p role="status" className="paperwork-status">{status}</p>}
					{report.rows.length ? (
						<div className="paperwork-scroll">
							<ReportTable report={report} />
						</div>
					) : (
						<p className="paperwork-empty">{kind === "dmx_sheet" ? "No fixtures have DMX addresses." : "No fixtures to list."}</p>
					)}
				</div>
			</ModalFrame>
			{printCopy && createPortal(
				<div className="paperwork-print" aria-hidden="true">
					<header>
						<h1>{printCopy.report.title}</h1>
						<p>{[showName, printCopy.date].filter(Boolean).join(" · ")}</p>
					</header>
					<ReportTable report={printCopy.report} />
				</div>,
				document.body,
			)}
		</>
	);
}
