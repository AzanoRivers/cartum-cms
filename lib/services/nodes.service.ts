import { nodesRepository } from '@/db/repositories/nodes.repository'
import { recordsRepository } from '@/db/repositories/records.repository'
import { mediaRepository } from '@/db/repositories/media.repository'
import { connectionsRepository } from '@/db/repositories/connections.repository'
import { validateFieldMeta } from '@/nodes/validator'
import { resolveNodeTree } from '@/nodes/resolver'
import { hashPasswordValue, isPasswordField, isPasswordHash } from '@/lib/services/password-field.service'
import type {
  AnyNode,
  BreadcrumbItem,
  ContainerNode,
  CreateContainerInput,
  CreateFieldInput,
  FieldNode,
  NodeTree,
  UpdateFieldMetaInput,
} from '@/types/nodes'

export type DeleteResult = {
  mediaPurged: number
  mediaFailed: number
}

/** Cifra el valor por defecto de una carta contraseña; las demás pasan igual. */
async function resolveDefaultValue(
  fieldType: string,
  config:    unknown,
  value:     string | null | undefined,
): Promise<string | null | undefined> {
  if (typeof value !== 'string' || !isPasswordField(fieldType, config)) return value
  return hashPasswordValue(value)
}

/** Al activar "contraseña" en una carta con records, cifra los valores ya guardados. */
async function hashExistingRecords(nodeId: string, fieldName: string): Promise<void> {
  const rows = await recordsRepository.findByNodeId(nodeId)
  for (const row of rows) {
    const data  = (row.data ?? {}) as Record<string, unknown>
    const value = data[fieldName]
    if (typeof value !== 'string' || value === '' || isPasswordHash(value)) continue
    await recordsRepository.update(row.id, { data: { ...data, [fieldName]: await hashPasswordValue(value) } })
  }
}

export const nodeService = {

  // ── Read ────────────────────────────────────────────────────────────────────

  async getBoard(parentId: string | null, projectId: string): Promise<AnyNode[]> {
    if (parentId === null) {
      return nodesRepository.findByParentId(null, projectId)
    }
    return nodesRepository.findChildren(parentId, projectId)
  },

  async getBreadcrumb(nodeId: string): Promise<BreadcrumbItem[]> {
    return nodesRepository.findAncestors(nodeId)
  },

  async getFullTree(projectId: string): Promise<NodeTree[]> {
    const all = await nodesRepository.findAll(projectId)
    return resolveNodeTree(all)
  },

  async getAllContainers(projectId: string): Promise<ContainerNode[]> {
    return nodesRepository.findFullTree(projectId)
  },

  async findBySlug(slug: string, projectId: string): Promise<ContainerNode | null> {
    return nodesRepository.findBySlug(slug, projectId)
  },

  // ── Create ──────────────────────────────────────────────────────────────────

  async createContainer(input: CreateContainerInput, projectId: string): Promise<ContainerNode> {
    if (input.parentId) {
      const parent = await nodesRepository.findById(input.parentId, projectId)
      if (!parent) throw new Error('PARENT_NOT_FOUND')
      if (parent.type !== 'container') throw new Error('PARENT_MUST_BE_CONTAINER')
    }

    const sibling = await nodesRepository.findSiblingByName(input.name, input.parentId ?? null, projectId)
    if (sibling) throw new Error('NODE_NAME_TAKEN')

    return nodesRepository.create({
      projectId,
      name:      input.name,
      parentId:  input.parentId ?? null,
      positionX: input.positionX ?? 0,
      positionY: input.positionY ?? 0,
    })
  },

  async createField(input: CreateFieldInput, projectId: string): Promise<FieldNode> {
    const validation = validateFieldMeta(input)
    if (!validation.valid) throw new Error(validation.error)

    const parent = await nodesRepository.findById(input.parentId, projectId)
    if (!parent) throw new Error('PARENT_NOT_FOUND')
    if (parent.type !== 'container') throw new Error('PARENT_MUST_BE_CONTAINER')

    if (input.fieldType === 'relation' && input.relationTargetId) {
      const target = await nodesRepository.findById(input.relationTargetId, projectId)
      if (!target) throw new Error('RELATION_TARGET_NOT_FOUND')
      if (target.type !== 'container') throw new Error('RELATION_TARGET_MUST_BE_CONTAINER')
    }

    const sibling = await nodesRepository.findSiblingByName(input.name, input.parentId, projectId)
    if (sibling) throw new Error('NODE_NAME_TAKEN')

    return nodesRepository.createField({
      projectId,
      name:             input.name,
      parentId:         input.parentId,
      positionX:        input.positionX ?? 0,
      positionY:        input.positionY ?? 0,
      fieldType:        input.fieldType,
      isRequired:       input.isRequired ?? false,
      defaultValue:     (await resolveDefaultValue(input.fieldType, input.config, input.defaultValue)) ?? null,
      relationTargetId: input.relationTargetId ?? null,
      config:           input.config ?? null,
    })
  },

  // ── Update ──────────────────────────────────────────────────────────────────

  async updatePosition(id: string, x: number, y: number, projectId: string): Promise<void> {
    await nodesRepository.updatePosition(id, x, y, projectId)
  },

  async rename(id: string, name: string, projectId: string): Promise<AnyNode> {
    const node = await nodesRepository.findById(id, projectId)
    if (!node) throw new Error('NODE_NOT_FOUND')

    const sibling = await nodesRepository.findSiblingByName(name, node.parentId, projectId)
    if (sibling && sibling.id !== id) throw new Error('NODE_NAME_TAKEN')

    await nodesRepository.updateName(id, name, node.parentId, projectId)
    return { ...node, name }
  },

  async updateFieldMeta(nodeId: string, input: UpdateFieldMetaInput, projectId: string): Promise<FieldNode> {
    const current = await nodesRepository.findById(nodeId, projectId)
    if (!current || current.type !== 'field') throw new Error('FIELD_NOT_FOUND')

    if (input.fieldType && input.fieldType !== current.fieldType) {
      if (current.parentId) {
        const recordCount = await recordsRepository.countByNodeId(current.parentId)
        if (recordCount > 0) throw new Error('FIELD_TYPE_CHANGE_BLOCKED')
      }
    }

    if (input.name && input.name !== current.name) {
      const sibling = await nodesRepository.findSiblingByName(input.name, current.parentId, projectId)
      if (sibling && sibling.id !== nodeId) throw new Error('NODE_NAME_TAKEN')
    }

    const relTargetId = input.relationTargetId
    if (relTargetId) {
      const target = await nodesRepository.findById(relTargetId, projectId)
      if (!target) throw new Error('RELATION_TARGET_NOT_FOUND')
      if (target.type !== 'container') throw new Error('RELATION_TARGET_MUST_BE_CONTAINER')
    }

    const nextType     = input.fieldType ?? current.fieldType
    const nextConfig   = 'config' in input ? input.config : current.config
    const wasPassword  = isPasswordField(current.fieldType, current.config)
    const willPassword = isPasswordField(nextType, nextConfig)

    let defaultPatch: { defaultValue?: string | null } = {}
    if ('defaultValue' in input) {
      defaultPatch = { defaultValue: (await resolveDefaultValue(nextType, nextConfig, input.defaultValue)) ?? null }
    } else if (willPassword && !wasPassword && typeof current.defaultValue === 'string') {
      defaultPatch = { defaultValue: await hashPasswordValue(current.defaultValue) }
    }

    const updated = await nodesRepository.updateFieldMeta(nodeId, projectId, {
      name:       input.name,
      fieldType:  input.fieldType,
      isRequired: input.isRequired,
      // Only touch these when the caller actually sent them - an object
      // literal with `defaultValue: input.defaultValue` always carries the
      // key (even as undefined), which nodesRepository.updateFieldMeta reads
      // via `'defaultValue' in patch` and would silently null out a value
      // the caller never meant to change on a partial update.
      ...defaultPatch,
      ...('config' in input ? { config: input.config } : {}),
      ...('relationTargetId' in input ? { relationTargetId: input.relationTargetId } : {}),
    })

    if (willPassword && !wasPassword && current.parentId) {
      await hashExistingRecords(current.parentId, current.name)
    }

    return updated
  },

  async forceChangeFieldType(nodeId: string, input: UpdateFieldMetaInput, projectId: string): Promise<FieldNode> {
    const current = await nodesRepository.findById(nodeId, projectId)
    if (!current || current.type !== 'field') throw new Error('FIELD_NOT_FOUND')

    if (input.name && input.name !== current.name) {
      const sibling = await nodesRepository.findSiblingByName(input.name, current.parentId, projectId)
      if (sibling && sibling.id !== nodeId) throw new Error('NODE_NAME_TAKEN')
    }

    if (current.parentId) {
      await recordsRepository.clearFieldData(current.parentId, current.name)
    }

    return nodesRepository.updateFieldMeta(nodeId, projectId, {
      name:             input.name,
      fieldType:        input.fieldType,
      isRequired:       input.isRequired,
      defaultValue:     (await resolveDefaultValue(input.fieldType ?? current.fieldType, input.config, input.defaultValue)) ?? null,
      config:           input.config ?? null,
      relationTargetId: input.relationTargetId,
    })
  },

  // ── Delete ──────────────────────────────────────────────────────────────────

  async delete(id: string, projectId: string, confirmed = false): Promise<DeleteResult> {
    const node = await nodesRepository.findById(id, projectId)
    if (!node) throw new Error('NODE_NOT_FOUND')

    if (!confirmed) {
      if (node.type === 'container') {
        const [childCount, connectionCount] = await Promise.all([
          nodesRepository.countChildren(id, projectId),
          connectionsRepository.countByNodeId(id),
        ])
        if (childCount > 0)      throw new Error(`NODE_HAS_CHILDREN:${childCount}`)
        if (connectionCount > 0) throw new Error(`NODE_HAS_CONNECTIONS:${connectionCount}`)
      }
    }

    // Cascade-deleting this node's subtree (or the node itself, for a field)
    // sets media.nodeId/media.recordId to NULL (no cascade there by design —
    // losing a node/record must never silently delete someone's uploaded
    // file's DB row). Purge those files from storage BEFORE the delete, or
    // they become permanently unreachable orphans.
    const descendantIds = node.type === 'container'
      ? await nodesRepository.findDescendantIds(id, projectId)
      : []
    const subtreeIds = [id, ...descendantIds] // container: itself + all nested decks/cards; field: just itself
    const recordIds  = node.type === 'container' ? await recordsRepository.findIdsByNodeIds(subtreeIds) : []

    const mediaToPurge = await mediaRepository.findByNodeOrRecordIds(subtreeIds, recordIds, projectId)
    const purge = mediaToPurge.length > 0
      ? await mediaRepository.purgeMany(mediaToPurge.map((m) => m.id), projectId)
      : { deleted: 0, failed: 0 }

    await nodesRepository.delete(id, projectId)

    return { mediaPurged: purge.deleted, mediaFailed: purge.failed }
  },

}
