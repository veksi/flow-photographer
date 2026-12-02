import type { ReactNode } from 'react';

/** The earlier picture under the later one, which a slider uncovers from the left. */
export function SliderView({
	position,
	onPosition,
	before,
	after,
}: {
	position: number;
	onPosition: (position: number) => void;
	before: ReactNode;
	after: ReactNode;
}) {
	return (
		<div className="grid gap-2">
			<input
				type="range"
				min={0}
				max={100}
				value={position}
				aria-label="Slider position"
				onChange={(event) => onPosition(Number(event.target.value))}
				className="m-0 w-full cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
			/>
			<p className="m-0 text-xs text-muted">After on the left of the slider, before on the right.</p>
			<div className="max-h-[55vh] overflow-auto rounded-[10px] border border-line">
				<div className="relative">
					{before}
					<div
						data-layer="after"
						className="absolute inset-x-0 top-0"
						style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
					>
						{after}
					</div>
				</div>
			</div>
		</div>
	);
}
