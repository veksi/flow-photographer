/** What the window shows: setup, a project, the project form (new when `id` is null), or the flow editor (a new flow when `flowId` is null). */
export type View =
	| { kind: 'setup' }
	| { kind: 'project'; id: string }
	| { kind: 'form'; id: string | null }
	| { kind: 'flow'; id: string; flowId: string | null };
