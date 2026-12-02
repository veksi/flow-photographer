import { UpdateStatus } from '../features/update/UpdateStatus.tsx';
import { useAppInfo } from '../lib/queries.ts';
import { Icon } from '../ui/Icon.tsx';

/** The app's logo and name, with the version and update line under it. The commit is the name's tooltip. */
export function SidebarHeader() {
	const { data: info } = useAppInfo();

	return (
		<div className="flex items-start gap-2.5 px-2 py-1">
			<span
				aria-hidden="true"
				className="grid size-[30px] flex-none place-items-center rounded-lg bg-accent text-on-accent"
			>
				<Icon name="camera" size={18} />
			</span>
			<div className="flex min-w-0 flex-col">
				<span title={info?.commit} className="text-[15px] leading-[18px] font-bold">
					Flow Photographer
				</span>
				<UpdateStatus version={info?.version ? `v${info.version}` : undefined} />
			</div>
		</div>
	);
}
