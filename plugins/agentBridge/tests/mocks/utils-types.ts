export const OptionType = { STRING: 0, NUMBER: 1, BIGINT: 2, BOOLEAN: 3, SELECT: 4, SLIDER: 5, COMPONENT: 6, CUSTOM: 7 } as const;
export type PluginNative<T> = T;

export default function definePlugin<P>(plugin: P) {
  return plugin;
}
