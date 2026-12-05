import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FixtureDefinition, PatchedFixture } from "../../wire";
import { PaperworkDialog } from "./PaperworkDialog";

const fixture: PatchedFixture = {
	fixture_id: "spot",
	fixture_number: 1,
	universe: 1,
	address: 1,
	logical_heads: [],
	definition: { manufacturer: "Acme", name: "Spot", mode: "16ch", footprint: 16 } as FixtureDefinition,
	note: "Check the safety bond",
};

describe("Paperwork printing", () => {
	afterEach(cleanup);

	it("passes the selected columns and notes to the native print handler", async () => {
		const print = vi.fn(async () => {
			const copy = document.querySelector(".paperwork-print");
			expect(copy?.querySelector("h1")).toHaveTextContent("Fixture List");
			expect(copy?.querySelector("th:last-child")).toHaveTextContent("Note");
			expect(copy?.querySelector("td:last-child")).toHaveTextContent("Check the safety bond");
		});
		render(<PaperworkDialog fixtures={[fixture]} print={print} onClose={() => undefined} />);
		fireEvent.click(screen.getByRole("checkbox", { name: "Include notes" }));
		fireEvent.click(screen.getByRole("button", { name: "Print / PDF" }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Print / PDF" })).toBeEnabled());
		expect(print).toHaveBeenCalledOnce();
		expect(screen.queryByRole("alert")).toBeNull();
		fireEvent(window, new Event("afterprint"));
		expect(document.querySelector(".paperwork-print")).toBeNull();
	});

	it("reports a native print failure and clears its print copy", async () => {
		const print = vi.fn().mockRejectedValue(new Error("Printer unavailable"));
		render(<PaperworkDialog fixtures={[fixture]} print={print} onClose={() => undefined} />);
		fireEvent.click(screen.getByRole("button", { name: "Print / PDF" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Printer unavailable");
		expect(document.querySelector(".paperwork-print")).toBeNull();
		expect(screen.getByRole("button", { name: "Print / PDF" })).toBeEnabled();
	});
});
