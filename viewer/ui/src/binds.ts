/** A key and the one thing of the viewer's it is bound to. */
export type Bind = [key: string, command: string];

/** What does this in the viewer: their own key, or the usual one if it is free. */
export function keyFor(binds: Bind[], command: string, usual: string): string | null {
	const own = binds.find(([, does]) => does === command);
	if (own) {
		const key = own[0].replace(/^LEFTSHIFT$/, 'SHIFT');
		return key[0] + key.slice(1).toLowerCase();
	}
	return binds.some(([key]) => key === usual.toUpperCase()) ? null : usual;
}
