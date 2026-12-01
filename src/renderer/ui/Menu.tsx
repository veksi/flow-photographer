import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from './Button.tsx';
import { IconButton } from './IconButton.tsx';

/**
 * A ⋯ button that opens a short list of actions under it. Arrow keys move between the items, Enter chooses one, and
 * Escape, Tab or a click elsewhere closes the list.
 *
 * @param label What the button is called for a screen reader.
 * @param items The actions. Choosing one closes the list and calls its `onSelect`.
 * @param text When set, the button is a small secondary button with this text instead of the ⋯ icon.
 */
export function Menu({
	label,
	items,
	text,
}: {
	label: string;
	items: { label: string; onSelect: () => void }[];
	text?: string;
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

	// The first item takes the focus when the list opens.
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

			entries.current[(at + step + items.length) % items.length]?.focus();
		}
	}

	function choose(onSelect: () => void) {
		setOpen(false);
		button.current?.focus();
		onSelect();
	}

	return (
		<span ref={root} onKeyDown={onKeyDown} className="relative inline-grid">
			{text === undefined ? (
				<IconButton
					ref={button}
					aria-label={label}
					aria-haspopup="menu"
					aria-expanded={open}
					icon="more"
					iconSize={16}
					size="small"
					onClick={() => setOpen((current) => !current)}
				/>
			) : (
				<Button
					ref={button}
					variant="secondary"
					aria-label={label === text ? undefined : label}
					aria-haspopup="menu"
					aria-expanded={open}
					onClick={() => setOpen((current) => !current)}
				>
					{text}
				</Button>
			)}
			{open && (
				<div
					role="menu"
					aria-label={label}
					className="absolute top-full right-0 z-10 mt-1 grid min-w-48 gap-0.5 rounded-[10px] border border-line bg-panel p-1 shadow-lg"
				>
					{items.map((item, index) => (
						<button
							key={item.label}
							ref={(element) => {
								entries.current[index] = element;
							}}
							type="button"
							role="menuitem"
							onClick={() => choose(item.onSelect)}
							className="cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2 text-left text-[13px] whitespace-nowrap text-text hover:bg-card-on focus-visible:bg-card-on focus-visible:outline-2 focus-visible:outline-focus"
						>
							{item.label}
						</button>
					))}
				</div>
			)}
		</span>
	);
}
