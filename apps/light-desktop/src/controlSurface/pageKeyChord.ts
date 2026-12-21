type PageKey = "PageUp" | "PageDown";

/** A page step is a tap. Defer it until release so a held pair never also steps. */
export class PageKeyChord {
	private readonly held = new Set<PageKey>();
	private tap: (() => void) | null = null;

	down(code: PageKey, single: () => void) {
		if (this.held.has(code)) return;
		this.held.add(code);
		if (this.held.size === 1) {
			this.tap = single;
		} else if (this.tap) {
			this.tap = null;
			window.dispatchEvent(new Event("light:playback-page-menu"));
		}
	}

	up(code: PageKey) {
		if (!this.held.delete(code)) return;
		const tap = this.tap;
		this.tap = null;
		tap?.();
	}

	reset() {
		this.held.clear();
		this.tap = null;
	}
}
