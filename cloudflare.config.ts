import { bindings, defineConfig, exports } from 'cf/config'
import * as entrypoint from './worker/index.js' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'years-counting',
    compatibilityDate: '2026-12-17',
    entrypoint,
    assets: { runWorkerFirst: ['/api/*'] },
    exports: {
      MeshDirectory: exports.worker(),
      RollingDirectory: exports.worker(),
      CountdownRoom: exports.durableObject({ storage: 'sqlite' }),
      RollingBoard: exports.durableObject({ storage: 'sqlite' }),
      PlaybackChannel: exports.durableObject({ storage: 'sqlite' }),
      PresetGallery: exports.durableObject({ storage: 'sqlite' }),
      HumanExchange: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ASSETS: bindings.assets(),
      PEER_ADIEU: bindings.worker({ worker: 'adieu2026', exportName: 'MeshDirectory' }),
      DIRECTORY: bindings.worker({ worker: 'years-counting-directory', exportName: 'PublicDirectory' }),
      MAIL: bindings.worker({ worker: 'adieu2026', exportName: 'CountdownMail' }),
      ASKED: bindings.worker({ worker: 'asked-mys', exportName: 'NewyearBridge' }),
      MUSIC: bindings.worker({ worker: 'years-counting-soundbank', exportName: 'AudioBank' }),
    },
  },
})
