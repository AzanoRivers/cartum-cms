import { hashPassword } from '@/lib/services/auth.service'
import type { FieldNode } from '@/types/nodes'
import type { RecordValue } from '@/types/records'

/**
 * Cartas de texto marcadas como contraseña (`config.password`).
 *
 * El valor se guarda SIEMPRE como hash bcrypt (mismo costo que las cuentas del
 * CMS) y la API lo devuelve tal cual: nunca existe en claro después de guardar.
 * Un consumidor valida con `bcrypt.compare(plano, hashGuardado)`.
 */
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/

export function isPasswordHash(value: unknown): value is string {
  return typeof value === 'string' && BCRYPT_HASH.test(value)
}

export function isPasswordField(fieldType: string, config: unknown): boolean {
  return (
    fieldType === 'text' &&
    typeof config === 'object' &&
    config !== null &&
    (config as { password?: unknown }).password === true
  )
}

/** Cifra un valor en claro. Vacío o ya cifrado se devuelve sin cambios. */
export async function hashPasswordValue(value: string): Promise<string> {
  if (value === '' || isPasswordHash(value)) return value
  return hashPassword(value)
}

/** Cifra las cartas contraseña de un payload de record. Las demás no se tocan. */
export async function hashPasswordFields(
  fields: FieldNode[],
  data:   Record<string, RecordValue>,
): Promise<Record<string, RecordValue>> {
  const next = { ...data }
  for (const field of fields) {
    if (!isPasswordField(field.fieldType, field.config)) continue
    const value = next[field.name]
    if (typeof value === 'string') next[field.name] = await hashPasswordValue(value)
  }
  return next
}
