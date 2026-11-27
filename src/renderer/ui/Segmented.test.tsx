import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Segmented } from './Segmented.tsx';

const options = [
	{ value: 'dark', label: 'Dark' },
	{ value: 'light', label: 'Light' },
	{ value: 'system', label: 'System' },
] as const;

describe('Segmented', () => {
	it('renders a labelled radiogroup with the selected option checked', () => {
		render(<Segmented label="Theme" options={[...options]} value="light" onChange={() => {}} />);

		expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'false');
	});

	it('calls onChange when an option is clicked', async () => {
		const onChange = vi.fn();
		render(<Segmented label="Theme" options={[...options]} value="dark" onChange={onChange} />);

		await userEvent.click(screen.getByRole('radio', { name: 'System' }));

		expect(onChange).toHaveBeenCalledWith('system');
	});

	it('moves the selection with the arrow keys, wrapping around', async () => {
		const onChange = vi.fn();
		render(<Segmented label="Theme" options={[...options]} value="dark" onChange={onChange} />);

		screen.getByRole('radio', { name: 'Dark' }).focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(onChange).toHaveBeenLastCalledWith('light');

		await userEvent.keyboard('{ArrowLeft}');
		expect(onChange).toHaveBeenLastCalledWith('system');
	});
});
