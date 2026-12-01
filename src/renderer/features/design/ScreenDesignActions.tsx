import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { compareVariant } from '../../../shared/design.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { variantList } from '../../../shared/variants.ts';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useDesignLinks } from '../../lib/queries.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { useCapture } from '../capture/useCapture.ts';
import { LinkDesignDialog } from './LinkDesignDialog.tsx';

/**
 * The design actions at the end of a saved screen's row: a ⋯ menu to link or unlink its Figma frame, and, once the screen
 * has a link and a screenshot to compare, a Compare with design button. Nothing about designs shows until the menu is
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
	const key = screenStoreKey(flowId, screenId);
	const link = useDesignLinks(project.id).data?.[key] ?? null;
	const { record } = useCapture(project);
	// The frame's width isn't known here; the comparison picks the variant by it when it runs.
	const captured = compareVariant(variantList(project.variants), record?.screens[key]?.captures, null) !== null;

	async function unlink() {
		try {
			await bridge.unlinkDesign(project.id, flowId, screenId);
		} finally {
			await Promise.all([
				client.invalidateQueries({ queryKey: keys.designLinks(project.id) }),
				client.invalidateQueries({ queryKey: ['designReview', project.id] }),
			]);
		}
	}

	return (
		<>
			{link && captured && (
				<IconButton aria-label="Compare with design" icon="compare" iconSize={16} size="small" onClick={onCompare} />
			)}
			<Menu
				label="More actions"
				items={[
					{ label: 'Link design frame…', onSelect: () => setLinking(true) },
					...(link ? [{ label: 'Unlink design frame', onSelect: () => void unlink().catch(() => {}) }] : []),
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
