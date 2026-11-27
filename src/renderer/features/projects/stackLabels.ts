import type { Project, Stack } from '../../../shared/types.ts';

/** How each stack is named in the window. */
export const stackLabels: Record<Stack, string> = {
	next: 'Next',
	nuxt: 'Nuxt',
	react: 'React',
	angular: 'Angular',
	vue: 'Vue',
};

/** The project's stack as one text: the names, or why there are none. */
export function stackText(project: Pick<Project, 'appRepo' | 'stacks'>): string {
	if (!project.appRepo) return 'Not set';
	if (project.stacks === null) return 'Not checked yet';
	if (project.stacks.length === 0) return 'Not detected';

	return project.stacks.map((stack) => stackLabels[stack]).join(', ');
}
