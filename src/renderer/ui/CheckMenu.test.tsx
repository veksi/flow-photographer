import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { CheckMenu, type CheckOption } from './CheckMenu.tsx';

const status: CheckOption[] = [
	{ value: 'ready', label: 'Ready', count: 3 },
	{ value: 'ignored', label: 'Ignored', count: 1 },
];

function setup(options: CheckOption[] = status, chosen: string[] = ['ignored']) {
	const onToggle = vi.fn();

	render(<CheckMenu label="Status" options={options} chosen={chosen} onToggle={onToggle} />);

	return { onToggle, button: screen.getByRole('button', { name: /^Status/ }), user: userEvent.setup() };
}

test('CheckMenu: opens a list of ticked and unticked choices with their counts', async () => {
	const { button, user } = setup();

	expect(button).toHaveAccessibleName('Status · 1');
	expect(button).toHaveAttribute('aria-haspopup', 'menu');
	expect(button).toHaveAttribute('aria-expanded', 'false');
	expect(screen.queryByRole('menu')).not.toBeInTheDocument();

	await user.click(button);

	expect(button).toHaveAttribute('aria-expanded', 'true');
	expect(screen.getByRole('menu', { name: 'Status' })).toBeInTheDocument();
	expect(screen.getByRole('menuitemcheckbox', { name: 'Ready · 3' })).toHaveAttribute('aria-checked', 'false');
	expect(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' })).toHaveAttribute('aria-checked', 'true');
});

test('CheckMenu: the button shows only its label when nothing is ticked', () => {
	const { button } = setup(status, []);

	expect(button).toHaveAccessibleName('Status');
});

test('CheckMenu: choosing calls onToggle with the value and keeps the list open', async () => {
	const { onToggle, user, button } = setup();

	await user.click(button);
	await user.click(screen.getByRole('menuitemcheckbox', { name: 'Ready · 3' }));

	expect(onToggle).toHaveBeenCalledExactlyOnceWith('ready');
	expect(screen.getByRole('menu', { name: 'Status' })).toBeInTheDocument();
	expect(button).toHaveAttribute('aria-expanded', 'true');
});

test('CheckMenu: the arrow keys move between the choices, and Escape closes and gives the focus back', async () => {
	const { button, user } = setup();

	await user.click(button);

	const ready = screen.getByRole('menuitemcheckbox', { name: 'Ready · 3' });
	const ignored = screen.getByRole('menuitemcheckbox', { name: 'Ignored · 1' });

	expect(ready).toHaveFocus();

	await user.keyboard('{ArrowDown}');
	expect(ignored).toHaveFocus();

	await user.keyboard('{ArrowDown}');
	expect(ready).toHaveFocus();

	await user.keyboard('{ArrowUp}');
	expect(ignored).toHaveFocus();

	await user.keyboard('{Escape}');
	expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	expect(button).toHaveFocus();
});

test('CheckMenu: a click elsewhere closes the list', async () => {
	const { button, user } = setup();

	await user.click(button);
	expect(screen.getByRole('menu')).toBeInTheDocument();

	await user.click(document.body);

	expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('CheckMenu: Tab closes the list', async () => {
	const { button, user } = setup();

	await user.click(button);
	await user.keyboard('{Tab}');

	expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('CheckMenu: a group heading shows once, before its first choice', async () => {
	const { button, user } = setup(
		[
			{ value: 'page', label: 'Page', count: 4, group: 'Kind' },
			{ value: 'state', label: 'State', count: 2, group: 'Kind' },
			{ value: 'placed', label: 'Placed', count: 1, group: 'Figma' },
			{ value: 'unplaced', label: 'Not placed', count: 5, group: 'Figma' },
		],
		[]
	);

	await user.click(button);

	expect(screen.getAllByText('Kind')).toHaveLength(1);
	expect(screen.getAllByText('Figma')).toHaveLength(1);
	expect(screen.getByText('Kind')).toHaveAttribute('role', 'presentation');
	expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(4);

	// The heading comes before the first choice of its group.
	const kind = screen.getByText('Kind');
	const page = screen.getByRole('menuitemcheckbox', { name: 'Page · 4' });

	expect(kind.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('CheckMenu: the list lines up with the left edge of the button, or the right one', async () => {
	const user = userEvent.setup();
	const { rerender } = render(<CheckMenu label="Status" options={status} chosen={[]} onToggle={() => {}} />);

	await user.click(screen.getByRole('button', { name: 'Status' }));

	expect(screen.getByRole('menu')).toHaveClass('left-0');

	rerender(<CheckMenu label="Status" options={status} chosen={[]} onToggle={() => {}} align="right" />);

	expect(screen.getByRole('menu')).toHaveClass('right-0');
	expect(screen.getByRole('menu')).not.toHaveClass('left-0');
});
