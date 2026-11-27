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
});
