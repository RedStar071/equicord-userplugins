// Equicord sets `enabled` only after `startPlugin` returns when a user toggles a plugin at runtime.
export const isPluginEnabled = vi.fn((_name: string) => false);
