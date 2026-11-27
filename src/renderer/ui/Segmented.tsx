import { useRef, type KeyboardEvent } from 'react';

const sizes = { normal: 'h-[30px] text-[13px]', small: 'h-[26px] text-xs' };

/** A row of mutually exclusive options. Arrow keys move the selection, like a native radio group. */
export function Segmented<T extends string>({
	label,
	options,
	value,
	onChange,
	size = 'normal',
}: {
	label: string;
	options: { value: T; label: string }[];
	value: T;
	onChange: (value: T) => void;
	size?: 'normal' | 'small';
}) {
	const buttons = useRef<(HTMLButtonElement | null)[]>([]);

	function move(event: KeyboardEvent, step: number) {
		event.preventDefault();
		const from = options.findIndex((option) => option.value === value);
		const to = (from + step + options.length) % options.length;
		onChange(options[to].value);
		buttons.current[to]?.focus();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.key === 'ArrowRight' || event.key === 'ArrowDown') move(event, 1);
		else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') move(event, -1);
	}

	return (
		<div
			role="radiogroup"
			aria-label={label}
			onKeyDown={onKeyDown}
			className="flex gap-0.5 rounded-full bg-seg p-[3px] ring-1 ring-line"
		>
			{options.map((option, index) => {
				const on = option.value === value;

				return (
					<button
						key={option.value}
						ref={(element) => {
							buttons.current[index] = element;
						}}
						type="button"
						role="radio"
						aria-checked={on}
						tabIndex={on ? 0 : -1}
						onClick={() => onChange(option.value)}
						className={`flex-1 cursor-pointer rounded-full whitespace-nowrap border-none px-3 font-medium focus-visible:outline-2 focus-visible:outline-accent ${sizes[size]} ${on ? 'bg-seg-on text-text shadow-seg' : 'bg-transparent text-muted hover:text-text'}`}
					>
						{option.label}
					</button>
				);
			})}
		</div>
	);
}
