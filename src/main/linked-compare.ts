import type { ScreenRef } from '../shared/types.ts';

/**
 * Compares the screens that are linked to a design, one comparison after another. The review manager does each one
 * and reports it; this only keeps the order, and stops the rest when the designer cancels.
 */
export function createLinkedCompare({
	reviews,
}: {
	reviews: {
		/** Resolves when the comparison ends. */
		start(projectId: string, ref: ScreenRef): Promise<void>;
		cancel(): void;
	};
}) {
	let current: { projectId: string; controller: AbortController } | null = null;

	return {
		async start(projectId: string, refs: ScreenRef[]): Promise<void> {
			// One batch at a time: the review manager runs one comparison at a time too.
			if (current) return;

			const own = { projectId, controller: new AbortController() };

			current = own;

			try {
				for (const ref of refs) {
					if (own.controller.signal.aborted) break;
					await reviews.start(projectId, ref);
				}
			} finally {
				current = null;
			}
		},

		/** Stops the comparison that runs now and the ones after it. */
		cancel() {
			current?.controller.abort();
			reviews.cancel();
		},

		/** Stops the batch when it is this project's, as when the project is deleted. The caller stops the running comparison. */
		cancelProject(projectId: string) {
			if (current?.projectId === projectId) current.controller.abort();
		},
	};
}
