import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CaptureEvent, Project, ProjectList } from '../../shared/types.ts';
import { useBridge } from '../lib/bridge.tsx';
import { keys, useProjects, useSetupCheck } from '../lib/queries.ts';
import { readSnapshotHint } from '../lib/snapshotHint.ts';

/**
 * What the window shows: setup, the app's settings, the Claude usage, a project, the project form (new when `id` is
 * null), or the flow editor (a new flow when `flowId` is null).
 */
export type View =
	| { kind: 'setup' }
	| { kind: 'settings' }
	| { kind: 'usage' }
	| { kind: 'project'; id: string }
	| { kind: 'form'; id: string | null }
	| { kind: 'flow'; id: string; flowId: string | null };

/** For the `waiting` snapshot: a run that waits for the designer. */
const madeUpWait = (projectId: string): CaptureEvent => ({
	projectId,
	state: 'waiting',
	message: 'Waiting for you',
	wait: {
		kind: 'asked',
		flowId: 'offers',
		flowName: 'Offers',
		screenName: 'Confirm the code',
		reason: 'Enter the code from the text message.',
		lastNote: 'Typed the code from the text message.',
		deadline: new Date(Date.now() + 9.5 * 60_000).toISOString(),
		inexact: false,
		error: null,
	},
});

/**
 * Which page the window shows. It starts on setup; once the Mac check is all ok and there are projects, it opens the
 * newest, unless the designer went elsewhere meanwhile (and only once: later visits to setup stay on setup). A page for a
 * project that is gone (deleted, or never there), the edit form included, falls back to setup.
 */
export function useNavigation() {
	const bridge = useBridge();
	const client = useQueryClient();
	const projects = useProjects();
	const setup = useSetupCheck();
	const [view, setView] = useState<View>({ kind: 'setup' });
	const [started, setStarted] = useState(false);
	const list: Project[] = projects.data?.projects ?? [];
	const gone = 'id' in view && !!view.id && !!projects.data && !list.some((p) => p.id === view.id);
	const current: View = gone ? { kind: 'setup' } : view;

	if (!started && setup.data && projects.data) {
		const newest = projects.data.projects[0];

		const asked = readSnapshotHint().view;

		setStarted(true);
		if (asked === 'settings' || asked === 'usage') {
			setView({ kind: asked });
		} else if (newest && asked) {
			void openAsked(newest.id, asked);
		} else if (newest && view.kind === 'setup' && setup.data.every((item) => item.ok)) {
			setView({ kind: 'project', id: newest.id });
		}
	}

	/** Only for `FLOW_SNAPSHOT` runs: opens the page they ask for on the newest project, whatever Setup says. */
	async function openAsked(id: string, asked: 'project' | 'form' | 'flow' | 'waiting') {
		if (asked === 'waiting') {
			client.setQueryData<CaptureEvent>(keys.capture(id), madeUpWait(id));

			return setView({ kind: 'project', id });
		}

		if (asked === 'project') return setView({ kind: 'project', id });
		if (asked === 'form') return setView({ kind: 'form', id });

		const flows = await client.fetchQuery({ queryKey: keys.flows(id), queryFn: () => bridge.getFlows(id) });

		setView({ kind: 'flow', id, flowId: flows.flows[0]?.id ?? null });
	}

	/** After a project is deleted: Setup is checked again, then the newest project opens if all is ok. */
	async function openStart() {
		setView({ kind: 'setup' });

		const items = await client
			.fetchQuery({ queryKey: keys.setup, queryFn: () => bridge.checkSetup(), staleTime: 0 })
			.catch(() => null);
		const newest = client.getQueryData<ProjectList>(keys.projects)?.projects[0];

		// Only if the designer hasn't gone elsewhere while the check ran.
		if (newest && items?.every((item) => item.ok)) {
			setView((now) => (now.kind === 'setup' ? { kind: 'project', id: newest.id } : now));
		}
	}

	return { view: current, setView, openStart, projects: list, notice: projects.data?.notice ?? null };
}
