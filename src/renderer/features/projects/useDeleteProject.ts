import { useQueryClient } from '@tanstack/react-query';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';

/**
 * Deleting `project`: asks first, then deletes it and drops everything the window holds for it. `onFailed` gets the
 * reason when the delete fails; `onDeleted` runs once the project list has been reloaded.
 */
export function useDeleteProject(
	project: Project | null,
	{ onDeleted, onFailed }: { onDeleted: () => void; onFailed: (message: string) => void }
) {
	const bridge = useBridge();
	const client = useQueryClient();

	return async function remove() {
		if (!project || !confirm(`Delete ${project.name}? Screenshots and repos stay where they are.`)) return;

		try {
			await bridge.deleteProject(project.id);
		} catch (error) {
			onFailed(errorText(error));

			return;
		}
		client.removeQueries({ queryKey: keys.session(project.id) });
		client.removeQueries({ queryKey: keys.flows(project.id) });
		client.removeQueries({ queryKey: keys.scan(project.id) });
		await client.invalidateQueries({ queryKey: keys.projects });
		onDeleted();
	};
}
