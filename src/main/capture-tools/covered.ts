import { markerOf } from '../../shared/by-hand.ts';

/**
 * The secret parts of an address: what a step by hand brought in (a token in the path, a query value).
 * They live in memory for one run and nowhere else; every text that is stored, logged or sent shows
 * them as a marker. Nothing here writes, logs or throws a part.
 */

export interface Covered {
	/** Every address the page is on before a step by hand: its segments are not secret. */
	see(url: string): void;
	/** The address the designer left the page on: its new segments and query values become covered. */
	learn(url: string): void;
	has(): boolean;
	/** A path (with query and hash route): every covered segment and query value as its marker. */
	coverPath(path: string): string;
	/** Any text: every covered part is replaced, except a plain route word under 16 characters. Paths inside the text are not parsed. */
	coverText(text: string): string;
	/** The source of a pattern (flags `g`) for what `coverText` replaces, for a page to hide it in its own text; null when there is none. */
	textPatternSource(): string | null;
	/** A path with its markers filled in; null when a marker in it was never learned. */
	fill(path: string): string | null;
}

/** A part this long is covered in any text, whatever it looks like. */
const longPart = 16;
/** A word of a route (`documents`, `sign-offer`): it can't be told from a token, so a short one is left alone in text. */
const plainRouteWord = /^[a-z]+(?:[-_][a-z]+)*$/;
const markerPattern = /\{by-hand(?:-\d+)?\}/g;

function decoded(part: string): string {
	try {
		return decodeURIComponent(part);
	} catch {
		return part;
	}
}

/** A part as it is written, and as it reads when it has encoded characters. */
function formsOf(part: string): string[] {
	const text = decoded(part);

	return text === part ? [part] : [part, text];
}

const segmentsOf = (path: string): string[] => path.split('/').filter((segment) => segment !== '');

/** The value of each `key=value` of a query, as written; a pair with no value has none. */
function queryValuesOf(query: string): string[] {
	return query.split('&').flatMap((pair) => {
		const value = pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : '';

		return value === '' ? [] : [value];
	});
}

/** The parts of a hash that is not a route: the values of its `key=value` pairs, or the whole of it with no `=`. */
function fragmentPartsOf(fragment: string): string[] {
	if (fragment === '') return [];

	return fragment.includes('=') ? queryValuesOf(fragment) : [fragment];
}

/** An address's parts in a fixed order: path segments, hash-route segments, then query values. */
function partsOf(url: string): string[] {
	let parsed: URL;

	try {
		parsed = new URL(url);
	} catch {
		return [];
	}

	const isRoute = parsed.hash.startsWith('#/');
	const [route = '', routeQuery = ''] = isRoute ? parsed.hash.slice(1).split('?') : [];

	return [
		...segmentsOf(parsed.pathname),
		...segmentsOf(route),
		...queryValuesOf(parsed.search.slice(1)),
		...queryValuesOf(routeQuery),
		...fragmentPartsOf(isRoute ? '' : parsed.hash.slice(1)),
	];
}

const escapeForPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createCovered(): Covered {
	/** Every form of every part a seen address had. */
	const seen = new Set<string>();
	/** Each covered form, as its marker. */
	const markerOfForm = new Map<string, string>();
	/** Each marker, as the part as it was written. */
	const partOfMarker = new Map<string, string>();
	let textPattern: RegExp | null = null;

	const markerFor = (part: string): string | undefined => markerOfForm.get(part);

	/** The parts to cover in text: the long ones anywhere, longest first, then the shorter ones as whole words only. */
	const partsPattern = (): string | null => {
		const forms = [...markerOfForm.keys()]
			.filter((form) => form.length >= longPart || !plainRouteWord.test(form))
			.sort((a, b) => b.length - a.length);

		if (forms.length === 0) return null;

		const alternatives = (list: string[]) => list.map(escapeForPattern).join('|');
		const long = forms.filter((form) => form.length >= longPart);
		const short = forms.filter((form) => form.length < longPart);

		return [
			...(long.length ? [alternatives(long)] : []),
			...(short.length ? [`(?<![A-Za-z0-9])(?:${alternatives(short)})(?![A-Za-z0-9])`] : []),
		].join('|');
	};

	/** One pass over the text. A marker already in it comes first and is kept whole. */
	const patternOfText = (): RegExp | null => {
		if (textPattern) return textPattern;

		const parts = partsPattern();

		if (parts === null) return null;

		textPattern = new RegExp(String.raw`(\{by-hand(?:-\d+)?\})|${parts}`, 'g');

		return textPattern;
	};

	const coverQuery = (query: string): string =>
		query
			.split('&')
			.map((pair) => {
				const at = pair.indexOf('=');

				if (at < 0) return pair;

				const marker = markerFor(pair.slice(at + 1));

				return marker === undefined ? pair : `${pair.slice(0, at + 1)}${marker}`;
			})
			.join('&');

	const coverSegments = (path: string): string =>
		path
			.split('/')
			.map((segment) => markerFor(segment) ?? segment)
			.join('/');

	/** A path with its query: segments, then query values. */
	const coverRoute = (text: string): string => {
		const at = text.indexOf('?');

		return at < 0 ? coverSegments(text) : `${coverSegments(text.slice(0, at))}?${coverQuery(text.slice(at + 1))}`;
	};

	return {
		see(url) {
			for (const part of partsOf(url)) for (const form of formsOf(part)) seen.add(form);
		},

		learn(url) {
			for (const part of partsOf(url)) {
				const forms = formsOf(part);

				if (forms.some((form) => seen.has(form) || markerOfForm.has(form))) continue;

				const marker = markerOf(partOfMarker.size + 1);

				partOfMarker.set(marker, part);
				for (const form of forms) markerOfForm.set(form, marker);
				textPattern = null;
			}
		},

		has: () => partOfMarker.size > 0,

		coverPath(path) {
			if (partOfMarker.size === 0) return path;

			const hashAt = path.indexOf('#');

			if (hashAt < 0) return coverRoute(path);

			const hash = path.slice(hashAt + 1);

			// A hash route is covered like a path; any other hash by its values, or as a whole with no `=`.
			const covered = hash.startsWith('/')
				? coverRoute(hash)
				: hash.includes('=')
					? coverQuery(hash)
					: (markerFor(hash) ?? hash);

			return `${coverRoute(path.slice(0, hashAt))}#${covered}`;
		},

		coverText(text) {
			const pattern = patternOfText();

			return pattern
				? text.replace(pattern, (form, marker?: string) => (marker ? form : (markerFor(form) ?? form)))
				: text;
		},

		textPatternSource: partsPattern,

		fill(path) {
			let known = true;
			const filled = path.replace(markerPattern, (marker) => {
				const part = partOfMarker.get(marker);

				if (part === undefined) known = false;

				return part ?? marker;
			});

			return known ? filled : null;
		},
	};
}
