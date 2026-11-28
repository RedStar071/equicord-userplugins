import plugin from '../src/index';

test('defines the plugin', () => {
  expect(plugin.name).toBe('__PASCAL__');
});
