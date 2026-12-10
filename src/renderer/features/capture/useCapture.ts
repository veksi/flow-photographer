import { useQueryClient } from '@tanstack/react-query';
import type { CaptureEvent, CaptureRecord, CaptureScope, Project, RunAnswer, Variants } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useCaptureEvent, useCaptures } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';

/**
 * A project's screenshot run: its latest event (null before the first), whether one is going, what the runs have taken
 * so far, and the ways to start, pause and cancel one, and to answer its wait. A run that waits or is paused is still
 * running.
 */
export function useCapture(project: Project): {
	event: CaptureEvent | null;
	running: boolean;
	record: CaptureRecord | undefined;
	start: (scope: CaptureScope, variants: Variants, explain: boolean) => Promise<void>;
	cancel: () => void;
	pause: () => void;
	/** Null when taken; else the sentence to show. */
	answer: (answer: RunAnswer) => Promise<string | null>;
} {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const event = useCaptureEvent(id).data ?? null;
	const { data: record } = useCaptures(id);
	const running =
		event?.state === 'starting' ||
		event?.state === 'running' ||
		event?.state === 'waiting' ||
		event?.state === 'paused' ||
		event?.state === 'placing';

	const setEvent = (state: CaptureEvent['state'], message: string) =>
		client.setQueryData<CaptureEvent>(keys.capture(id), { projectId: id, state, message });

	async function start(scope: CaptureScope, variants: Variants, explain: boolean) {
		setEvent('starting', 'Starting…');
		try {
			await bridge.startCapture(id, scope, variants, explain);
		} catch (error) {
			setEvent('failed', `Couldn't start the screenshots: ${errorText(error)}`);
		}
	}

	return {
		event,
		running,
		record,
		start,
		cancel: () => void bridge.cancelCapture(),
		pause: () => void bridge.pauseCapture(),
		answer: (answer) => bridge.answerCapture(answer),
	};
}
