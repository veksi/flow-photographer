import { captureThemes, captureWidths } from './types.ts';
import type { Variant, Variants } from './types.ts';

/** Light, 1440 wide, in the app's own language. */
export const defaultVariants: Variants = { widths: [1440], themes: ['light'], languages: [] };

/**
 * Every combination of the widths, themes and languages, the default (first width, first theme,
 * first language) first. Widths and themes come in their canonical order, languages in the
 * designer's.
 *
 * A variant is named by the parts that have more than one value (`1440-light-en`), and `default`
 * when none does. Language codes are lowercased in names, so a name is always `[a-z0-9-]`.
 */
export function variantList({ widths, themes, languages }: Variants): Variant[] {
	const allWidths = captureWidths.filter((width) => widths.includes(width));
	const allThemes = captureThemes.filter((theme) => themes.includes(theme));
	const allLanguages: Array<string | null> = languages.length ? [...new Set(languages)] : [null];
	const variants: Variant[] = [];

	for (const width of allWidths) {
		for (const theme of allThemes) {
			for (const language of allLanguages) {
				const parts = [
					allWidths.length > 1 ? String(width) : null,
					allThemes.length > 1 ? theme : null,
					allLanguages.length > 1 ? (language?.toLowerCase() ?? null) : null,
				];

				variants.push({ name: parts.filter(Boolean).join('-') || 'default', width, theme, language });
			}
		}
	}

	return variants;
}

export function variantCount(variants: Variants): number {
	return variantList(variants).length;
}

/** The project's variants that a run's choice keeps. They keep the project's names, so a smaller run writes the same files. */
export function chosenVariants(project: Variants, choice: Variants): Variant[] {
	return variantList(project).filter(
		(variant) =>
			choice.widths.includes(variant.width) &&
			choice.themes.includes(variant.theme) &&
			(variant.language === null ? choice.languages.length === 0 : choice.languages.includes(variant.language))
	);
}

/** Whether a choice only picks from the project's variants. Not choosing a language means the app's default, which a project with languages does not take. */
export function isSubset(choice: Variants, of: Variants): boolean {
	const languages = (variants: Variants): Array<string | null> =>
		variants.languages.length ? variants.languages : [null];
	const known = languages(of);

	return (
		choice.widths.every((width) => of.widths.includes(width)) &&
		choice.themes.every((theme) => of.themes.includes(theme)) &&
		languages(choice).every((language) => known.includes(language))
	);
}

/** The variants grouped by language, in the order each language's first variant comes; each group keeps the order given. */
export function byLanguage(variants: Variant[]): Variant[][] {
	const groups = new Map<string | null, Variant[]>();

	for (const variant of variants) groups.set(variant.language, [...(groups.get(variant.language) ?? []), variant]);

	return [...groups.values()];
}
