import { defaultCaptureSettings } from '../../shared/capture-defaults.ts';
import { screenStoreKey } from '../../shared/screen-key.ts';
import type { DesignFile, Flow, FlowList, Project, RecipeBook, Screen } from '../../shared/types.ts';
import { offer42Recipe, offerRecipe } from './recipes.ts';

/** Made-up projects for the sharing tests. Nothing here is real project data. */

export const projectId = '0b9d3c55-6c2f-4a7e-9d1b-2f4e8a6c1d30';
export const figmaKey = 'AbCdEfGhIjKlMnOpQrStUv';
export const now = '2026-11-30T12:00:00.000Z';

export function screen(id: string, name: string, overrides: Partial<Screen> = {}): Screen {
	return { id, name, kind: 'page', origin: 'scan', edited: false, missing: false, deleted: false, ...overrides };
}

export function flow(id: string, name: string, start: string, overrides: Partial<Flow> = {}): Flow {
	return {
		id,
		name,
		start,
		access: 'logged-in',
		accessFrom: 'scan',
		origin: 'scan',
		edited: false,
		missing: false,
		state: 'active',
		hiddenAt: null,
		addedAt: '2026-11-28T08:00:00.000Z',
		files: [],
		notes: '',
		screens: [],
		...overrides,
	};
}

/** A project with every field set, the private ones included. */
export function sampleProject(overrides: Partial<Project> = {}): Project {
	return {
		id: projectId,
		name: 'Shop',
		testAddress: 'https://shop.example.com',
		appRepo: '/Users/jane/private-app',
		e2eRepo: '/Users/jane/private-e2e',
		figmaPage: `https://www.figma.com/design/${figmaKey}/Shop`,
		screenshotFolder: '/Users/jane/private-shots',
		createdAt: '2026-11-20T08:00:00.000Z',
		session: { savedAt: '2026-11-29T08:00:00.000Z', origin: 'https://private-origin.example.com' },
		stacks: ['react'],
		...defaultCaptureSettings(),
		variants: { widths: [1440, 390], themes: ['light'], languages: [] },
		allowFormSubmit: true,
		allowedWritePaths: ['/api/search'],
		...overrides,
	};
}

/** Two active flows, an ignored one, a deleted screen, files, a dropped flow and a held-back conflict. */
export function sampleList(overrides: Partial<FlowList> = {}): FlowList {
	return {
		scannedAt: '2026-11-29T08:00:00.000Z',
		dismissed: ['old-flow'],
		resolved: ['["flow","/legacy"]'],
		sharedFiles: ['src/styles.css'],
		conflicts: [
			{
				id: '["flow","/drafts"]',
				kind: 'flow',
				item: { id: 'drafts', name: 'Drafts', start: '/drafts', access: 'logged-in', screens: [] },
				hiddenId: 'archive',
				reason: 'private-conflict-reason',
				from: 'claude',
			},
		],
		flows: [
			flow('offers', 'Create an offer', '/offers', {
				files: ['src/offers/List.tsx'],
				screens: [screen('list', 'Offer list'), screen('summary', 'Summary'), screen('old', 'Old', { deleted: true })],
			}),
			flow('settings', 'Settings', '/settings', { screens: [screen('profile', 'Profile')] }),
			flow('archive', 'Archive', '/archive', {
				state: 'ignored',
				hiddenAt: '2026-11-29T09:00:00.000Z',
				screens: [screen('archived', 'Archived offers')],
			}),
		],
		...overrides,
	};
}

export function sampleBook(): RecipeBook {
	return {
		version: 1,
		screens: {
			[screenStoreKey('offers', 'list')]: { recipe: offer42Recipe, byVariant: {} },
			[screenStoreKey('offers', 'summary')]: { recipe: offerRecipe, byVariant: {} },
		},
	};
}

export const sampleLink = {
	fileKey: figmaKey,
	nodeId: '12:34',
	url: `https://www.figma.com/design/${figmaKey}/Shop?node-id=12-34`,
};

export function sampleDesign(): DesignFile {
	return {
		version: 1,
		links: { [screenStoreKey('offers', 'summary')]: sampleLink },
		reviews: {
			[screenStoreKey('offers', 'summary')]: {
				result: { summary: 'private-review-summary', differences: [], frame: null },
				sha256: 'a'.repeat(64),
				variant: '1440',
				fileKey: figmaKey,
				nodeId: '12:34',
				at: now,
			},
		},
	};
}
