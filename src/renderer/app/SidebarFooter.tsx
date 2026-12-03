import { useId } from 'react';
import { useSetupCheck } from '../lib/queries.ts';
import { useTheme, type ThemeChoice } from '../lib/theme.ts';
import { Segmented } from '../ui/Segmented.tsx';
import { NavButton } from './NavButton.tsx';
import type { View } from './navigation.ts';

const themes: { value: ThemeChoice; label: string }[] = [
	{ value: 'dark', label: 'Dark' },
	{ value: 'light', label: 'Light' },
	{ value: 'system', label: 'System' },
];

/**
 * The foot of the sidebar: the Usage and Settings pages, the Setup page with how much of the Mac check passes, and the
 * theme switch.
 */
export function SidebarFooter({
	current,
	onOpenSetup,
	onOpenUsage,
	onOpenSettings,
}: {
	/** The kind of page being shown. */
	current: View['kind'];
	onOpenSetup: () => void;
	onOpenUsage: () => void;
	onOpenSettings: () => void;
}) {
	const { data: items } = useSetupCheck();
	const { choice, setChoice } = useTheme();
	const countId = useId();
	const allOk = items?.every((item) => item.ok);
	const dot = items ? (allOk ? 'bg-ok-dot' : 'bg-bad-dot') : 'bg-neutral-dot';

	return (
		<div className="mt-auto grid gap-[22px]">
			<div className="grid gap-1">
				<NavButton current={current === 'usage'} onClick={onOpenUsage} className="py-2 text-soft">
					Usage
				</NavButton>
				<NavButton current={current === 'settings'} onClick={onOpenSettings} className="py-2 text-soft">
					Settings
				</NavButton>
				<NavButton
					current={current === 'setup'}
					onClick={onOpenSetup}
					className="mt-1 bg-card py-2.5 text-soft"
					aria-label="Setup"
					aria-describedby={countId}
				>
					<span aria-hidden="true" className={`size-2 flex-none rounded-full ${dot}`} />
					<span className="flex-1">Setup</span>
					<span id={countId} className="text-xs text-muted">
						{items && `${items.filter((item) => item.ok).length} of ${items.length} ready`}
					</span>
				</NavButton>
			</div>
			<Segmented label="Theme" size="small" options={themes} value={choice} onChange={setChoice} />
		</div>
	);
}
