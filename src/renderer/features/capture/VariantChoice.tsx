import { captureThemes, captureWidths } from '../../../shared/types.ts';
import type { Variants } from '../../../shared/types.ts';
import { CheckGroup } from '../../ui/CheckGroup.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';

const themeLabels = { light: 'Light', dark: 'Dark' } as const;

/** Adds the value to the list, or takes it out. */
const toggled = <T,>(list: T[], value: T, on: boolean): T[] =>
	on ? [...list, value] : list.filter((other) => other !== value);

/** The project's widths, themes and languages, each one a box to leave out of this run. It can only narrow what the project offers. */
export function VariantChoice({
	offered,
	choice,
	onChange,
}: {
	offered: Variants;
	choice: Variants;
	onChange: (choice: Variants) => void;
}) {
	const { widths, themes, languages } = offered;

	return (
		<>
			<CheckGroup label="Widths">
				{captureWidths
					.filter((width) => widths.includes(width))
					.map((width) => (
						<Checkbox
							key={width}
							label={String(width)}
							checked={choice.widths.includes(width)}
							onChange={(event) => onChange({ ...choice, widths: toggled(choice.widths, width, event.target.checked) })}
						/>
					))}
			</CheckGroup>
			<CheckGroup label="Themes">
				{captureThemes
					.filter((theme) => themes.includes(theme))
					.map((theme) => (
						<Checkbox
							key={theme}
							label={themeLabels[theme]}
							checked={choice.themes.includes(theme)}
							onChange={(event) => onChange({ ...choice, themes: toggled(choice.themes, theme, event.target.checked) })}
						/>
					))}
			</CheckGroup>
			{languages.length > 0 && (
				<CheckGroup label="Languages">
					{languages.map((language) => (
						<Checkbox
							key={language}
							label={language}
							checked={choice.languages.includes(language)}
							onChange={(event) =>
								onChange({
									...choice,
									languages: languages.filter((own) =>
										own === language ? event.target.checked : choice.languages.includes(own)
									),
								})
							}
						/>
					))}
				</CheckGroup>
			)}
		</>
	);
}
