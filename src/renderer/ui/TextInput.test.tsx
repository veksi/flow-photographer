import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TextInput } from './TextInput.tsx';

describe('TextInput', () => {
	it('shows a keyboard focus outline: no outline-none, which would hide it', () => {
		render(<TextInput aria-label="Name" />);

		const input = screen.getByRole('textbox', { name: 'Name' });

		expect(input).toHaveClass('focus-visible:outline-2');
		expect(input).not.toHaveClass('outline-none');
	});

	it('draws the focus outline in the neutral focus colour, not the red of errors', () => {
		render(<TextInput aria-label="Name" />);

		const input = screen.getByRole('textbox', { name: 'Name' });

		expect(input).toHaveClass('focus-visible:outline-focus');
		expect(input).not.toHaveClass('focus-visible:outline-accent');
	});

	it('has an inline look that keeps the focus outline, and a bare look for an input inside a box of its own', () => {
		render(
			<>
				<TextInput variant="inline" aria-label="Row" />
				<TextInput variant="bare" aria-label="Inner" />
			</>
		);

		expect(screen.getByRole('textbox', { name: 'Row' })).toHaveClass('focus-visible:outline-2');
		expect(screen.getByRole('textbox', { name: 'Inner' })).toHaveClass('border-0', 'bg-transparent');
	});

	it('is 42px tall, as the design says', () => {
		render(<TextInput aria-label="Name" />);

		expect(screen.getByRole('textbox', { name: 'Name' })).toHaveClass('h-[42px]');
	});
});
