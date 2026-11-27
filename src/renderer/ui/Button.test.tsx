import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './Button.tsx';
import { TextInput } from './TextInput.tsx';

describe('Button', () => {
	it('keeps the accent for the primary fill and uses the readable red ink for link text', () => {
		render(
			<>
				<Button>Save</Button>
				<Button variant="link">Skip</Button>
			</>
		);

		expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('bg-accent');
		expect(screen.getByRole('button', { name: 'Skip' })).toHaveClass('text-red-ink');
		expect(screen.getByRole('button', { name: 'Skip' })).not.toHaveClass('text-accent');
	});
});

describe('TextInput', () => {
	it('shows a keyboard focus outline: no outline-none, which would hide it', () => {
		render(<TextInput aria-label="Name" />);

		const input = screen.getByRole('textbox', { name: 'Name' });

		expect(input).toHaveClass('focus-visible:outline-2');
		expect(input).not.toHaveClass('outline-none');
	});
});
