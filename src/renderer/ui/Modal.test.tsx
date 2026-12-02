import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal.tsx';

function renderModal(onClose: () => void, open = true) {
	render(
		<Modal open={open} onClose={onClose} labelledBy="title">
			<h2 id="title">Title</h2>
			<button type="button">Inside</button>
		</Modal>
	);
}

describe('Modal', () => {
	it('opens as a modal dialog named by its heading', () => {
		renderModal(vi.fn());

		expect(screen.getByRole('dialog', { name: 'Title' })).toHaveAttribute('aria-labelledby', 'title');
	});

	it('draws nothing while it is not open', () => {
		renderModal(vi.fn(), false);

		expect(screen.queryByRole('dialog', { hidden: true })).not.toBeInTheDocument();
	});

	it('asks to close on Escape and leaves the closing to the caller', () => {
		const onClose = vi.fn();
		renderModal(onClose);
		const cancel = new Event('cancel', { cancelable: true });

		fireEvent(screen.getByRole('dialog'), cancel);

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(cancel.defaultPrevented).toBe(true);
	});

	it('asks to close on a click on the backdrop', () => {
		const onClose = vi.fn();
		renderModal(onClose);

		fireEvent.mouseDown(screen.getByRole('dialog'));
		fireEvent.click(screen.getByRole('dialog'));

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('does not close when a drag starts inside and ends on the backdrop', () => {
		const onClose = vi.fn();
		renderModal(onClose);

		fireEvent.mouseDown(screen.getByRole('button', { name: 'Inside' }));
		fireEvent.click(screen.getByRole('dialog'));

		expect(onClose).not.toHaveBeenCalled();
	});

	it('does not close on a click inside', () => {
		const onClose = vi.fn();
		renderModal(onClose);

		fireEvent.click(screen.getByRole('button', { name: 'Inside' }));

		expect(onClose).not.toHaveBeenCalled();
	});
});
