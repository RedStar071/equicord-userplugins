interface SettingDef {
  default?: unknown;
  onChange?(value: unknown): void;
}

export function definePluginSettings<Def extends Record<string, SettingDef>>(def: Def) {
  const store = Object.fromEntries(Object.entries(def).map(([key, setting]) => [key, setting.default])) as Record<keyof Def, any>;
  return { def, store, use: () => store };
}
