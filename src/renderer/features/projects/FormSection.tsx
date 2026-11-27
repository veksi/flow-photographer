import { useId, type ReactNode } from 'react';

/** A captioned panel of the project form. */
export function FormSection({ caption, children }: { caption: string; children: ReactNode }) {
	const id = useId();

	return (
		<section aria-labelledby={id} className="grid gap-4 rounded-[14px] border border-line bg-panel px-5 pt-[18px] pb-5">
			<h2 id={id} className="m-0 text-[11px] leading-3.5 font-medium tracking-[0.6px] text-faint uppercase">
				{caption}
			</h2>
			{children}
		</section>
	);
}
