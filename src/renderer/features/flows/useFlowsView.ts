import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Project, ScreenRef } from '../../../shared/types.ts';
import { keys, useCaptures, useDesignLinks, useFigmaFrames, useFlows, useOutdated } from '../../lib/queries.ts';
import {
	countChoices,
	emptyFilter,
	isFiltering,
	matchFlows,
	matchRefs,
	type ChoiceCounts,
	type FilterData,
	type FlowFilter,
	type FlowMatch,
} from './flowFilter.ts';

export interface FlowsView {
	/** The filter in use. Its Figma choices are empty when the project has no Figma page. */
	filter: FlowFilter;
	setFilter: (next: FlowFilter) => void;
	filtering: boolean;
	/** Empty until the flow list has loaded. */
	matches: FlowMatch[];
	/** What a run for the filter takes. */
	refs: ScreenRef[];
	/** Null until the flow list has loaded. */
	counts: ChoiceCounts | null;
	/** How many flows the Status choice alone leaves: the "of 48" in the summary. */
	total: number;
}

/**
 * The project's Flows filter and what it matches. The filter lives in the query cache, like a scan's state, so it
 * outlasts leaving the project; the matches are worked out from the records, so they follow them without a click.
 */
export function useFlowsView(project: Project): FlowsView {
	const client = useQueryClient();
	const { data: stored = emptyFilter } = useQuery<FlowFilter>({
		queryKey: keys.flowsFilter(project.id),
		queryFn: skipToken,
		initialData: emptyFilter,
	});
	const flows = useFlows(project.id).data;
	const captures = useCaptures(project.id).data;
	const outdated = useOutdated(project.id, false).data;
	const links = useDesignLinks(project.id).data;
	const frames = useFigmaFrames(project.id).data;
	// Nothing in the project has a Figma frame to match without a Figma page, so the choice would only hide everything.
	const filter = useMemo(
		() => (project.figmaPage || stored.figma.length === 0 ? stored : { ...stored, figma: [] }),
		[stored, project.figmaPage]
	);

	const view = useMemo(() => {
		if (!flows) return { matches: [], refs: [], counts: null, total: 0 };

		const data: FilterData = { list: flows, captures, outdated, links, frames };
		const matches = matchFlows(data, filter);

		return {
			matches,
			refs: matchRefs(matches),
			counts: countChoices(data),
			total: matchFlows(data, { ...emptyFilter, status: filter.status }).length,
		};
	}, [flows, captures, outdated, links, frames, filter]);

	return {
		filter,
		setFilter: (next) => client.setQueryData(keys.flowsFilter(project.id), next),
		filtering: isFiltering(filter),
		...view,
	};
}
