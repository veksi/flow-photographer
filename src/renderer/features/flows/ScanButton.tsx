import type { Project } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { useFlowScan } from './useFlowScan.ts';

/** The project page's scan button: "Scan project" before the first scan, "Scan again" after it. It needs the app repo, and waits while a scan runs. */
export function ScanButton({ project }: { project: Project }) {
	const { list, scanning, startScan } = useFlowScan(project);

	return (
		<Button disabled={scanning || !project.appRepo} onClick={() => void startScan()}>
			{list?.scannedAt ? 'Scan again' : 'Scan project'}
		</Button>
	);
}
