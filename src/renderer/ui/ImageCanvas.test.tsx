import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ImageCanvas } from './ImageCanvas.tsx';

/** A 2D context that records what is drawn. */
function recorder() {
	return {
		drawImage: vi.fn(),
		strokeRect: vi.fn(),
		fillText: vi.fn(),
		fillRect: vi.fn(),
		measureText: vi.fn(() => ({ width: 8 })),
		strokeStyle: '',
		fillStyle: '',
		lineWidth: 0,
		font: '',
	};
}

function stubCanvas() {
	const context = recorder();

	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);

	return context;
}

const bitmap = () => ({ width: 1440, height: 2100, close: vi.fn() });

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('ImageCanvas', () => {
	test('draws the picture at its natural size on a labelled canvas, and renders no img', async () => {
		const context = stubCanvas();
		const made = bitmap();
		const create = vi.fn(async () => made);

		vi.stubGlobal('createImageBitmap', create);

		const { container } = render(<ImageCanvas bytes={new Uint8Array([1, 2, 3])} label="Offers, 1440" />);
		const canvas = await screen.findByRole('img', { name: 'Offers, 1440' });

		await waitFor(() => expect(context.drawImage).toHaveBeenCalledWith(made, 0, 0));
		expect(canvas).toBeInstanceOf(HTMLCanvasElement);
		expect(canvas).toHaveAttribute('width', '1440');
		expect(canvas).toHaveAttribute('height', '2100');
		expect(container.querySelector('img')).toBeNull();

		const [blob] = create.mock.calls[0] as unknown as [Blob];

		expect(blob).toBeInstanceOf(Blob);
		expect(blob.type).toBe('image/png');
	});

	test('outlines the areas, with a number when given', async () => {
		const context = stubCanvas();

		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => bitmap())
		);
		render(
			<ImageCanvas
				bytes={new Uint8Array([1])}
				label="Offers"
				areas={[
					{ x: 10, y: 20, width: 30, height: 40, label: '1' },
					{ x: 1, y: 2, width: 3, height: 4 },
				]}
			/>
		);

		await waitFor(() => expect(context.strokeRect).toHaveBeenCalledWith(10, 20, 30, 40));
		expect(context.strokeRect).toHaveBeenCalledWith(1, 2, 3, 4);
		expect(context.fillText).toHaveBeenCalledTimes(1);
		expect(context.fillText).toHaveBeenCalledWith('1', expect.any(Number), expect.any(Number));
		expect(context.lineWidth).toBe(2);
	});

	test('draws the areas again when they change, without reading the picture again', async () => {
		const context = stubCanvas();
		const create = vi.fn(async () => bitmap());
		const bytes = new Uint8Array([1]);

		vi.stubGlobal('createImageBitmap', create);

		const { rerender } = render(<ImageCanvas bytes={bytes} label="Offers" />);

		await waitFor(() => expect(context.drawImage).toHaveBeenCalledTimes(1));
		expect(context.strokeRect).not.toHaveBeenCalled();

		rerender(<ImageCanvas bytes={bytes} label="Offers" areas={[{ x: 5, y: 6, width: 7, height: 8 }]} />);

		await waitFor(() => expect(context.strokeRect).toHaveBeenCalledWith(5, 6, 7, 8));
		expect(create).toHaveBeenCalledTimes(1);
	});

	test('closes the bitmap when it is replaced or the canvas goes away', async () => {
		stubCanvas();

		const first = bitmap();
		const second = bitmap();
		const create = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);

		vi.stubGlobal('createImageBitmap', create);

		const { rerender, unmount } = render(<ImageCanvas bytes={new Uint8Array([1])} label="A" />);

		await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
		await screen.findByRole('img');
		rerender(<ImageCanvas bytes={new Uint8Array([2])} label="A" />);
		await waitFor(() => expect(first.close).toHaveBeenCalled());
		await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
		await screen.findByRole('img');
		unmount();

		expect(second.close).toHaveBeenCalled();
	});

	test("shows text when the picture can't be read", async () => {
		stubCanvas();
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => {
				throw new Error('bad png');
			})
		);

		const { container } = render(<ImageCanvas bytes={new Uint8Array([1])} label="Offers" />);

		expect(await screen.findByText("Couldn't show this picture.")).toBeInTheDocument();
		expect(container.querySelector('canvas')).toBeNull();
	});

	test('scroll={false} leaves the scrolling to the parent', async () => {
		stubCanvas();
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => bitmap())
		);

		const { container, rerender } = render(<ImageCanvas bytes={new Uint8Array([1])} label="Offers" />);

		await screen.findByRole('img', { name: 'Offers' });
		expect(container.querySelector('.overflow-auto')).not.toBeNull();

		rerender(<ImageCanvas bytes={new Uint8Array([1])} label="Offers" scroll={false} />);

		expect(screen.getByRole('img', { name: 'Offers' })).toBeInTheDocument();
		expect(container.querySelector('.overflow-auto')).toBeNull();
	});
});
