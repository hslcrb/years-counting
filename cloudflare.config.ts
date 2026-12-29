import { bindings, defineConfig, exports } from 'cf/config'
import * as entrypoint from './worker/index.js' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'years-counting',
    compatibilityDate: '2026-12-17',
    entrypoint,
    assets: { runWorkerFirst: ['/api/*'] },
    exports: {
      CountdownRoom: exports.durableObject({ storage: 'sqlite' }),
      PresetGallery: exports.durableObject({ storage: 'sqlite' }),
      HumanExchange: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ASSETS: bindings.assets(),
      ASKED: bindings.worker({ worker: 'asked-mys', exportName: 'NewyearBridge' }),
    },
  },
})
