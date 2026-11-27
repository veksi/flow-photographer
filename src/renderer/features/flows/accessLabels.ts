import type { Access } from '../../../shared/types.ts';

export const accessLabels: Record<Access, string> = {
	'logged-in': 'Logged in',
	'logged-out': 'Logged out',
	unknown: 'Not sure',
};

export const accessValues = Object.keys(accessLabels) as Access[];
