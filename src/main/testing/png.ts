import pngjs from 'pngjs';

const { PNG } = pngjs;

export interface TestPngOptions {
	block?: { x: number; y: number; size: number };
	// Changes the bytes of the PNG, not its pixels. A flat image compresses the same at every level above 0, so any
	// level also turns the row filters off, which changes the bytes of a flat image too.
	deflateLevel?: number;
}

// A white PNG made in code, with an optional black square.
export function testPng(width: number, height: number, options: TestPngOptions = {}): Buffer {
	const png = new PNG({ width, height });
	png.data.fill(255);
	const { block } = options;
	if (block) {
		for (let y = block.y; y < Math.min(block.y + block.size, height); y++) {
			for (let x = block.x; x < Math.min(block.x + block.size, width); x++) {
				const at = (y * width + x) * 4;
				png.data[at] = 0;
				png.data[at + 1] = 0;
				png.data[at + 2] = 0;
			}
		}
	}
	return PNG.sync.write(
		png,
		options.deflateLevel === undefined ? {} : { deflateLevel: options.deflateLevel, filterType: 0 }
	);
}

export function pixelAt(png: Buffer, x: number, y: number): [number, number, number] {
	const { data, width } = PNG.sync.read(png);
	const at = (y * width + x) * 4;
	return [data[at], data[at + 1], data[at + 2]];
}
