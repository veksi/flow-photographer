import { UpdateStatus } from '../features/update/UpdateStatus.tsx';
import { useAppInfo } from '../lib/queries.ts';

/** The title bar area: the app name and version on the left, the update line on the right. The bar drags the window; buttons in it don't. */
export function TopBar() {
	const { data: info } = useAppInfo();
	const version = info ? [info.version && `v${info.version}`, info.commit].filter(Boolean).join(' · ') : '';

	return (
		<header className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-3 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
			<div className="flex items-baseline gap-2">
				<span className="font-semibold">Flow Photographer</span>
				<span className="text-muted">{version}</span>
			</div>
			<UpdateStatus />
		</header>
	);
}
