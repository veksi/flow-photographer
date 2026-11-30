import { screen, waitFor, act, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useProjects, keys } from '../../lib/queries.ts';
import { fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ProjectForm } from './ProjectForm.tsx';

/** What a save sends for the capture settings of a project that has the defaults. */
const defaultSettings = {
	variants: { widths: [1440], themes: ['light'], languages: [] },
	masking: { detectors: { email: true, iban: true, phone: true, card: true }, selectors: [] },
	allowFormSubmit: false,
	allowedWritePaths: [],
};

const handlers = () => ({ onSaved: vi.fn(), onCancel: vi.fn(), onDeleted: vi.fn() });

function Projects() {
	useProjects();

	return null;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('ProjectForm', () => {
	test('shows each field error from a failed save and enables Save again', async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveProject: vi.fn(async () => ({
					ok: false as const,
					errors: { testAddress: 'Use an http or https address.' },
				})),
			}),
		});

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await user.type(screen.getByLabelText('Test environment address'), 'ftp://shop.example.com');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		expect(await screen.findByText('Use an http or https address.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Save project' })).toBeEnabled();
	});

	test('shows an error that belongs to no field above the buttons', async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveProject: vi.fn(async () => ({ ok: false as const, errors: { form: 'Could not save.' } })),
			}),
		});

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await user.type(screen.getByLabelText('Test environment address'), 'https://shop.example.com');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		expect(await screen.findByText('Could not save.')).toBeInTheDocument();
	});

	test('shows the message when saving throws', async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveProject: vi.fn(async () => {
					throw new Error('Disk full');
				}),
			}),
		});

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await user.type(screen.getByLabelText('Test environment address'), 'https://shop.example.com');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		expect(await screen.findByText('Disk full')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Save project' })).toBeEnabled();
	});

	test("shows a failure from the main process without Electron's prefix", async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveProject: vi.fn(async () => {
					throw new Error("Error invoking remote method 'projects:save': Error: Disk full");
				}),
			}),
		});

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await user.type(screen.getByLabelText('Test environment address'), 'https://shop.example.com');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		expect(await screen.findByText('Disk full')).toBeInTheDocument();
	});

	test("shows a failed delete without Electron's prefix", async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const { user } = renderWithApp(<ProjectForm project={projectFixture()} {...handlers()} />, {
			bridge: fakeBridge({
				deleteProject: vi.fn(async () => {
					throw new Error("Error invoking remote method 'projects:delete': Error: Locked");
				}),
			}),
		});

		await user.click(screen.getByRole('button', { name: 'Delete project' }));

		expect(await screen.findByText('Locked')).toBeInTheDocument();
	});

	test('keeps what the designer typed when an event arrives', async () => {
		const { bridge, client, user } = renderWithApp(
			<>
				<Projects />
				<ProjectForm project={null} {...handlers()} />
			</>
		);

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(1));
		await act(async () => {
			bridge.emitLogin({ projectId: 'shop', state: 'logged-in' });
			await client.invalidateQueries({ queryKey: keys.projects });
		});

		expect(bridge.listProjects).toHaveBeenCalledTimes(3);
		expect(screen.getByLabelText('Name')).toHaveValue('Shop');
	});

	test('shows the default folder for a new project, under the folder the app says and named as the app will name it', async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />);
		const folder = () => screen.getByLabelText('Screenshot folder');

		await waitFor(() =>
			expect(folder()).toHaveAttribute('placeholder', '/Users/me/Pictures/Flow Photographer/Project')
		);

		await user.type(screen.getByLabelText('Name'), 'A/B');
		expect(folder()).toHaveAttribute('placeholder', '/Users/me/Pictures/Flow Photographer/A-B');

		// The same limits as the folder the app makes: at most 80 characters.
		await user.clear(screen.getByLabelText('Name'));
		await user.type(screen.getByLabelText('Name'), 'x'.repeat(90));
		expect(folder()).toHaveAttribute('placeholder', `/Users/me/Pictures/Flow Photographer/${'x'.repeat(80)}`);
	});

	test('shows no default folder until the app has said where it is, and none when editing', async () => {
		const never = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({ appInfo: vi.fn(() => new Promise<never>(() => {})) }),
		});

		expect(screen.getByLabelText('Screenshot folder')).not.toHaveAttribute('placeholder');
		never.unmount();

		renderWithApp(<ProjectForm project={projectFixture()} {...handlers()} />);
		await waitFor(() => expect(screen.getByLabelText('Screenshot folder')).toHaveValue('/tmp/alpha'));
		expect(screen.getByLabelText('Screenshot folder')).not.toHaveAttribute('placeholder');
	});

	test('has no default folder placeholder when editing', () => {
		renderWithApp(<ProjectForm project={projectFixture()} {...handlers()} />);

		expect(screen.getByLabelText('Screenshot folder')).not.toHaveAttribute('placeholder');
	});

	test('has the same fields, hints and placeholders as before', () => {
		renderWithApp(<ProjectForm project={null} {...handlers()} />);

		expect(screen.getByRole('heading', { level: 1, name: 'Add project' })).toBeInTheDocument();
		expect(screen.getByLabelText('Name')).toHaveFocus();
		expect(screen.getByLabelText('Test environment address')).toHaveAttribute('placeholder', 'https://');
		expect(screen.getByText('Where the app runs. The login window opens here.')).toBeInTheDocument();
		expect(screen.getByLabelText('App repo')).toHaveAttribute('placeholder', 'Not set');
		expect(screen.getByLabelText('E2E repo')).toHaveAttribute('placeholder', 'Not set');
		expect(screen.getByLabelText('Figma page')).toHaveAttribute('placeholder', 'https://www.figma.com/design/…');
		expect(screen.getByText('Used when there is no Figma page.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Delete project' })).not.toBeInTheDocument();
	});

	test('says what to fill in and groups the fields under three captions', () => {
		renderWithApp(<ProjectForm project={null} {...handlers()} />);

		expect(screen.getByText('A name and the address of its test environment are enough to start.')).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Basics' })).toContainElement(screen.getByLabelText('Name'));
		expect(screen.getByRole('region', { name: 'Code and design' })).toContainElement(screen.getByLabelText('App repo'));
		expect(screen.getByRole('region', { name: 'Screenshots' })).toContainElement(
			screen.getByLabelText('Screenshot folder')
		);
	});

	test('shows "optional" next to the optional fields only', () => {
		renderWithApp(<ProjectForm project={null} {...handlers()} />);

		// App repo, E2E repo and Figma page.
		expect(screen.getAllByText('optional')).toHaveLength(3);
		expect(screen.getByText('Name').nextElementSibling).toBeNull();
	});

	test('names each clear button after its field', () => {
		renderWithApp(<ProjectForm project={null} {...handlers()} />);

		for (const label of ['App repo', 'E2E repo', 'Screenshot folder']) {
			expect(screen.getByRole('button', { name: `Clear ${label}` })).toBeInTheDocument();
		}
	});

	test('titles the form after the project and has no subtitle when editing', () => {
		renderWithApp(<ProjectForm project={projectFixture({ name: 'Alpha' })} {...handlers()} />);

		expect(screen.getByRole('heading', { level: 1, name: 'Edit Alpha' })).toBeInTheDocument();
		expect(
			screen.queryByText('A name and the address of its test environment are enough to start.')
		).not.toBeInTheDocument();
	});

	test('links an error to its field', async () => {
		const { user } = renderWithApp(<ProjectForm project={null} {...handlers()} />, {
			bridge: fakeBridge({
				saveProject: vi.fn(async () => ({
					ok: false as const,
					errors: { testAddress: 'Use an http or https address.' },
				})),
			}),
		});

		await user.type(screen.getByLabelText('Name'), 'Shop');
		await user.type(screen.getByLabelText('Test environment address'), 'ftp://x');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		const address = screen.getByLabelText('Test environment address');

		expect(address).toBeInvalid();
		expect(address).toHaveAccessibleDescription(
			'Use an http or https address. Where the app runs. The login window opens here.'
		);
	});

	test('sends empty optional fields as null', async () => {
		const onSaved = vi.fn();
		const { bridge, user } = renderWithApp(<ProjectForm project={null} {...handlers()} onSaved={onSaved} />);

		await user.type(screen.getByLabelText('Name'), '  Shop ');
		await user.type(screen.getByLabelText('Test environment address'), 'https://shop.example.com');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
		expect(bridge.saveProject).toHaveBeenCalledWith({
			name: 'Shop',
			testAddress: 'https://shop.example.com',
			appRepo: null,
			e2eRepo: null,
			figmaPage: null,
			screenshotFolder: null,
			...defaultSettings,
		});
	});

	test('includes the id when editing, and refreshes the projects and drops the old session check', async () => {
		const saved = projectFixture({ id: 'alpha', name: 'Alpha 2' });
		const onSaved = vi.fn();
		const { bridge, client, user } = renderWithApp(
			<ProjectForm project={projectFixture({ appRepo: '/tmp/app' })} {...handlers()} onSaved={onSaved} />,
			{ bridge: fakeBridge({ saveProject: vi.fn(async () => ({ ok: true as const, project: saved })) }) }
		);

		client.setQueryData(keys.session('alpha'), { state: 'logged-in' });
		await user.clear(screen.getByLabelText('Name'));
		await user.type(screen.getByLabelText('Name'), 'Alpha 2');
		await user.click(screen.getByRole('button', { name: 'Save project' }));

		await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
		expect(bridge.saveProject).toHaveBeenCalledWith({
			id: 'alpha',
			name: 'Alpha 2',
			testAddress: 'https://alpha.example.com',
			appRepo: '/tmp/app',
			e2eRepo: null,
			figmaPage: null,
			screenshotFolder: '/tmp/alpha',
			...defaultSettings,
		});
		expect(client.getQueryData(keys.session('alpha'))).toBeUndefined();
	});

	test('Choose… sets the folder, and Clear App repo empties it', async () => {
		const { bridge, user } = renderWithApp(
			<ProjectForm project={projectFixture({ appRepo: '/tmp/app' })} {...handlers()} />,
			{
				bridge: fakeBridge({ pickFolder: vi.fn(async () => '/tmp/picked') }),
			}
		);
		const app = screen.getByLabelText('App repo');

		expect(app).toHaveAttribute('readonly');

		await user.click(screen.getAllByRole('button', { name: 'Choose…' })[0]);
		await waitFor(() => expect(app).toHaveValue('/tmp/picked'));
		expect(bridge.pickFolder).toHaveBeenCalledTimes(1);

		await user.click(screen.getByRole('button', { name: 'Clear App repo' }));
		expect(app).toHaveValue('');
	});

	test('Choose… keeps the value when the designer cancels the picker', async () => {
		const { user } = renderWithApp(<ProjectForm project={projectFixture({ appRepo: '/tmp/app' })} {...handlers()} />);

		await user.click(screen.getAllByRole('button', { name: 'Choose…' })[0]);

		expect(screen.getByLabelText('App repo')).toHaveValue('/tmp/app');
	});

	test('Cancel calls onCancel', async () => {
		const done = handlers();
		const { user } = renderWithApp(<ProjectForm project={null} {...done} />);

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(done.onCancel).toHaveBeenCalledTimes(1);
	});

	test('Delete asks first and does nothing when declined', async () => {
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
		const done = handlers();
		const { bridge, user } = renderWithApp(<ProjectForm project={projectFixture({ name: 'Alpha' })} {...done} />);

		await user.click(screen.getByRole('button', { name: 'Delete project' }));

		expect(confirm).toHaveBeenCalledWith('Delete Alpha? Screenshots and repos stay where they are.');
		expect(bridge.deleteProject).not.toHaveBeenCalled();
		expect(done.onDeleted).not.toHaveBeenCalled();
	});

	test("Delete removes the project's saved data and reloads the projects", async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const done = handlers();
		const { bridge, client, user } = renderWithApp(
			<>
				<Projects />
				<ProjectForm project={projectFixture({ id: 'alpha' })} {...done} />
			</>
		);

		client.setQueryData(keys.session('alpha'), { state: 'logged-in' });
		client.setQueryData(keys.flows('alpha'), { scannedAt: null, dismissed: [], flows: [] });
		client.setQueryData(keys.scan('alpha'), { projectId: 'alpha', state: 'done' });
		await waitFor(() => expect(bridge.listProjects).toHaveBeenCalledTimes(1));
		await user.click(screen.getByRole('button', { name: 'Delete project' }));

		await waitFor(() => expect(done.onDeleted).toHaveBeenCalledTimes(1));
		expect(bridge.deleteProject).toHaveBeenCalledWith('alpha');
		expect(bridge.listProjects).toHaveBeenCalledTimes(2);
		expect(client.getQueryData(keys.session('alpha'))).toBeUndefined();
		expect(client.getQueryData(keys.flows('alpha'))).toBeUndefined();
		expect(client.getQueryData(keys.scan('alpha'))).toBeUndefined();
	});

	describe('screenshot settings', () => {
		const section = () => within(screen.getByRole('region', { name: 'Screenshots' }));

		test('a new project starts on 1440, light, no language, every detector and no writes', () => {
			renderWithApp(<ProjectForm project={null} {...handlers()} />);

			for (const [width, checked] of [
				['1440', true],
				['1024', false],
				['768', false],
				['390', false],
			] as const) {
				expect(section().getByRole('checkbox', { name: width })).toHaveProperty('checked', checked);
			}
			expect(section().getByRole('radio', { name: 'Light' })).toBeChecked();
			expect(section().getByLabelText('Languages')).toHaveValue('');
			for (const name of ['Emails', 'IBANs', 'Phone numbers', 'Card numbers']) {
				expect(section().getByRole('checkbox', { name })).toBeChecked();
			}
			expect(section().getByLabelText('Also cover')).toHaveValue('');
			expect(section().getByLabelText('Allowed write paths')).toHaveValue('');
			expect(section().getByRole('switch', { name: 'Claude may submit forms' })).not.toBeChecked();
		});

		test('explains the settings that are easy to get wrong', () => {
			renderWithApp(<ProjectForm project={null} {...handlers()} />);

			expect(section().getByRole('radiogroup', { name: 'Themes' })).toBeInTheDocument();
			expect(section().getByText('Apps with their own theme switch may ignore this.')).toBeInTheDocument();
			expect(
				section().getByText(
					'Browser locales such as en, hr or sl, separated by commas. Apps that keep the language in the address need it in the start path.'
				)
			).toBeInTheDocument();
			expect(section().getByText('For apps that read data with POST, such as /api/search.')).toBeInTheDocument();
			expect(
				section().getByText('Submits can create or change data. Turn this on only for a test environment.')
			).toBeInTheDocument();
			expect(section().getByRole('switch', { name: 'Claude may submit forms' })).toHaveAccessibleDescription(
				'Submits can create or change data. Turn this on only for a test environment.'
			);
		});

		test('shows the saved settings of a project', () => {
			renderWithApp(
				<ProjectForm
					project={projectFixture({
						variants: { widths: [1440, 768], themes: ['dark'], languages: ['en', 'sl'] },
						masking: {
							detectors: { email: true, iban: false, phone: true, card: false },
							selectors: ['.account', '[data-private]'],
						},
						allowFormSubmit: true,
						allowedWritePaths: ['/api/search'],
					})}
					{...handlers()}
				/>
			);

			expect(section().getByRole('checkbox', { name: '768' })).toBeChecked();
			expect(section().getByRole('checkbox', { name: '390' })).not.toBeChecked();
			expect(section().getByRole('radio', { name: 'Dark' })).toBeChecked();
			expect(section().getByLabelText('Languages')).toHaveValue('en, sl');
			expect(section().getByRole('checkbox', { name: 'IBANs' })).not.toBeChecked();
			expect(section().getByLabelText('Also cover')).toHaveValue('.account\n[data-private]');
			expect(section().getByLabelText('Allowed write paths')).toHaveValue('/api/search');
			expect(section().getByRole('switch', { name: 'Claude may submit forms' })).toBeChecked();
		});

		test('saves the settings, with the lists split, trimmed and emptied of blanks', async () => {
			const { bridge, user } = renderWithApp(<ProjectForm project={null} {...handlers()} />);

			await user.type(screen.getByLabelText('Name'), 'Shop');
			await user.type(screen.getByLabelText('Test environment address'), 'https://shop.example.com');
			await user.click(section().getByRole('checkbox', { name: '390' }));
			await user.click(section().getByRole('radio', { name: 'Both' }));
			await user.type(section().getByLabelText('Languages'), ' en, hr ,, ');
			await user.click(section().getByRole('checkbox', { name: 'Card numbers' }));
			await user.type(section().getByLabelText('Also cover'), '.account{Enter}  {Enter}[[data-private]  ');
			await user.type(section().getByLabelText('Allowed write paths'), '/api/search{Enter}');
			await user.click(section().getByRole('switch', { name: 'Claude may submit forms' }));
			await user.click(screen.getByRole('button', { name: 'Save project' }));

			await waitFor(() => expect(bridge.saveProject).toHaveBeenCalledTimes(1));
			expect(bridge.saveProject).toHaveBeenCalledWith({
				name: 'Shop',
				testAddress: 'https://shop.example.com',
				appRepo: null,
				e2eRepo: null,
				figmaPage: null,
				screenshotFolder: null,
				variants: { widths: [1440, 390], themes: ['light', 'dark'], languages: ['en', 'hr'] },
				masking: {
					detectors: { email: true, iban: true, phone: true, card: false },
					selectors: ['.account', '[data-private]'],
				},
				allowFormSubmit: true,
				allowedWritePaths: ['/api/search'],
			});
		});

		test('shows each setting error under its field', async () => {
			const { user } = renderWithApp(<ProjectForm project={projectFixture()} {...handlers()} />, {
				bridge: fakeBridge({
					saveProject: vi.fn(async () => ({
						ok: false as const,
						errors: {
							'variants.languages': 'Use language codes such as en, hr or en-GB, at most 8.',
							'variants.widths': 'Pick at least one width.',
							'masking.selectors': 'Use at most 50 selectors of up to 200 characters.',
							allowedWritePaths: 'Start each path with /, e.g. /api/search.',
						},
					})),
				}),
			});

			await user.click(screen.getByRole('button', { name: 'Save project' }));

			const languages = await section().findByText('Use language codes such as en, hr or en-GB, at most 8.');

			expect(section().getByLabelText('Languages')).toBeInvalid();
			expect(section().getByLabelText('Languages')).toHaveAccessibleDescription(
				expect.stringContaining('Use language codes such as en, hr or en-GB, at most 8.')
			);
			expect(languages).toBeInTheDocument();
			expect(section().getByText('Pick at least one width.')).toBeInTheDocument();
			expect(section().getByText('Use at most 50 selectors of up to 200 characters.')).toBeInTheDocument();
			expect(section().getByText('Start each path with /, e.g. /api/search.')).toBeInTheDocument();
		});
	});
});
