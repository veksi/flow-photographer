import { screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { emptyFlows, fakeBridge, projectFixture } from '../../test/fakeBridge.ts';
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
