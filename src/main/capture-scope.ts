import type { CaptureScope, Flow, Screen } from '../shared/types.ts';

/**
 * The flows and live screens a scope names, in list order, each screen once. Only active flows count. `place` is the
 * screen's 1-based place among its flow's live screens, the `NN` of its screenshot's file name.
 */
export function screensInScope(
	flows: Flow[],
	scope: CaptureScope
): { flow: Flow; screens: { screen: Screen; place: number }[] }[] {
	const wanted = (flow: Flow): Set<string> | null => {
		if (scope.kind === 'project') return new Set(flow.screens.map((screen) => screen.id));
		if (scope.kind === 'flows')
			return scope.flowIds.includes(flow.id) ? new Set(flow.screens.map(({ id }) => id)) : null;

		const ids = scope.screens.filter((ref) => ref.flowId === flow.id).map((ref) => ref.screenId);

		return ids.length ? new Set(ids) : null;
	};

	return flows.flatMap((flow) => {
		const ids = flow.state === 'active' ? wanted(flow) : null;
		const live = flow.screens.filter((screen) => !screen.deleted);
		const screens = live.flatMap((screen: Screen, index) =>
			ids?.has(screen.id) ? [{ screen, place: index + 1 }] : []
		);

		return screens.length ? [{ flow, screens }] : [];
	});
}
