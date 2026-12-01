import { useEffect, useRef, useState } from 'react';
import type { Area } from '../../shared/types.ts';

/** What the picture of one `bytes` came to: its bitmap, or that it can't be read. */
type Loaded = { source: Uint8Array; bitmap: ImageBitmap | null };

const lineWidth = 2;
/** How far, on the screen, a focused area is scrolled to below the top of the box. */
const focusMargin = 16;
const noAreas: (Area & { label?: string })[] = [];

/** Outlines the areas in the accent colour, and numbers the ones that have a label. `scale` keeps the lines the same size on the screen when the canvas is shown smaller than it is. The `focus`ed area gets a line twice as thick. */
function drawAreas(
	canvas: HTMLCanvasElement,
	context: CanvasRenderingContext2D,
	areas: (Area & { label?: string })[],
	focus: number | null
) {
	const style = getComputedStyle(canvas);
	const scale = canvas.clientWidth ? canvas.width / canvas.clientWidth : 1;

	context.strokeStyle = style.color;
	context.fillStyle = style.color;
	context.font = `600 ${11 * scale}px ${style.fontFamily || 'sans-serif'}`;

	for (const [index, { x, y, width, height, label }] of areas.entries()) {
		context.lineWidth = lineWidth * scale * (index === focus ? 2 : 1);
		context.strokeRect(x, y, width, height);
		// The number sits above the box, so it covers none of what the box shows.
		if (label !== undefined) context.fillText(label, x, Math.max(y - 4 * scale, 11 * scale));
	}
}

/**
 * A picture on a canvas, so the window never gives a `src` to the picture's bytes. It is drawn at its natural size and
 * shown as wide as its box, which scrolls when the picture is taller. Reused wherever a screenshot is shown.
 *
 * @param bytes The PNG's bytes.
 * @param label What a screen reader says about the picture.
 * @param areas Rectangles in the picture's pixels to outline, each with an optional number.
 * @param focus The index of an area to draw thicker and, when the picture has a box of its own, to scroll into view. Null for none.
 * @param scroll Whether the picture has a scrolling box of its own. Off, a parent scrolls it, so several canvases can scroll together.
 */
export function ImageCanvas({
	bytes,
	label,
	areas = noAreas,
	focus = null,
	scroll = true,
}: {
	bytes: Uint8Array;
	label: string;
	areas?: (Area & { label?: string })[];
	focus?: number | null;
	scroll?: boolean;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const current = loaded?.source === bytes ? loaded : null;
	const bitmap = current?.bitmap ?? null;

	useEffect(() => {
		let stopped = false;
		let made: ImageBitmap | null = null;

		createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' })).then(
			(next) => {
				if (stopped) return next.close();
				made = next;
				setLoaded({ source: bytes, bitmap: next });
			},
			() => {
				if (!stopped) setLoaded({ source: bytes, bitmap: null });
			}
		);

		return () => {
			stopped = true;
			made?.close();
		};
	}, [bytes]);

	useEffect(() => {
		const element = canvas.current;
		const context = element?.getContext('2d');

		if (!element || !context || !bitmap) return;

		// Setting the size clears the canvas, so the picture and the areas are drawn together.
		element.width = bitmap.width;
		element.height = bitmap.height;
		context.drawImage(bitmap, 0, 0);
		drawAreas(element, context, areas, focus);
	}, [bitmap, areas, focus]);

	// Only the box's own scrolling: a parent that scrolls the picture (`scroll` off) is left alone.
	useEffect(() => {
		const element = canvas.current;
		const area = focus === null ? undefined : areas[focus];

		if (!scroll || !element || !bitmap || !area) return;

		// The picture is drawn at its natural size and shown as wide as the box, so a pixel of it is this many on the screen.
		const shown = element.clientWidth / bitmap.width;

		box.current?.scrollTo({ top: Math.max(0, area.y * shown - focusMargin), behavior: 'smooth' });
	}, [focus, areas, bitmap, scroll]);

	if (current && !current.bitmap) return <p className="m-0 text-muted">Couldn't show this picture.</p>;

	return (
		<div ref={box} className={scroll ? 'max-h-[70vh] overflow-auto rounded-[10px] border border-line' : undefined}>
			{!bitmap && <p className="m-0 p-4 text-muted">Loading the picture…</p>}
			<canvas
				ref={canvas}
				role="img"
				aria-label={label}
				className={`block h-auto w-full text-accent ${bitmap ? '' : 'hidden'}`}
			/>
		</div>
	);
}
