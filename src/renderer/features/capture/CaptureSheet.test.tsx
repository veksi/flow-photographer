import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { CaptureScope, Flow, FlowList, RecipeBook, Screen } from '../../../shared/types.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { CaptureSheet } from './CaptureSheet.tsx';

const screenFixture = (id: string, overrides: Partial<Screen> = {}): Screen => ({
	id,
	name: id,
	kind: 'page',
	origin: 'scan',
	edited: false,
	missing: false,
	deleted: false,
	...overrides,
});

const flowFixture = (id: string, screens: Screen[], overrides: Partial<Flow> = {}): Flow => ({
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
	screens,
	...overrides,
});

const listOf = (...flows: Flow[]): FlowList => ({
	scannedAt: null,
	dismissed: [],
	conflicts: [],
	resolved: [],
	sharedFiles: [],
	flows,
});

/** Two flows with 3 and 2 live screens (and a deleted one that doesn't count). */
const list = listOf(
	flowFixture('a', [
		screenFixture('a1'),
		screenFixture('a2'),
		screenFixture('a3'),
		screenFixture('a4', { deleted: true }),
	]),
	flowFixture('b', [screenFixture('b1'), screenFixture('b2')]),
	flowFixture('c', [screenFixture('c1')], { state: 'ignored' })
);
const scope: CaptureScope = { kind: 'flows', flowIds: ['a', 'b'] };
const project = projectFixture({
	variants: { widths: [1440, 390], themes: ['light'], languages: [] },
});

describe('CaptureSheet', () => {
	test('says what a run takes: flows, screens and variants', () => {
		renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />);

		expect(screen.getByRole('dialog', { name: 'Take screenshots' })).toBeInTheDocument();
		expect(screen.getByText('2 flows · 5 screens × 2 variants = 10 screenshots')).toBeInTheDocument();
	});

	test('counts a whole project as its active flows, and single screens as they are', () => {
		const { unmount } = renderWithApp(
			<CaptureSheet project={project} list={list} scope={{ kind: 'project' }} onClose={() => {}} />
		);

		expect(screen.getByText('2 flows · 5 screens × 2 variants = 10 screenshots')).toBeInTheDocument();
		unmount();

		renderWithApp(
			<CaptureSheet
				project={project}
				list={list}
				scope={{ kind: 'screens', screens: [{ flowId: 'b', screenId: 'b2' }] }}
				onClose={() => {}}
			/>
		);

		expect(screen.getByText('1 flow · 1 screen × 2 variants = 2 screenshots')).toBeInTheDocument();
	});

	test('lists only the project’s own variants, all checked', () => {
		renderWithApp(
			<CaptureSheet
				project={projectFixture({
					variants: { widths: [1440, 768], themes: ['light', 'dark'], languages: ['en', 'hr'] },
				})}
				list={list}
				scope={scope}
				onClose={() => {}}
			/>
		);

		for (const name of ['1440', '768', 'Light', 'Dark', 'en', 'hr']) {
			expect(screen.getByRole('checkbox', { name })).toBeChecked();
		}
		expect(screen.queryByRole('checkbox', { name: '1024' })).not.toBeInTheDocument();
		expect(screen.queryByRole('checkbox', { name: '390' })).not.toBeInTheDocument();
		expect(screen.getByText('2 flows · 5 screens × 8 variants = 40 screenshots')).toBeInTheDocument();
	});

	test('unchecking a variant updates the count, and the last width disables Start', async () => {
		const { user } = renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />);

		await user.click(screen.getByRole('checkbox', { name: '390' }));

		expect(screen.getByText('2 flows · 5 screens × 1 variant = 5 screenshots')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();

		await user.click(screen.getByRole('checkbox', { name: '1440' }));

		expect(screen.getByText('2 flows · 5 screens × 0 variants = 0 screenshots')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
	});

	test('Start sends the choice and closes', async () => {
		const onClose = vi.fn();
		const { bridge, user } = renderWithApp(
			<CaptureSheet project={project} list={list} scope={scope} onClose={onClose} />
		);

		await user.click(screen.getByRole('checkbox', { name: '390' }));
		await user.click(screen.getByRole('button', { name: 'Start' }));

		expect(bridge.startCapture).toHaveBeenCalledWith(
			'alpha',
			scope,
			{ widths: [1440], themes: ['light'], languages: [] },
			false
		);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	test('Start sends the project’s languages the designer kept', async () => {
		const { bridge, user } = renderWithApp(
			<CaptureSheet
				project={projectFixture({ variants: { widths: [1440], themes: ['light'], languages: ['en', 'hr'] } })}
				list={list}
				scope={scope}
				onClose={() => {}}
			/>
		);

		await user.click(screen.getByRole('checkbox', { name: 'hr' }));
		await user.click(screen.getByRole('button', { name: 'Start' }));

		expect(bridge.startCapture).toHaveBeenCalledWith(
			'alpha',
			scope,
			{ widths: [1440], themes: ['light'], languages: ['en'] },
			false
		);
	});

	test('a failed start is kept as the run’s state, for the page to show', async () => {
		const { client, user } = renderWithApp(
			<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />,
			{
				bridge: fakeBridge({
					startCapture: vi.fn(async () => {
						throw new Error("Error invoking remote method 'capture:start': Error: Nothing to take.");
					}),
				}),
			}
		);

		await user.click(screen.getByRole('button', { name: 'Start' }));

		await waitFor(() =>
			expect(client.getQueryData(['capture', 'alpha'])).toEqual({
				projectId: 'alpha',
				state: 'failed',
				message: "Couldn't start the screenshots: Nothing to take.",
			})
		);
	});

	test('Cancel and Escape close without starting', async () => {
		const onClose = vi.fn();
		const { bridge, user } = renderWithApp(
			<CaptureSheet project={project} list={list} scope={scope} onClose={onClose} />
		);

		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledTimes(1);

		// The browser turns Escape into the dialog's cancel event.
		fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
		expect(onClose).toHaveBeenCalledTimes(2);
		expect(bridge.startCapture).not.toHaveBeenCalled();
	});

	describe('Explain changes with Claude', () => {
		const explain = () => screen.getByRole('checkbox', { name: 'Explain changes with Claude' });

		test('is unchecked, with what it costs', () => {
			renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />);

			expect(explain()).not.toBeChecked();
			expect(screen.getByText('Uses Claude tokens: one short look per changed screen.')).toBeInTheDocument();
		});

		test('checking it makes Start send true', async () => {
			const { bridge, user } = renderWithApp(
				<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />
			);

			await user.click(explain());
			await user.click(screen.getByRole('button', { name: 'Start' }));

			expect(bridge.startCapture).toHaveBeenCalledWith(
				'alpha',
				scope,
				{ widths: [1440, 390], themes: ['light'], languages: [] },
				true
			);
		});

		test('is unchecked again when the sheet is opened again', async () => {
			function Reopening() {
				const [open, setOpen] = useState(true);

				return open ? (
					<CaptureSheet project={project} list={list} scope={scope} onClose={() => setOpen(false)} />
				) : (
					<button onClick={() => setOpen(true)}>Open</button>
				);
			}

			const { user } = renderWithApp(<Reopening />);

			await user.click(explain());
			expect(explain()).toBeChecked();

			await user.click(screen.getByRole('button', { name: 'Cancel' }));
			await user.click(screen.getByRole('button', { name: 'Open' }));

			expect(explain()).not.toBeChecked();
		});

		test('does not take its start from the last run', async () => {
			const lastRun = {
				finishedAt: '2026-11-30T10:00:00.000Z',
				taken: 1,
				couldnt: 0,
				recipeBroke: 0,
				images: 1,
				missedImages: [],
				blocked: [],
				unmatched: [],
				invalid: [],
				loginExpired: false,
				cancelled: false,
				changed: 1,
				newScreens: 0,
				explain: 'done' as const,
			};

			renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />, {
				bridge: fakeBridge({ getCaptures: vi.fn(async () => ({ version: 1 as const, screens: {}, lastRun })) }),
			});

			await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
			expect(explain()).not.toBeChecked();
		});
	});

	describe('Claude may submit forms', () => {
		test('is a switch with its warning, and turning it on tells the app', async () => {
			const { bridge, user } = renderWithApp(
				<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />
			);
			const toggle = screen.getByRole('switch', { name: 'Claude may submit forms' });

			expect(toggle).not.toBeChecked();
			expect(
				screen.getByText('Submits can create or change data. Turn this on only for a test environment.')
			).toBeInTheDocument();

			await user.click(toggle);

			expect(bridge.setAllowFormSubmit).toHaveBeenCalledWith('alpha', true);
			expect(toggle).toBeChecked();
		});

		test('goes back off and says why when the app could not save it', async () => {
			const { user } = renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />, {
				bridge: fakeBridge({
					setAllowFormSubmit: vi.fn(async () => {
						throw new Error("Error invoking remote method 'projects:allow-form-submit': Error: Disk full");
					}),
				}),
			});

			await user.click(screen.getByRole('switch', { name: 'Claude may submit forms' }));

			expect(await screen.findByText("Couldn't save the setting: Disk full")).toBeInTheDocument();
			expect(screen.getByRole('switch', { name: 'Claude may submit forms' })).not.toBeChecked();
		});

		test('starts on the project’s setting', () => {
			renderWithApp(
				<CaptureSheet
					project={projectFixture({ allowFormSubmit: true })}
					list={list}
					scope={scope}
					onClose={() => {}}
				/>
			);

			expect(screen.getByRole('switch', { name: 'Claude may submit forms' })).toBeChecked();
		});
	});

	describe('the login', () => {
		const loggedIn = listOf(
			flowFixture('a', [screenFixture('a1')], { access: 'logged-in' }),
			flowFixture('b', [screenFixture('b1')])
		);
		const notice = 'Log in first. Use the Log in card on the project page.';

		test('an expired session blocks a run that has a logged-in flow', async () => {
			const { bridge } = renderWithApp(
				<CaptureSheet project={project} list={loggedIn} scope={{ kind: 'project' }} onClose={() => {}} />,
				{ bridge: fakeBridge({ checkSession: vi.fn(async () => ({ state: 'expired' as const })) }) }
			);

			expect(await screen.findByText(notice)).toBeInTheDocument();
			expect(bridge.checkSession).toHaveBeenCalledWith('alpha');
			expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
		});

		test('a project that was never logged in blocks it too', async () => {
			renderWithApp(<CaptureSheet project={project} list={loggedIn} scope={{ kind: 'project' }} onClose={() => {}} />, {
				bridge: fakeBridge({ checkSession: vi.fn(async () => ({ state: 'none' as const })) }),
			});

			expect(await screen.findByText(notice)).toBeInTheDocument();
		});

		test('a good session does not', async () => {
			const { bridge } = renderWithApp(
				<CaptureSheet project={project} list={loggedIn} scope={{ kind: 'project' }} onClose={() => {}} />,
				{ bridge: fakeBridge({ checkSession: vi.fn(async () => ({ state: 'logged-in' as const })) }) }
			);

			await waitFor(() => expect(bridge.checkSession).toHaveBeenCalledTimes(1));
			expect(screen.queryByText(notice)).not.toBeInTheDocument();
			expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
		});

		test('flows that start logged out never ask for it', async () => {
			const { bridge } = renderWithApp(
				<CaptureSheet project={project} list={loggedIn} scope={{ kind: 'flows', flowIds: ['b'] }} onClose={() => {}} />,
				{ bridge: fakeBridge({ checkSession: vi.fn(async () => ({ state: 'expired' as const })) }) }
			);

			expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
			expect(screen.queryByText(notice)).not.toBeInTheDocument();
			expect(bridge.checkSession).not.toHaveBeenCalled();
		});
	});
});

test('says a filtered run is narrowed, and says nothing otherwise', () => {
	const screens: CaptureScope = { kind: 'screens', screens: [{ flowId: 'a', screenId: 'a1' }] };
	const line = 'Only the screens that match your filter.';
	const { unmount } = renderWithApp(
		<CaptureSheet project={project} list={list} scope={screens} filtered onClose={() => {}} />
	);

	expect(screen.getByText(line)).toBeInTheDocument();
	unmount();

	renderWithApp(<CaptureSheet project={project} list={list} scope={screens} onClose={() => {}} />);

	expect(screen.queryByText(line)).not.toBeInTheDocument();
});

const withHandStep = (...flowIds: string[]): RecipeBook => ({
	version: 1,
	screens: Object.fromEntries(
		flowIds.map((id) => [
			screenStoreKey(id, `${id}1`),
			{
				recipe: {
					steps: [{ do: 'hand', hand: { reason: 'Log in', note: '', end: { path: '/', heading: '' } } }],
					end: { path: '/', status: 200, heading: 'x' },
					language: null,
					savedAt: '2026-12-01T10:00:00.000Z',
					broken: null,
				},
				byVariant: {},
			},
		])
	),
});

test("the sheet says how many of the run's flows have a step by hand, in the singular and the plural", async () => {
	const { unmount } = renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />, {
		bridge: fakeBridge({ getRecipes: vi.fn(async () => withHandStep('a')) }),
	});

	expect(
		await screen.findByText('1 flow has a step you do by hand. It is taken first, and the run waits for you there.')
	).toBeInTheDocument();
	unmount();

	renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />, {
		bridge: fakeBridge({ getRecipes: vi.fn(async () => withHandStep('a', 'b', 'c')) }),
	});

	// Flow c is ignored, so the run does not take it.
	expect(
		await screen.findByText(
			'2 flows have a step you do by hand. They are taken first, and the run waits for you there.'
		)
	).toBeInTheDocument();
});

test("the sheet says nothing about steps by hand when none of the run's flows has one", async () => {
	const getRecipes = vi.fn(async () => withHandStep('c'));

	renderWithApp(<CaptureSheet project={project} list={list} scope={scope} onClose={() => {}} />, {
		bridge: fakeBridge({ getRecipes }),
	});

	await waitFor(() => expect(getRecipes).toHaveBeenCalled());
	await screen.findByText('2 flows · 5 screens × 2 variants = 10 screenshots');

	expect(screen.queryByText(/step you do by hand/)).not.toBeInTheDocument();
});
