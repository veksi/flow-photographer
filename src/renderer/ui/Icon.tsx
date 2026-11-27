import type { ReactNode } from 'react';

export type IconName =
	| 'search'
	| 'edit'
	| 'more'
	| 'trash'
	| 'eyeOff'
	| 'plus'
	| 'chevronUp'
	| 'chevronDown'
	| 'chevronRight'
	| 'folder'
	| 'close'
	| 'check'
	| 'drag'
	| 'camera';

type Drawing = { box: number; width?: number; filled?: boolean; shapes: ReactNode };

/** Line icons from the design canvas. Strokes follow the text colour. */
const drawings: Record<IconName, Drawing> = {
	search: {
		box: 16,
		width: 1.3,
		shapes: (
			<>
				<circle cx="7" cy="7" r="5" />
				<path d="M11 11l3.5 3.5" />
			</>
		),
	},
	edit: { box: 16, width: 1.3, shapes: <path d="M10.5 2.5l3 3L5 14H2v-3z" /> },
	more: {
		box: 16,
		filled: true,
		shapes: (
			<>
				<circle cx="3" cy="8" r="1.3" />
				<circle cx="8" cy="8" r="1.3" />
				<circle cx="13" cy="8" r="1.3" />
			</>
		),
	},
	trash: { box: 16, width: 1.3, shapes: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.8 9.5h6.4L12 4" /> },
	eyeOff: {
		box: 16,
		width: 1.3,
		shapes: (
			<>
				<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
				<circle cx="8" cy="8" r="2" />
				<path d="M2.5 2.5l11 11" />
			</>
		),
	},
	plus: { box: 12, width: 1.3, shapes: <path d="M6 0v12M0 6h12" /> },
	chevronUp: { box: 12, width: 1.4, shapes: <path d="M2 8l4-4 4 4" /> },
	chevronDown: { box: 12, width: 1.4, shapes: <path d="M2 4l4 4 4-4" /> },
	chevronRight: { box: 12, width: 1.4, shapes: <path d="M4 2l4 4-4 4" /> },
	folder: { box: 16, width: 1.3, shapes: <path d="M1.5 4.5v8h13V6H8L6.5 4.5z" /> },
	close: { box: 12, width: 1.4, shapes: <path d="M2 2l8 8M10 2L2 10" /> },
	check: { box: 12, width: 1.8, shapes: <path d="M2.5 6.2l2.3 2.3 4.7-5" /> },
	drag: {
		box: 16,
		filled: true,
		shapes: (
			<>
				<circle cx="6" cy="3" r="1.2" />
				<circle cx="11" cy="3" r="1.2" />
				<circle cx="6" cy="8" r="1.2" />
				<circle cx="11" cy="8" r="1.2" />
				<circle cx="6" cy="13" r="1.2" />
				<circle cx="11" cy="13" r="1.2" />
			</>
		),
	},
	camera: {
		box: 22,
		width: 1.4,
		shapes: (
			<>
				<rect x="2.5" y="5.5" width="17" height="12" />
				<circle cx="11" cy="11.5" r="3.5" />
				<path d="M7 5.5l1.5-2.5h5L15 5.5" />
			</>
		),
	},
};

/** A decorative icon: it has no label, so the button around it needs one. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
	const { box, width, filled, shapes } = drawings[name];

	return (
		<svg
			aria-hidden="true"
			width={size}
			height={size}
			viewBox={`0 0 ${box} ${box}`}
			fill={filled ? 'currentColor' : 'none'}
			stroke={filled ? 'none' : 'currentColor'}
			strokeWidth={width}
			className="shrink-0"
		>
			{shapes}
		</svg>
	);
}
