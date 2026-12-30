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
      CountdownRoom: exports.durableObject({ storage: 'sqlite' }),
      PresetGallery: exports.durableObject({ storage: 'sqlite' }),
      HumanExchange: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ASSETS: bindings.assets(),
      PEER_ADIEU: bindings.worker({ worker: 'adieu2026', exportName: 'MeshDirectory' }),
      PEER_SCHOOL: bindings.worker({ worker: 'thehanbom-suwon', exportName: 'MeshDirectory' }),
      PEER_CLOSET: bindings.worker({ worker: 'hanbom-gyobok', exportName: 'MeshDirectory' }),
      PEER_SHORE: bindings.worker({ worker: 'memorial-1229', exportName: 'MeshDirectory' }),
      MAIL: bindings.worker({ worker: 'adieu2026', exportName: 'CountdownMail' }),
      ASKED: bindings.worker({ worker: 'asked-mys', exportName: 'NewyearBridge' }),
    },
  },
})
