import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './Button.tsx';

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
