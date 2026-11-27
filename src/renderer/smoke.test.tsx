import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';

test('Vitest, jsdom and jest-dom work together', () => {
	render(<p>Hello</p>);
	expect(screen.getByText('Hello')).toBeInTheDocument();
});
