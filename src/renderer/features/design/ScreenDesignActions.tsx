import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { compareVariant } from '../../../shared/design.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { variantList } from '../../../shared/variants.ts';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useDesignLinks, useFigmaFrames } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { useCapture } from '../capture/useCapture.ts';
import { LinkDesignDialog } from './LinkDesignDialog.tsx';

/**
 * The design actions at the end of a saved screen's row: a ⋯ menu to link or unlink its Figma frame (and to open the
 * frame the app placed its screenshot in), and, once the screen has a link and a screenshot to compare, a Compare with
 * design button. Nothing about designs shows until the menu is
 * opened or a link exists.
 *
 * @param onCompare Open the comparison of this screen.
 */
export function ScreenDesignActions({
	project,
	flowId,
	screenId,
	onCompare,
}: {
	project: Project;
	flowId: string;
	screenId: string;
	onCompare: () => void;
}) {
	const bridge = useBridge();
	const client = useQueryClient();
	const [linking, setLinking] = useState(false);
	// What went wrong with the last unlink; cleared by the next menu action.
	const [failure, setFailure] = useState('');
	const key = screenStoreKey(flowId, screenId);
	const link = useDesignLinks(project.id).data?.[key] ?? null;
	const placed = (useFigmaFrames(project.id).data?.[key]?.length ?? 0) > 0;
	const { record } = useCapture(project);
	// The frame's width isn't known here; the comparison picks the variant by it when it runs.
	const captured = compareVariant(variantList(project.variants), record?.screens[key]?.captures, null) !== null;

	async function unlink() {
		setFailure('');
		try {
			await bridge.unlinkDesign(project.id, flowId, screenId);
		} catch (error) {
			setFailure(`Couldn't unlink the design frame: ${errorText(error)}`);
		}
		await Promise.all([
			client.invalidateQueries({ queryKey: keys.designLinks(project.id) }),
			client.invalidateQueries({ queryKey: keys.designReviews(project.id) }),
		]);
	}

	async function openInFigma() {
		setFailure('');
		try {
			if (!(await bridge.openFigmaFrame(project.id, flowId, screenId, null))) {
				setFailure("Couldn't open the frame in Figma.");
			}
		} catch (error) {
			setFailure(`Couldn't open the frame in Figma: ${errorText(error)}`);
		}
	}

	return (
		<>
			{failure && (
				<span role="alert" className="self-center text-xs text-bad-fg">
					{failure}
				</span>
			)}
			{link && captured && (
				<IconButton aria-label="Compare with design" icon="compare" iconSize={16} size="small" onClick={onCompare} />
			)}
			<Menu
				label="More actions"
				items={[
					{
						label: 'Link design frame…',
						onSelect: () => {
							setFailure('');
							setLinking(true);
						},
					},
					...(link ? [{ label: 'Unlink design frame', onSelect: () => void unlink() }] : []),
					...(placed ? [{ label: 'Open in Figma', onSelect: () => void openInFigma() }] : []),
				]}
			/>
			{linking && (
				<LinkDesignDialog
					project={project}
					flowId={flowId}
					screenId={screenId}
					current={link}
					onClose={() => setLinking(false)}
				/>
			)}
		</>
	);
}
