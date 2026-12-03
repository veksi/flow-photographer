import type { FigmaFrameSubset, FigmaSectionSubset, FigmaSubset } from '../figma-script.ts';

interface World {
	changes: string[];
	nodes: Map<string, FakeNode>;
	counter: number;
}

/** A node of the fake file. Every write a script can make is logged as `'<id> <prop>'`. */
export class FakeNode implements FigmaSectionSubset, FigmaFrameSubset {
	readonly id: string;
	readonly type: string;
	parent: FakeNode | null = null;
	readonly children: FakeNode[] = [];
	/** As Figma's frames; a test sets it to make one lay out its children. */
	layoutMode = 'NONE';
	#world: World;
	#name: string;
	#x = 0;
	#y = 0;
	#width = 100;
	#height = 100;
	#fills: unknown[] = [];

	constructor(world: World, id: string, type: string, name: string) {
		this.#world = world;
		this.id = id;
		this.type = type;
		this.#name = name;
		world.nodes.set(id, this);
	}

	#log(prop: string) {
		this.#world.changes.push(`${this.id} ${prop}`);
	}

	get name() {
		return this.#name;
	}
	set name(value: string) {
		this.#log('name');
		this.#name = value;
	}
	get x() {
		return this.#x;
	}
	set x(value: number) {
		this.#log('x');
		this.#x = value;
	}
	get y() {
		return this.#y;
	}
	set y(value: number) {
		this.#log('y');
		this.#y = value;
	}
	get width() {
		return this.#width;
	}
	get height() {
		return this.#height;
	}
	get fills(): readonly unknown[] {
		return this.#fills;
	}
	set fills(value: readonly unknown[]) {
		this.#log('fills');
		this.#fills = [...value];
	}

	/** Sets the place without a log entry, for a test arranging the file. */
	place(x: number, y: number) {
		this.#x = x;
		this.#y = y;
	}

	/** Sets the size without a log entry, for a test arranging the file. */
	size(width: number, height: number) {
		this.#width = width;
		this.#height = height;
	}

	resize(width: number, height: number) {
		this.#log('resize');
		this.size(width, height);
	}
	resizeWithoutConstraints(width: number, height: number) {
		this.#log('resizeWithoutConstraints');
		this.size(width, height);
	}

	appendChild(child: FakeNode) {
		if (this.type === 'DOCUMENT' || this.type === 'TEXT') throw new Error(`A ${this.type} node cannot hold children.`);
		child.#log('parent');
		child.#detach();
		child.parent = this;
		this.children.push(child);
	}

	remove() {
		this.#log('remove');
		this.#detach();
		const forget = (node: FakeNode) => {
			this.#world.nodes.delete(node.id);
			node.children.forEach(forget);
		};
		forget(this);
	}

	#detach() {
		if (!this.parent) return;
		this.parent.children.splice(this.parent.children.indexOf(this), 1);
		this.parent = null;
	}
}

export interface FakeNodeInit {
	name?: string;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
}

export interface FakeFigma {
	figma: FigmaSubset;
	page(name: string): FakeNode;
	node(id: string): FakeNode | undefined;
	/** A node put there by the test, with no entry in `changes`. */
	add(parent: FakeNode, type: string, init?: FakeNodeInit): FakeNode;
	/** Every write, as `'<id> <prop>'`. A test clears it after arranging the file. */
	changes: string[];
}

/** A small fake of Figma's Plugin API: a document with pages, sections, frames and other nodes. */
export function fakeFigma(pageNames: string[] = ['Shots']): FakeFigma {
	const world: World = { changes: [], nodes: new Map(), counter: 0 };
	const make = (type: string, name: string, pageId = false) => {
		world.counter += 1;
		return new FakeNode(world, `${pageId ? 0 : 1}:${world.counter}`, type, name);
	};
	const root = make('DOCUMENT', 'Document', true);
	const pages = pageNames.map((name) => {
		const page = make('PAGE', name, true);
		page.parent = root;
		root.children.push(page);
		return page;
	});
	let currentPage = pages[0];

	const created = (node: FakeNode) => {
		node.parent = currentPage;
		currentPage.children.push(node);
		return node;
	};
	const figma: FigmaSubset = {
		root,
		get currentPage() {
			return currentPage;
		},
		getNodeByIdAsync: async (id) => world.nodes.get(id) ?? null,
		setCurrentPageAsync: async (page) => {
			const next = world.nodes.get(page.id);
			if (!next || next.type !== 'PAGE') throw new Error('Not a page.');
			currentPage = next;
		},
		createSection: () => {
			const section = created(make('SECTION', 'Section'));
			section.size(640, 480);
			return section;
		},
		createFrame: () => created(make('FRAME', 'Frame')),
	};

	return {
		figma,
		page: (name) => {
			const page = pages.find((node) => node.name === name);
			if (!page) throw new Error(`No page named ${name}.`);
			return page;
		},
		node: (id) => world.nodes.get(id),
		add: (parent, type, init = {}) => {
			const node = make(type, init.name ?? type);
			node.parent = parent;
			parent.children.push(node);
			node.size(init.width ?? 100, init.height ?? 100);
			node.place(init.x ?? 0, init.y ?? 0);
			return node;
		},
		changes: world.changes,
	};
}
