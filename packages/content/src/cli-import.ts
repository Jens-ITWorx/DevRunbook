import { builtInPlaybookCount, loadBuiltInPlaybookRecords } from './index'

const records = await loadBuiltInPlaybookRecords()

console.log(
  JSON.stringify({
    expectedBuiltIns: builtInPlaybookCount,
    validatedBuiltIns: records.length,
    contentDigests: records.map(({ slug, semanticVersion, contentDigest }) => ({
      slug,
      version: semanticVersion,
      digest: contentDigest,
    })),
    status: 'validated',
  }),
)
