import type { ScreenKind } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';

/** A screen taken out of the flow: its name as text, and a Restore button. */
export function DeletedScreenRow({ name, kind, onRestore }: { name: string; kind: ScreenKind; onRestore: () => void }) {
	return (
		<li className="flex items-center gap-3 rounded-[10px] border-t border-row-line px-1.5 py-2 first:border-t-transparent">
			<span className="w-[26px]" />
			<span
				aria-hidden="true"
				className={`size-2 flex-none opacity-50 ${kind === 'state' ? 'rounded-[2px] bg-state-bar' : 'rounded-full bg-page-bar'}`}
			/>
			<span className="min-w-0 flex-1 truncate px-2.5 text-muted">{name}</span>
			<Button variant="secondary" size="small" onClick={onRestore}>
				Restore
			</Button>
		</li>
	);
}
