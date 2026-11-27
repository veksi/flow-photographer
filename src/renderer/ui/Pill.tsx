import type { ReactNode } from 'react';

export type PillTone = 'ok' | 'info' | 'warn' | 'bad' | 'neutral' | 'out';

const tones: Record<PillTone, { text: string; fill: string; dot: string }> = {
	ok: { text: 'text-ok-fg', fill: 'bg-ok-bg', dot: 'bg-ok-dot' },
	info: { text: 'text-info-fg', fill: 'bg-info-bg', dot: 'bg-info-dot' },
	warn: { text: 'text-warn-fg', fill: 'bg-warn-pill-bg', dot: 'bg-warn-dot' },
	bad: { text: 'text-bad-fg', fill: 'bg-bad-bg', dot: 'bg-bad-dot' },
	neutral: { text: 'text-neutral-fg', fill: 'bg-neutral-bg', dot: 'bg-neutral-dot' },
	out: { text: 'text-out-fg', fill: 'bg-out-bg', dot: 'bg-out-dot' },
};

/** A small rounded status label. `dashed` is an outline with no fill, for "not sure". */
export function Pill({
	tone,
	dot = false,
	dashed = false,
	children,
}: {
	tone: PillTone;
	dot?: boolean;
	dashed?: boolean;
	children: ReactNode;
}) {
	const { text, fill, dot: dotColor } = tones[tone];
	const look = dashed ? `${text} border border-dashed border-dash-line` : `${text} ${fill}`;

	return (
		<span
			className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap ${look}`}
		>
			{dot && <span aria-hidden="true" className={`size-1.5 rounded-full ${dotColor}`} />}
			{children}
		</span>
	);
}
