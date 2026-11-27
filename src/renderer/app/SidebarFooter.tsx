import { useId } from 'react';
import { useSetupCheck } from '../lib/queries.ts';
import { useTheme, type ThemeChoice } from '../lib/theme.ts';
import { Segmented } from '../ui/Segmented.tsx';
import { NavButton } from './NavButton.tsx';

const themes: { value: ThemeChoice; label: string }[] = [
	{ value: 'dark', label: 'Dark' },
	{ value: 'light', label: 'Light' },
	{ value: 'system', label: 'System' },
];

/** The foot of the sidebar: the Setup page, with how much of the Mac check passes, and the theme switch. */
export function SidebarFooter({ setupCurrent, onOpenSetup }: { setupCurrent: boolean; onOpenSetup: () => void }) {
	const { data: items } = useSetupCheck();
	const { choice, setChoice } = useTheme();
	const countId = useId();
	const allOk = items?.every((item) => item.ok);
	const dot = items ? (allOk ? 'bg-ok-dot' : 'bg-bad-dot') : 'bg-neutral-dot';

	return (
		<div className="mt-auto grid gap-[22px]">
			<NavButton
				current={setupCurrent}
				onClick={onOpenSetup}
				className="bg-card py-2.5 text-soft"
				aria-label="Setup"
				aria-describedby={countId}
			>
				<span aria-hidden="true" className={`size-2 flex-none rounded-full ${dot}`} />
				<span className="flex-1">Setup</span>
				<span id={countId} className="text-xs text-muted">
					{items && `${items.filter((item) => item.ok).length} of ${items.length} ready`}
				</span>
			</NavButton>
			<Segmented label="Theme" size="small" options={themes} value={choice} onChange={setChoice} />
		</div>
	);
}
