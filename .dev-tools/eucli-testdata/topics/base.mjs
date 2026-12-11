import { defaultRegistry } from '../engine/registry.mjs'
import { buildBaseDocs, validateBaseFiles, writeBaseFiles } from '../engine/settings-io.mjs'

export const baseTopic = {
  name: 'base',
  category: 'base',
  description: '最小可启动基底：_meta.json、_migrations.json 与默认 settings.json；--append 时仅核验复用',
  standaloneRaw: false,
  generate(context) {
    const expected = {
      dataSchemaVersion: context.dataSchemaVersion,
      dataVersion: context.dataVersion,
    }
    if (context.mode === 'append') {
      validateBaseFiles(context.outDir, expected)
      return {
        counts: { meta: 0, migrations: 0, settings: 0 },
        notes: ['append 批次已核验并复用既有基底文件'],
      }
    }

    const docs = buildBaseDocs({
      dataSchemaVersion: context.dataSchemaVersion,
      dataVersion: context.dataVersion,
      message: context.defaults.message,
      updatedAt: context.baseTimeISO,
    })
    writeBaseFiles(context.outDir, docs)
    return {
      counts: { meta: 1, migrations: 1, settings: 1 },
      notes: [`写入默认设置消息：${docs.settings.message}`],
    }
  },
}

defaultRegistry.registerTopic(baseTopic)
