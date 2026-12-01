import type { SharePreview } from '../../../shared/types.ts';

/** What the window says about sharing, in the spec's words. */

export const copiedText =
	'Share code copied. It holds the test address, the flow names and the test data in recipes: share it only inside the team.';
export const longCodeText = 'This code is too long for one Slack message. Use Export file instead.';
export const importedNotice = 'Add your app repo (Edit) to use Refresh, and log in to take screenshots.';

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const hidden = (n: number) => (n ? ` (${n} hidden)` : '');

/** E.g. "2 flows (1 hidden) · 5 screens (4 hidden) · 2 recipes · 1 design link". */
export function previewCounts(preview: SharePreview): string {
	return [
		`${counted(preview.flows, 'flow')}${hidden(preview.hiddenFlows)}`,
		`${counted(preview.screens, 'screen')}${hidden(preview.hiddenScreens)}`,
		counted(preview.recipes, 'recipe'),
		counted(preview.designLinks, 'design link'),
	].join(' · ');
}
