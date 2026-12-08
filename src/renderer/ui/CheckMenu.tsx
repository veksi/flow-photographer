import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

export interface CheckOption {
	value: string;
	label: string;
	count: number;
	/** A heading shown before the first option that names it. */
	group?: string;
}

/**
 * A small secondary button that opens a list of choices, each ticked or not. Choosing one keeps the list open.
 * Escape, Tab or a click elsewhere closes it; the arrow keys move between the choices.
 *
 * @param label What the button and the list are called. The button adds ` · N` when N choices are ticked.
 * @param options The choices, each with how many it matches.
 * @param chosen The values that are ticked.
 * @param onToggle Called with the value of the choice that was clicked.
 * @param align Which edge of the button the list lines up with; `right` for a menu at the right end of a row.
 */
export function CheckMenu({
	label,
	options,
	chosen,
	onToggle,
	align = 'left',
}: {
	label: string;
	options: CheckOption[];
	chosen: readonly string[];
	onToggle: (value: string) => void;
	align?: 'left' | 'right';
}) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLSpanElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const entries = useRef<(HTMLButtonElement | null)[]>([]);

	// A click outside closes the list. The focus goes back to the button unless the click gave it to something else.
	useEffect(() => {
		if (!open) return;

		function onClick(event: MouseEvent) {
			if (event.target instanceof Node && root.current?.contains(event.target)) return;

			setOpen(false);
			if (!document.activeElement || document.activeElement === document.body) button.current?.focus();
		}

		document.addEventListener('click', onClick, true);

		return () => document.removeEventListener('click', onClick, true);
	}, [open]);

	// The first choice takes the focus when the list opens.
	useEffect(() => {
		if (open) entries.current[0]?.focus();
	}, [open]);

	function onKeyDown(event: KeyboardEvent) {
		if (!open) return;

		const at = entries.current.findIndex((entry) => entry === document.activeElement);

		if (event.key === 'Escape') {
			event.preventDefault();
			// Escape would also close a dialog around the menu.
			event.stopPropagation();
			setOpen(false);
			button.current?.focus();
		} else if (event.key === 'Tab') {
			setOpen(false);
		} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();

			const step = event.key === 'ArrowDown' ? 1 : -1;

			entries.current[(at + step + options.length) % options.length]?.focus();
		}
	}

	return (
		<span ref={root} onKeyDown={onKeyDown} className="relative inline-grid">
			<Button
				ref={button}
				variant="secondary"
				size="small"
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen((current) => !current)}
			>
				{chosen.length > 0 ? `${label} · ${chosen.length}` : label}
			</Button>
			{open && (
				<div
					role="menu"
					aria-label={label}
					className={`absolute top-full ${align === 'left' ? 'left-0' : 'right-0'} z-10 mt-1 grid min-w-48 gap-0.5 rounded-[10px] border border-line bg-panel p-1 shadow-lg`}
				>
					{options.map((option, index) => {
						const ticked = chosen.includes(option.value);

						return (
							<Fragment key={option.value}>
								{option.group !== undefined && option.group !== options[index - 1]?.group && (
									<div
										role="presentation"
										className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase"
									>
										{option.group}
									</div>
								)}
								<button
									ref={(element) => {
										entries.current[index] = element;
									}}
									type="button"
									role="menuitemcheckbox"
									aria-checked={ticked}
									onClick={() => onToggle(option.value)}
									className="flex cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-3 py-2 text-left text-[13px] whitespace-nowrap text-text hover:bg-card-on focus-visible:bg-card-on focus-visible:outline-2 focus-visible:outline-focus"
								>
									<span className="inline-flex size-3 shrink-0 items-center justify-center">
										{ticked && <Icon name="check" size={12} />}
									</span>
									{option.label} · {option.count}
								</button>
							</Fragment>
						);
					})}
				</div>
			)}
		</span>
	);
}
