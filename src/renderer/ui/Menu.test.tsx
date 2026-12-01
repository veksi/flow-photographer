import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Menu } from './Menu.tsx';

function setup() {
	const first = vi.fn();
	const second = vi.fn();

	render(
		<Menu
			label="More actions"
			items={[
				{ label: 'First', onSelect: first },
				{ label: 'Second', onSelect: second },
			]}
		/>
	);

	return { first, second, button: screen.getByRole('button', { name: 'More actions' }), user: userEvent.setup() };
}

describe('Menu', () => {
	it('is a closed menu button until it is clicked', async () => {
		const { button, user } = setup();

		expect(button).toHaveAttribute('aria-haspopup', 'menu');
		expect(button).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();

		await user.click(button);

		expect(button).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['First', 'Second']);
	});

	it('calls the chosen item and closes', async () => {
		const { first, second, button, user } = setup();

		await user.click(button);
		await user.click(screen.getByRole('menuitem', { name: 'Second' }));

		expect(second).toHaveBeenCalledOnce();
		expect(first).not.toHaveBeenCalled();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	it('closes on Escape and on a click outside, and gives the button its focus back', async () => {
		const { button, user } = setup();

		await user.click(button);
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(button).toHaveFocus();

		await user.click(button);
		await user.click(document.body);
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(button).toHaveFocus();
	});

	it('moves between the items with the arrow keys and chooses with Enter', async () => {
		const { first, second, button, user } = setup();

		await user.click(button);
		expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();

		await user.keyboard('{ArrowDown}');
		expect(screen.getByRole('menuitem', { name: 'Second' })).toHaveFocus();

		await user.keyboard('{ArrowDown}');
		expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();

		await user.keyboard('{ArrowUp}{Enter}');
		expect(second).toHaveBeenCalledOnce();
		expect(first).not.toHaveBeenCalled();
	});

	it('can be a labelled button instead of the ⋯ icon', async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn();

		render(<Menu label="Share" text="Share" items={[{ label: 'Copy share code', onSelect }]} />);

		const button = screen.getByRole('button', { name: 'Share' });

		expect(button).toHaveTextContent('Share');
		expect(button).toHaveAttribute('aria-haspopup', 'menu');
		await user.click(button);
		await user.click(screen.getByRole('menuitem', { name: 'Copy share code' }));
		expect(onSelect).toHaveBeenCalledOnce();
	});
});
