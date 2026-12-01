import { skipToken, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { DesignReviewEvent, DesignReviewView, Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';

/**
 * One screen's comparison with its design: what is stored (the link, the last result, the picture), the latest event of
 * its run (null before the first), whether one is going, and the ways to start and cancel one. The run is kept per
 * screen, so closing the modal and opening it again, or opening another screen's, loses nothing.
 */
export function useDesignReview(
	project: Project,
	ref: { flowId: string; screenId: string }
): {
	view: UseQueryResult<DesignReviewView>;
	event: DesignReviewEvent | null;
	running: boolean;
	start: () => Promise<void>;
	cancel: () => void;
} {
	const bridge = useBridge();
	const client = useQueryClient();
	const { flowId, screenId } = ref;
	const projectId = project.id;
	// The picture comes with it, and pictures are large, so none is kept once nothing shows it.
	const view = useQuery({
		queryKey: keys.designReview(projectId, flowId, screenId),
		queryFn: () => bridge.getDesignReview(projectId, flowId, screenId),
		gcTime: 0,
	});
	// Only `lib/events.ts` and this hook's own start write it, so there is nothing to fetch.
	const event =
		useQuery<DesignReviewEvent | null>({
			queryKey: keys.designReviewRun(projectId, flowId, screenId),
			queryFn: skipToken,
			initialData: null,
		}).data ?? null;
	const running = event?.state === 'running';

	function setEvent(state: DesignReviewEvent['state'], message?: string) {
		client.setQueryData<DesignReviewEvent>(keys.designReviewRun(projectId, flowId, screenId), {
			projectId,
			flowId,
			screenId,
			state,
			...(message === undefined ? {} : { message }),
		});
	}

	async function start() {
		// Disables the button at once; main's own `running` event says the same.
		setEvent('running');
		try {
			await bridge.startDesignReview(projectId, flowId, screenId);
		} catch (error) {
			setEvent('failed', `Couldn't start the comparison: ${errorText(error)}`);
		}
	}

	return { view, event, running, start, cancel: () => void bridge.cancelDesignReview() };
}
