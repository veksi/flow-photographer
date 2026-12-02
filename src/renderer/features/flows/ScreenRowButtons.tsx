import type { ReactNode } from 'react';
import { IconButton } from '../../ui/IconButton.tsx';

/**
 * A live row's buttons: take (for a saved screen only), move up, move down and remove, then `children` (extra actions).
 *
 * @param onUp Missing when the row is the first one shown, which disables the button.
 * @param onDown Missing when the row is the last one shown, which disables the button.
 */
export function ScreenRowButtons({
	canTake,
	takeDisabled,
	onTake,
	onUp,
	onDown,
	onRemove,
	children,
}: {
	canTake: boolean;
	takeDisabled: boolean;
	onTake: () => void;
	onUp: (() => void) | undefined;
	onDown: (() => void) | undefined;
	onRemove: () => void;
	children?: ReactNode;
}) {
	return (
		<span className="flex gap-0.5">
			{canTake && (
				<IconButton
					aria-label="Take this screen"
					icon="camera"
					iconSize={16}
					size="small"
					disabled={takeDisabled}
					onClick={onTake}
				/>
			)}
			<IconButton
				aria-label="Move up"
				icon="chevronUp"
				iconSize={12}
				size="small"
				disabled={onUp === undefined}
				onClick={onUp}
			/>
			<IconButton
				aria-label="Move down"
				icon="chevronDown"
				iconSize={12}
				size="small"
				disabled={onDown === undefined}
				onClick={onDown}
			/>
			<IconButton aria-label="Remove screen" icon="trash" size="small" onClick={onRemove} />
			{children}
		</span>
	);
}
