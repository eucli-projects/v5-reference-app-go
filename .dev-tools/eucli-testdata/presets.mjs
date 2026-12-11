import { defaultRegistry } from './engine/registry.mjs'

defaultRegistry.registerPreset({
  name: 'custom-demo',
  description: '演示态：在 base 基底之上注入确定性示例设置消息',
  topics: ['custom-inject'],
  defaults: {
    message: 'Template showcase message from eucli-testdata',
  },
})
