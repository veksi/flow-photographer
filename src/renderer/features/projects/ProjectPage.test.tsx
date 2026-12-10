import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { Flow, OutdatedReport, Variants } from '../../../shared/types.ts';
import { createQueryClient, keys } from '../../lib/queries.ts';
import { designLinkFixture, emptyFlows, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ProjectPage } from './ProjectPage.tsx';
import { stackText } from './stackLabels.ts';

describe('ProjectPage', () => {
	test('shows the name, the app repo and the other settings in one line', () => {
		renderWithApp(<ProjectPage project={projectFixture({ name: 'Alpha' })} onEdit={() => {}} onEditFlow={() => {}} />);

		expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
		expect(screen.getByText('No app repo')).toBeInTheDocument();
		expect(screen.getByText('E2E repo: Not set')).toBeInTheDocument();
		expect(screen.getByText('Figma page: Not set')).toBeInTheDocument();
		expect(screen.getByText('Screenshot folder: /tmp/alpha')).toBeInTheDocument();
	});

	test('shows the set values, and notes that the screenshot folder is used without a Figma page', () => {
		renderWithApp(
			<ProjectPage
				project={projectFixture({
					figmaPage: 'https://www.figma.com/design/abc',
					appRepo: '/tmp/repo',
					e2eRepo: '/tmp/e2e',
				})}
				onEdit={() => {}}
				onEditFlow={() => {}}
			/>
		);

		expect(screen.getByText('/tmp/repo')).toBeInTheDocument();
		expect(screen.getByText('E2E repo: /tmp/e2e')).toBeInTheDocument();
		expect(screen.getByText('Figma page: https://www.figma.com/design/abc')).toBeInTheDocument();
		expect(screen.getByText('Screenshot folder: /tmp/alpha (used without a Figma page)')).toBeInTheDocument();
	});

	test('shows a tag for each stack, and the stack as the first entry of the settings line', () => {
		renderWithApp(
			<ProjectPage
				project={projectFixture({ appRepo: '/tmp/repo', stacks: ['next', 'angular'] })}
				onEdit={() => {}}
				onEditFlow={() => {}}
			/>
		);

		const header = within(screen.getByRole('banner'));

		expect(header.getByText('Next')).toBeInTheDocument();
		expect(header.getByText('Angular')).toBeInTheDocument();
		expect(header.getByText('Stack: Next, Angular')).toBeInTheDocument();
	});

	test('shows no tag without a detected stack', () => {
		renderWithApp(
			<ProjectPage
				project={projectFixture({ appRepo: '/tmp/repo', stacks: [] })}
				onEdit={() => {}}
				onEditFlow={() => {}}
			/>
		);

		expect(screen.getByText('Stack: Not detected')).toBeInTheDocument();
		expect(screen.queryByText('Next')).not.toBeInTheDocument();
	});

	test('Edit project calls onEdit', async () => {
		const onEdit = vi.fn();
		const { user } = renderWithApp(<ProjectPage project={projectFixture()} onEdit={onEdit} onEditFlow={() => {}} />);

		await user.click(screen.getByRole('button', { name: 'Edit project' }));

		expect(onEdit).toHaveBeenCalledTimes(1);
	});

	test('the scan button needs the app repo, and says "Scan project" before the first scan', async () => {
		const { rerender } = renderWithApp(
			<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />
		);

		expect(await screen.findByRole('button', { name: 'Scan project' })).toBeDisabled();

		rerender(
			<ProjectPage project={projectFixture({ appRepo: '/tmp/repo' })} onEdit={() => {}} onEditFlow={() => {}} />
		);

		expect(screen.getByRole('button', { name: 'Scan project' })).toBeEnabled();
	});

	test('shows the environment card and then the flows', async () => {
		renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />);

		expect(await screen.findAllByText('Not logged in')).toHaveLength(2);

		const card = screen.getByRole('heading', { level: 2, name: 'Test environment' }).closest('section');

		expect(card).not.toBeNull();
		expect(within(card as HTMLElement).getByText('https://alpha.example.com')).toBeInTheDocument();
		expect(within(card as HTMLElement).getByRole('button', { name: 'Log in' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 2, name: 'Flows' })).toBeInTheDocument();
		expect(card?.compareDocumentPosition(screen.getByRole('heading', { name: 'Flows' }))).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING
		);
	});

	test('shows the possible-duplicates banner between the environment card and the flows', async () => {
		const hidden = {
			id: 'sign',
			name: 'Contract signing',
			start: '/sign',
			access: 'logged-out' as const,
			accessFrom: 'scan' as const,
			origin: 'scan' as const,
			edited: false,
			missing: false,
			state: 'deleted' as const,
			hiddenAt: '2026-11-24T10:00:00.000Z',
			addedAt: null,
			files: [],
			notes: '',
			screens: [],
		};
		const conflict = {
			id: 'flow:signature',
			kind: 'flow' as const,
			hiddenId: 'sign',
			reason: 'The route moved.',
			from: 'claude' as const,
			item: { name: 'Sign the contract', start: '/signature', access: 'logged-out' as const, screens: [] },
		};
		const getFlows = vi.fn(async () => ({ ...emptyFlows, flows: [hidden], conflicts: [conflict] }));
		renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />, {
			bridge: fakeBridge({ getFlows }),
		});

		const banner = await screen.findByRole('status');
		const card = screen.getByRole('heading', { level: 2, name: 'Test environment' }).closest('section') as HTMLElement;

		expect(card.compareDocumentPosition(banner)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(banner.compareDocumentPosition(screen.getByRole('heading', { name: 'Flows' }))).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING
		);
	});

	test('shows no possible-duplicates banner without duplicates', async () => {
		renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />);

		await screen.findByText(/No flows yet/);

		expect(screen.queryByRole('status')).not.toBeInTheDocument();
	});
});

const activeFlow = (id: string, screens: number): Flow => ({
	id,
	name: `Flow ${id}`,
	start: `/${id}`,
	access: 'logged-out',
	accessFrom: 'scan',
	origin: 'scan',
	edited: false,
	missing: false,
	state: 'active',
	hiddenAt: null,
	addedAt: null,
	files: [],
	notes: '',
	screens: Array.from({ length: screens }, (_, index) => ({
		id: `${id}${index}`,
		name: `Screen ${index}`,
		kind: 'page' as const,
		origin: 'scan' as const,
		edited: false,
		missing: false,
		deleted: false,
	})),
});
const flowsBridge = () =>
	fakeBridge({
		getFlows: vi.fn(async () => ({
			...emptyFlows,
			scannedAt: '2026-11-01T10:00:00.000Z',
			flows: [activeFlow('a', 3), activeFlow('b', 2)],
		})),
	});

describe('Take screenshots', () => {
	const take = () => screen.getByRole('button', { name: 'Take screenshots' });
	const page = (repo: string | null = '/tmp/repo') => (
		<ProjectPage project={projectFixture({ appRepo: repo })} onEdit={() => {}} onEditFlow={() => {}} />
	);

	test('sits before the scan button in the header, with Edit project first', async () => {
		renderWithApp(page(), { bridge: flowsBridge() });

		await screen.findByText('Flow a');

		const header = within(screen.getByRole('banner'));
		const names = header.getAllByRole('button').map((button) => button.textContent);

		expect(names).toEqual(['Edit project', 'Share', 'Take screenshots', 'Refresh']);
	});

	test('opens the sheet for the whole project', async () => {
		const { user } = renderWithApp(page(), { bridge: flowsBridge() });

		await screen.findByText('Flow a');
		await user.click(take());

		expect(screen.getByRole('dialog', { name: 'Take screenshots' })).toBeInTheDocument();
		expect(screen.getByText('2 flows · 5 screens × 1 variant = 5 screenshots')).toBeInTheDocument();
	});

	test('a flow row opens it for that flow, and Cancel closes it', async () => {
		const { user } = renderWithApp(page(), { bridge: flowsBridge() });

		await screen.findByText('Flow a');
		await user.click(
			within(screen.getByText('Flow b').closest('[role="row"]') as HTMLElement).getByRole('button', {
				name: 'Take screenshots of this flow',
			})
		);

		expect(screen.getByText('1 flow · 2 screens × 1 variant = 2 screenshots')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog', { name: 'Take screenshots' })).not.toBeInTheDocument();
	});

	test('needs an app repo', async () => {
		renderWithApp(page(null), { bridge: flowsBridge() });

		await screen.findByText('Flow a');

		expect(take()).toBeDisabled();
	});

	test('needs an active flow', async () => {
		renderWithApp(page());

		await screen.findByText(/No flows yet/);

		expect(take()).toBeDisabled();
	});

	test('waits while a run is going', async () => {
		const { bridge } = renderWithApp(page(), { bridge: flowsBridge() });

		await screen.findByText('Flow a');
		expect(take()).toBeEnabled();

		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'starting' }));
		await waitFor(() => expect(take()).toBeDisabled());

		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'cancelled' }));
		await waitFor(() => expect(take()).toBeEnabled());
	});
});

const variants: Variants = { widths: [1440, 390], themes: ['light'], languages: [] };
const report: OutdatedReport = {
	commit: 'abc1234',
	notice: null,
	screens: {
		[screenStoreKey('a', 'a0')]: { state: 'outdated', reason: 'src/a.tsx changed.' },
		[screenStoreKey('a', 'a1')]: { state: 'cant-tell', reason: 'Refresh the flows.' },
		[screenStoreKey('b', 'b1')]: { state: 'maybe-outdated', reason: 'src/shared.ts changed.' },
		[screenStoreKey('b', 'b0')]: { state: 'fresh', reason: null },
	},
};
const bridgeWith = (own: OutdatedReport, flows: Flow[] = [activeFlow('a', 3), activeFlow('b', 2)]) =>
	fakeBridge({
		getFlows: vi.fn(async () => ({ ...emptyFlows, scannedAt: '2026-11-01T10:00:00.000Z', flows })),
		getOutdated: vi.fn(async () => own),
	});
const outdatedPage = (id = 'alpha') => (
	<ProjectPage
		project={projectFixture({ id, appRepo: '/tmp/repo', variants })}
		onEdit={() => {}}
		onEditFlow={() => {}}
	/>
);
const headerNames = () =>
	within(screen.getByRole('banner'))
		.getAllByRole('button')
		.map((button) => button.getAttribute('aria-label') ?? button.textContent);
/** Opens the menu `menu` of the filter bar and ticks the choice that starts with `choice`. */
async function tick(user: UserEvent, menu: string, choice: string) {
	await user.click(screen.getByRole('button', { name: new RegExp(`^${menu}`) }));
	await user.click(screen.getByRole('menuitemcheckbox', { name: new RegExp(`^${choice}`) }));
	await user.keyboard('{Escape}');
}

describe('the outdated report', () => {
	test('asks what is outdated on render, and again after a scan and after a run end', async () => {
		const { bridge } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });

		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledWith('alpha'));
		expect(bridge.getOutdated).toHaveBeenCalledTimes(1);

		await act(async () => bridge.emitScan({ projectId: 'alpha', state: 'done' }));
		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(2));

		await act(async () => bridge.emitCapture({ projectId: 'alpha', state: 'done', message: '2 screens taken.' }));
		await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalledTimes(3));
	});

	test('says when the app repo could not be fetched', async () => {
		renderWithApp(outdatedPage(), {
			bridge: bridgeWith({ ...report, notice: "Couldn't fetch the app repo; using what was fetched last." }),
		});

		expect(await screen.findByText("Couldn't fetch the app repo; using what was fetched last.")).toBeInTheDocument();
	});

	test('shows no notice when there is none', async () => {
		const { bridge } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });

		await screen.findByRole('button', { name: 'Show the 2 outdated screens' });

		expect(bridge.getOutdated).toHaveBeenCalled();
		expect(screen.queryByText(/Couldn't fetch/)).not.toBeInTheDocument();
	});
});

test('the outdated link counts what the Outdated filter shows, and sets it', async () => {
	const { user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });
	const link = await screen.findByRole('button', { name: 'Show the 2 outdated screens' });

	expect(headerNames()).toEqual([
		'Edit project',
		'Share',
		'Take screenshots',
		'Show the 2 outdated screens',
		'Refresh',
	]);
	expect(within(screen.getByRole('banner')).getByText('2 outdated')).toBeInTheDocument();

	await user.click(link);

	expect(screen.getByRole('button', { name: 'Remove filter: Outdated' })).toBeInTheDocument();
	expect(
		within(screen.getByText('Flow a').closest('[role="row"]') as HTMLElement).getByText('1 of 3 screens match')
	).toBeInTheDocument();
	expect(
		within(screen.getByText('Flow b').closest('[role="row"]') as HTMLElement).getByText('1 of 2 screens match')
	).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Take screenshots (2 screens)' })).toBeInTheDocument();
});

test('the outdated link leaves out deleted screens and hidden flows', async () => {
	const flowA = activeFlow('a', 2);
	const flowC: Flow = { ...activeFlow('c', 1), state: 'ignored', hiddenAt: '2026-11-02T10:00:00.000Z' };

	flowA.screens[1] = { ...flowA.screens[1], deleted: true };

	renderWithApp(outdatedPage(), {
		bridge: bridgeWith(
			{
				commit: 'abc1234',
				notice: null,
				screens: {
					[screenStoreKey('a', 'a0')]: { state: 'outdated', reason: 'src/a.tsx changed.' },
					[screenStoreKey('a', 'a1')]: { state: 'outdated', reason: 'src/a.tsx changed.' },
					[screenStoreKey('c', 'c0')]: { state: 'outdated', reason: 'src/c.tsx changed.' },
				},
			},
			[flowA, flowC]
		),
	});

	expect(await screen.findByRole('button', { name: 'Show the 1 outdated screen' })).toHaveTextContent('1 outdated');
});

test('no outdated link when nothing is outdated, even with screens that can’t be told', async () => {
	const { bridge } = renderWithApp(outdatedPage(), {
		bridge: bridgeWith({
			commit: 'abc1234',
			notice: null,
			screens: { [screenStoreKey('a', 'a1')]: { state: 'cant-tell', reason: 'Refresh the flows.' } },
		}),
	});

	await screen.findByText('Flow a');
	await waitFor(() => expect(bridge.getOutdated).toHaveBeenCalled());

	expect(screen.queryByRole('button', { name: /outdated/i })).not.toBeInTheDocument();
});

test('with a filter, Take screenshots starts a run for exactly the matching screens', async () => {
	const { bridge, user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });

	await user.click(await screen.findByRole('button', { name: 'Show the 2 outdated screens' }));
	await user.click(screen.getByRole('button', { name: 'Take screenshots (2 screens)' }));

	expect(screen.getByRole('dialog', { name: 'Take screenshots' })).toBeInTheDocument();
	expect(screen.getByText('2 flows · 2 screens × 2 variants = 4 screenshots')).toBeInTheDocument();
	expect(screen.getByText('Only the screens that match your filter.')).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Start' }));

	expect(bridge.startCapture).toHaveBeenCalledWith(
		'alpha',
		{
			kind: 'screens',
			screens: [
				{ flowId: 'a', screenId: 'a0' },
				{ flowId: 'b', screenId: 'b1' },
			],
		},
		variants,
		false
	);
});

test('with no filter, Take screenshots starts a project run and the sheet has no filter line', async () => {
	const { bridge, user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });

	await screen.findByText('Flow a');
	await user.click(screen.getByRole('button', { name: 'Take screenshots' }));

	expect(screen.getByText('2 flows · 5 screens × 2 variants = 10 screenshots')).toBeInTheDocument();
	expect(screen.queryByText('Only the screens that match your filter.')).not.toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Start' }));

	expect(bridge.startCapture).toHaveBeenCalledWith('alpha', { kind: 'project' }, variants, false);
});

test('a filter that shows only hidden flows turns Take screenshots off', async () => {
	const hidden: Flow = { ...activeFlow('c', 2), state: 'ignored', hiddenAt: '2026-11-02T10:00:00.000Z' };
	const { user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report, [activeFlow('a', 3), hidden]) });

	await screen.findByText('Flow a');
	expect(screen.getByRole('button', { name: 'Take screenshots' })).toBeEnabled();

	await tick(user, 'Status', 'Ignored');

	expect(screen.getByRole('button', { name: 'Take screenshots (0 screens)' })).toBeDisabled();
});

test('the filter is still set after a visit to another project', async () => {
	const client = createQueryClient();
	const box = () => screen.findByRole('searchbox', { name: 'Search flows and screens' });
	const first = renderWithApp(outdatedPage('alpha'), { bridge: bridgeWith(report), client });

	await first.user.type(await box(), 'offer');
	expect(await box()).toHaveValue('offer');
	first.unmount();

	const other = renderWithApp(outdatedPage('beta'), { bridge: bridgeWith(report), client });

	expect(await box()).toHaveValue('');
	other.unmount();

	renderWithApp(outdatedPage('alpha'), { bridge: bridgeWith(report), client });

	expect(await box()).toHaveValue('offer');
});

describe('design links on the project page', () => {
	test('stay quiet: nothing outside the flow editor mentions a design frame or comparing', async () => {
		const key = screenStoreKey('a', 's1');
		const { bridge } = renderWithApp(
			<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />,
			{
				bridge: fakeBridge({
					getDesignLinks: vi.fn(async () => ({ [key]: designLinkFixture })),
					getCaptures: vi.fn(async () => ({
						version: 1 as const,
						lastRun: null,
						screens: { [key]: { captures: {}, last: null } },
					})),
				}),
			}
		);

		await waitFor(() => expect(bridge.getCaptures).toHaveBeenCalled());

		const nudge = /design frame|compare with design/i;

		expect(document.body.textContent).not.toMatch(nudge);
		expect(
			Array.from(document.querySelectorAll('[aria-label]')).filter((element) =>
				nudge.test(element.getAttribute('aria-label') ?? '')
			)
		).toEqual([]);
	});
});

describe('stackText', () => {
	test.each([
		[{ appRepo: null, stacks: null }, 'Not set'],
		[{ appRepo: null, stacks: ['vue' as const] }, 'Not set'],
		[{ appRepo: '/tmp/repo', stacks: null }, 'Not checked yet'],
		[{ appRepo: '/tmp/repo', stacks: [] }, 'Not detected'],
		[{ appRepo: '/tmp/repo', stacks: ['vue' as const] }, 'Vue'],
		[{ appRepo: '/tmp/repo', stacks: ['next' as const, 'react' as const] }, 'Next, React'],
	])('%j reads "%s"', (project, text) => {
		expect(stackText(project)).toBe(text);
	});
});

describe('the notice after an import', () => {
	test('shows once and can be dismissed', async () => {
		const onDismissNotice = vi.fn();
		const { user } = renderWithApp(
			<ProjectPage
				project={projectFixture()}
				onEdit={() => {}}
				onEditFlow={() => {}}
				notice="Add your app repo (Edit) to use Refresh, and log in to take screenshots."
				onDismissNotice={onDismissNotice}
			/>
		);

		expect(
			screen.getByText('Add your app repo (Edit) to use Refresh, and log in to take screenshots.')
		).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(onDismissNotice).toHaveBeenCalledOnce();
	});

	test('is not there without one', () => {
		renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} onEditFlow={() => {}} />);

		expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
	});
});

test('the summary counts the screens Take screenshots takes, not those of hidden flows', async () => {
	const hidden: Flow = { ...activeFlow('c', 2), state: 'ignored', hiddenAt: '2026-11-02T10:00:00.000Z' };
	const { user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report, [activeFlow('a', 3), hidden]) });

	await screen.findByText('Flow a');
	await tick(user, 'Status', 'Ready');
	await tick(user, 'Status', 'Ignored');

	expect(screen.getByText('Flow c')).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Take screenshots (3 screens)' })).toBeEnabled();
	expect(screen.getByText('2 of 2 flows · 3 screens')).toBeInTheDocument();
});

test('the open run sheet follows the filter when the outdated report changes', async () => {
	const { bridge, client, user } = renderWithApp(outdatedPage(), { bridge: bridgeWith(report) });

	await user.click(await screen.findByRole('button', { name: 'Show the 2 outdated screens' }));
	await user.click(screen.getByRole('button', { name: 'Take screenshots (2 screens)' }));

	expect(screen.getByText('2 flows · 2 screens × 2 variants = 4 screenshots')).toBeInTheDocument();

	act(() =>
		client.setQueryData<OutdatedReport>(keys.outdated('alpha'), {
			...report,
			screens: { ...report.screens, [screenStoreKey('a', 'a2')]: { state: 'outdated', reason: 'src/a.tsx changed.' } },
		})
	);

	expect(await screen.findByText('2 flows · 3 screens × 2 variants = 6 screenshots')).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Start' }));

	expect(bridge.startCapture).toHaveBeenCalledWith(
		'alpha',
		{
			kind: 'screens',
			screens: [
				{ flowId: 'a', screenId: 'a0' },
				{ flowId: 'a', screenId: 'a2' },
				{ flowId: 'b', screenId: 'b1' },
			],
		},
		variants,
		false
	);
});
