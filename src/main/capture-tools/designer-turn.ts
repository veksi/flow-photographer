import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright-core';
import { handSentences } from '../../shared/by-hand.ts';
import { isSameHost } from '../address.ts';
import type { Guard } from './guards.ts';
import { clearWait, takeAnswer, writeWait } from './wait-files.ts';
import type { WaitFile } from './wait-files.ts';

export type TurnEnd =
	| { how: 'done' | 'continue'; note: string }
	| { how: 'skip'; why: 'skipped' | 'timeout' | 'closed' };

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * One turn of the designer: the page is theirs until they answer, the deadline passes or the window
 * is closed. Between `bringToFront()` and the answer the app calls nothing on the page but
 * `isClosed()`: it types, clicks, submits and reads nothing, and it never writes or logs where the
 * page is. The wait file holds only what the window shows.
 */
export async function designerTurn(options: {
	runDir: string;
	page: Page;
	guard: Guard;
	base: string;
	kind: 'asked' | 'paused';
	reason: string;
	screenId: string | null;
	lastNote: string | null;
	inexact: boolean;
	/** Null: no limit. */
	waitMs: number | null;
	pollMs?: number;
	now?: () => number;
}): Promise<TurnEnd> {
	const { runDir, page, guard, kind } = options;
	const pollMs = options.pollMs ?? 300;
	const now = options.now ?? Date.now;
	const deadline = kind === 'asked' && options.waitMs !== null ? now() + options.waitMs : null;
	const wait: WaitFile = {
		id: randomUUID(),
		kind,
		reason: kind === 'asked' ? options.reason : '',
		screenId: options.screenId,
		lastNote: options.lastNote,
		inexact: options.inexact,
		deadline: deadline === null ? null : new Date(deadline).toISOString(),
		error: null,
	};
	let closed = false;

	await writeWait(runDir, wait);
	guard.setOpen(true);

	try {
		// A window that can't come forward is no reason to stop: the loop below sees a closed one.
		await page.bringToFront().catch(() => undefined);

		for (;;) {
			if (page.isClosed()) {
				closed = true;

				return { how: 'skip', why: 'closed' };
			}

			const answer = await takeAnswer(runDir, wait.id);
			// Skip is for a wait Claude asked for, Continue for a pause; any other answer is dropped.
			const fits = answer && (answer.how === 'done' || answer.how === (kind === 'asked' ? 'skip' : 'continue'));

			if (answer && fits) {
				if (answer.how === 'skip') return { how: 'skip', why: 'skipped' };
				if (answer.how === 'continue') return { how: 'continue', note: answer.note };

				for (const tab of page.context().pages()) {
					if (tab !== page) await tab.close().catch(() => undefined);
				}

				if (isSameHost(page.url(), options.base)) return { how: 'done', note: answer.note };

				await writeWait(runDir, { ...wait, error: handSentences.offHost });
			}

			if (deadline !== null && now() >= deadline) return { how: 'skip', why: 'timeout' };

			await delay(pollMs);
		}
	} finally {
		if (!closed) guard.setOpen(false);

		await clearWait(runDir);
	}
}
