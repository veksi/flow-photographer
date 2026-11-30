import { useId, type ComponentProps } from 'react';

/**
 * A checkbox with its label, and a hint under it that a screen reader reads with it. `asSwitch` makes it a switch for a
 * setting that takes effect as it is set, rather than a choice in a list.
 */
export function Checkbox({
	label,
	hint,
	asSwitch,
	className,
	...rest
}: Omit<ComponentProps<'input'>, 'type' | 'role' | 'children'> & { label: string; hint?: string; asSwitch?: boolean }) {
	const id = useId();

	return (
		<div className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 ${className ?? ''}`}>
			<input
				id={id}
				type="checkbox"
				role={asSwitch ? 'switch' : undefined}
				aria-describedby={hint ? `${id}-hint` : undefined}
				className="m-0 size-4 cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed"
				{...rest}
			/>
			<label htmlFor={id} className="cursor-pointer text-[14px]">
				{label}
			</label>
			{hint && (
				<p id={`${id}-hint`} className="col-start-2 m-0 text-xs text-muted">
					{hint}
				</p>
			)}
		</div>
	);
}
