import { createPersonalDataDependencies } from '../../../../../server/personal-data'
import {
  handlePersonalDataDeletion,
  handlePersonalDataExport,
} from './personal-data-route'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return handlePersonalDataExport(request, createPersonalDataDependencies())
}

export function DELETE(request: Request) {
  return handlePersonalDataDeletion(request, createPersonalDataDependencies())
}
