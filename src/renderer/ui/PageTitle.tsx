import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

/** A page's title with an optional line under it, and optionally a red tile with an icon in front. */
export function PageTitle({ icon, subtitle, children }: { icon?: IconName; subtitle?: string; children: ReactNode }) {
	return (
		<div className="flex items-center gap-3.5">
			{icon && (
				<span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-text">
					<Icon name={icon} size={24} />
				</span>
			)}
			<div className="grid gap-1">
				<h1 className="m-0 text-[26px] leading-8 font-bold tracking-[-0.3px]">{children}</h1>
				{subtitle && <span className="text-muted">{subtitle}</span>}
			</div>
		</div>
	);
}
