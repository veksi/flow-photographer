import type {
	DesignFile,
	DesignLink,
	Flow,
	FlowList,
	Project,
	RecipeBook,
	Screen,
	ScreenRecipes,
	ShareBundle,
} from '../shared/types.ts';

/**
 * What travels in a share. Every object is rebuilt from an allow-list of fields and never spread from a
 * stored one, so a field added to a stored value later stays on this Mac until it is named here.
 */

function sharedScreen(screen: Screen): Screen {
	return {
		id: screen.id,
		name: screen.name,
		kind: screen.kind,
		origin: screen.origin,
		edited: screen.edited,
		missing: screen.missing,
		deleted: screen.deleted,
	};
}

function sharedFlow(flow: Flow): Flow {
	return {
		id: flow.id,
		name: flow.name,
		start: flow.start,
		access: flow.access,
		accessFrom: flow.accessFrom,
		origin: flow.origin,
		edited: flow.edited,
		missing: flow.missing,
		state: flow.state,
		hiddenAt: flow.hiddenAt,
		addedAt: flow.addedAt,
		files: [...flow.files],
		screens: flow.screens.map(sharedScreen),
	};
}

function sharedLink(link: DesignLink): DesignLink {
	return { fileKey: link.fileKey, nodeId: link.nodeId, url: link.url };
}

export function buildBundle(input: {
	project: Project;
	list: FlowList;
	book: RecipeBook;
	design: DesignFile;
	now: string;
}): ShareBundle {
	const { project, list, book, design } = input;

	return {
		format: 'flow-photographer',
		version: 1,
		exportedAt: input.now,
		project: {
			id: project.id,
			name: project.name,
			testAddress: project.testAddress,
			figmaPage: project.figmaPage,
			stacks: project.stacks === null ? null : [...project.stacks],
			variants: structuredClone(project.variants),
			masking: structuredClone(project.masking),
			allowedWritePaths: [...project.allowedWritePaths],
		},
		flows: {
			flows: list.flows.map(sharedFlow),
			sharedFiles: [...list.sharedFiles],
			dismissed: [...list.dismissed],
			resolved: [...list.resolved],
		},
		// Recipes travel as stored (`savedAt` and `broken` included): the test data in them is the point.
		recipes: structuredClone(book.screens) as Record<string, ScreenRecipes>,
		designLinks: Object.fromEntries(Object.entries(design.links).map(([key, link]) => [key, sharedLink(link)])),
	};
}
