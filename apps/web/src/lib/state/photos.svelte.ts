import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { api, poll } from '#lib/api.ts';
import { reports } from './reports.svelte.ts';

/**
 * Report photos, from GET /reports/{id}/photos. The mobile app sends them as JPEG data URIs
 * (apps/mobile/src/lib/api/photos.ts), so an <img src> can use them directly.
 */
export interface ReportPhoto {
	id: string;
	reportId: string;
	src: string;
	createdAt: number;
}

interface Entry {
	photos: ReportPhoto[] | null; // null while the first load is running
	refs: number;
	unsubscribe: () => void;
}

class PhotosState {
	#entries = new SvelteMap<string, Entry>();

	/** Listens to the photos of `reportIds` until the returned function is called. */
	watch(reportIds: string[]) {
		const ids = [...new Set(reportIds)];
		// untrack: called from $effect, and #retain reads and writes #entries; tracking that
		// would rerun the effect on every write (an endless loop that freezes the page).
		untrack(() => {
			for (const id of ids) this.#retain(id);
		});
		return () =>
			untrack(() => {
				for (const id of ids) this.#release(id);
			});
	}

	#retain(reportId: string) {
		const existing = this.#entries.get(reportId);
		if (existing) {
			existing.refs += 1;
			return;
		}
		const entry: Entry = { photos: null, refs: 1, unsubscribe: () => {} };
		this.#entries.set(reportId, entry);
		// Photos only get added, and rarely; a slow poll is enough.
		entry.unsubscribe = poll(
			() =>
				api<{ id: string; data: string; createdAt: number }[]>(
					'GET',
					`/reports/${encodeURIComponent(reportId)}/photos`
				),
			(rows) => {
				const photos = rows
					.map((d) => ({
						id: d.id,
						reportId,
						src: typeof d.data === 'string' ? d.data : '',
						createdAt: d.createdAt ?? 0
					}))
					.filter((p) => p.src.startsWith('data:image/'))
					.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
				const current = this.#entries.get(reportId);
				if (current) this.#entries.set(reportId, { ...current, photos });
			},
			(error) => {
				console.warn(`[photos] Could not load photos for ${reportId}:`, error);
				const current = this.#entries.get(reportId);
				if (current && current.photos === null)
					this.#entries.set(reportId, { ...current, photos: [] });
			},
			120_000
		);
	}

	#release(reportId: string) {
		const entry = this.#entries.get(reportId);
		if (!entry) return;
		entry.refs -= 1;
		if (entry.refs > 0) return;
		entry.unsubscribe();
		this.#entries.delete(reportId);
	}

	/**
	 * Photos of the given reports, in order; the report's thumbnail stands in when it has no
	 * full photos. null while any of them is still loading and nothing has arrived yet.
	 */
	forReports(reportIds: string[]): ReportPhoto[] | null {
		let loading = false;
		const all: ReportPhoto[] = [];
		for (const id of reportIds) {
			const photos = this.#entries.get(id)?.photos;
			if (photos === null || photos === undefined) {
				loading = true;
				continue;
			}
			if (photos.length > 0) all.push(...photos);
			else {
				const thumbnail = reports.byId(id)?.thumbnail;
				if (thumbnail?.startsWith('data:image/')) {
					all.push({ id: `${id}_thumbnail`, reportId: id, src: thumbnail, createdAt: 0 });
				}
			}
		}
		return loading && all.length === 0 ? null : all;
	}
}

export const photos = new PhotosState();
