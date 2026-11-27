import { screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { projectFixture } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { ProjectPage } from './ProjectPage.tsx';

describe('ProjectPage', () => {
	test('lists the settings and says "Not set" for empty optional fields', () => {
		renderWithApp(<ProjectPage project={projectFixture({ name: 'Alpha' })} onEdit={() => {}} />);

		expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeInTheDocument();
		expect(screen.getByText('Test environment').nextElementSibling).toHaveTextContent('https://alpha.example.com');
		for (const label of ['App repo', 'E2E repo', 'Figma page']) {
			expect(screen.getByText(label).nextElementSibling).toHaveTextContent('Not set');
		}
		expect(screen.getByText('Screenshot folder').nextElementSibling).toHaveTextContent(/^\/tmp\/alpha$/);
	});

	test('notes that the screenshot folder is used without a Figma page', () => {
		renderWithApp(
			<ProjectPage
				project={projectFixture({ figmaPage: 'https://www.figma.com/design/abc', appRepo: '/tmp/repo' })}
				onEdit={() => {}}
			/>
		);

		expect(screen.getByText('Figma page').nextElementSibling).toHaveTextContent('https://www.figma.com/design/abc');
		expect(screen.getByText('App repo').nextElementSibling).toHaveTextContent('/tmp/repo');
		expect(screen.getByText('Screenshot folder').nextElementSibling).toHaveTextContent(
			'/tmp/alpha (used without a Figma page)'
		);
	});

	test('Edit calls onEdit', async () => {
		const onEdit = vi.fn();
		const { user } = renderWithApp(<ProjectPage project={projectFixture()} onEdit={onEdit} />);

		await user.click(screen.getByRole('button', { name: 'Edit' }));

		expect(onEdit).toHaveBeenCalledTimes(1);
	});

	test('shows the login card and then the flows slot', async () => {
		renderWithApp(<ProjectPage project={projectFixture()} onEdit={() => {}} flowsSlot={<p>Flows go here</p>} />);

		expect(await screen.findByText('Not logged in')).toBeInTheDocument();

		const main = screen.getByRole('heading', { level: 2, name: 'Login' }).closest('section');

		expect(main).not.toBeNull();
		expect(within(main as HTMLElement).getByRole('button', { name: 'Log in' })).toBeInTheDocument();
		expect(screen.getByText('Flows go here')).toBeInTheDocument();
	});
});
