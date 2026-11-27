import type { ComponentProps } from 'react';
import type { Access } from '../../../shared/types.ts';
import { Select } from '../../ui/Select.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';

/** The drop-down for a flow's login access: logged in, logged out or not sure. */
export function AccessSelect({
	value,
	onChange,
	...rest
}: Omit<ComponentProps<typeof Select>, 'value' | 'onChange' | 'children'> & {
	value: Access;
	onChange: (access: Access) => void;
}) {
	return (
		<Select value={value} onChange={(event) => onChange(event.target.value as Access)} {...rest}>
			{accessValues.map((access) => (
				<option key={access} value={access}>
					{accessLabels[access]}
				</option>
			))}
		</Select>
	);
}
