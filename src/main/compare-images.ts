import pixelmatch from 'pixelmatch';
import pngjs from 'pngjs';

const { PNG } = pngjs;

export const sameBelow = 0.001; // under 0.1% of pixels is Same
export const diffColor: [number, number, number] = [216, 40, 40]; // the window's --c-accent, #d82828

interface Size {
	width: number;
	height: number;
}

export interface ImageComparison {
	result: 'same' | 'changed';
	changedShare: number | null; // null for a size change or an unreadable image
	sizeChanged: boolean;
	sizes: { before: Size; after: Size } | null;
	diff: Buffer | null; // a PNG, only for 'changed' with a pixel diff
}

const unreadable: ImageComparison = {
	result: 'changed',
	changedShare: null,
	sizeChanged: false,
	sizes: null,
	diff: null,
};

// Compares two PNGs pixel by pixel. An image that can't be read, or a size change, is never Same.
export function compareImages(before: Buffer, after: Buffer): ImageComparison {
	try {
		const a = PNG.sync.read(before);
		const b = PNG.sync.read(after);
		const sizes = {
			before: { width: a.width, height: a.height },
			after: { width: b.width, height: b.height },
		};
		if (a.width !== b.width || a.height !== b.height) {
			return { result: 'changed', changedShare: null, sizeChanged: true, sizes, diff: null };
		}
		const out = new PNG({ width: a.width, height: a.height });
		const changed = pixelmatch(a.data, b.data, out.data, a.width, a.height, { alpha: 0.1, diffColor });
		const changedShare = changed / (a.width * a.height);
		if (changedShare < sameBelow) {
			return { result: 'same', changedShare, sizeChanged: false, sizes, diff: null };
		}
		return { result: 'changed', changedShare, sizeChanged: false, sizes, diff: PNG.sync.write(out) };
	} catch {
		return unreadable;
	}
}
