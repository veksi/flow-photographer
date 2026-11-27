import { createContext, useContext, type ReactNode } from 'react';
import type { FlowBridge } from '../../shared/bridge.ts';

const BridgeContext = createContext<FlowBridge | null>(null);

/** Gives the window's components the bridge to the Mac (`window.flow`, or a fake in tests). */
export function BridgeProvider({ bridge, children }: { bridge: FlowBridge; children: ReactNode }) {
	return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
}

export function useBridge(): FlowBridge {
	const bridge = useContext(BridgeContext);

	if (!bridge) throw new Error('useBridge needs a BridgeProvider');

	return bridge;
}
