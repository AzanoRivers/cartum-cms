'use client'

import { useState, useTransition, useEffect, useRef } from 'react'
import { toast } from '@/lib/toast'
import { CheckCircle2, AlertTriangle, Eye, EyeOff } from 'lucide-react'
import { VHSTransition } from '@/components/ui/transitions/VHSTransition'
import { Button } from '@/components/ui/atoms/Button'
import { Input, charCounterClass } from '@/components/ui/atoms/Input'
import { isPasswordHash } from '@/lib/utils/password'
import { Icon } from '@/components/ui/atoms/Icon'
import { FieldTypePicker } from '@/components/ui/molecules/FieldTypePicker'
import { FieldAccordionSection } from '@/components/ui/molecules/FieldAccordionSection'
import { FieldMediaContent } from '@/components/ui/molecules/FieldMediaContent'
import { FieldGalleryContent } from '@/components/ui/molecules/FieldGalleryContent'
import { RichTextEditor } from '@/components/ui/molecules/RichTextEditor'
import { useUIStore } from '@/lib/stores/uiStore'
import { useNodeBoardStore } from '@/lib/stores/nodeBoardStore'
import { updateFieldMeta, forceChangeFieldType, getContainerNodes } from '@/lib/actions/nodes.actions'
import type {
  ContainerNode,
  FieldNode,
  FieldType,
  NumberFieldConfig,
  TextFieldConfig,
  BooleanFieldConfig,
  RelationFieldConfig,
  ImageFieldConfig,
  VideoFieldConfig,
  GalleryFieldConfig,
  GalleryItem,
} from '@/types/nodes'

export type FieldEditPanelProps = {
  isStorageConfigured: boolean
  asSheet?: boolean
}

// ── Sync store reads for lazy useState initializers ───────────────────────────

function _getOpenFieldNode(): FieldNode | null {
  const { editingFieldId } = useUIStore.getState()
  if (!editingFieldId) return null
  const { nodes } = useNodeBoardStore.getState()
  return (nodes.find((n) => n.id === editingFieldId && n.type === 'field') as FieldNode | undefined) ?? null
}

// ── Toggle helper ─────────────────────────────────────────────────────────────

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 cursor-pointer group"
    >
      <span
        className={[
          'relative inline-flex h-5 w-9 rounded-full transition-colors',
          checked ? 'bg-primary' : 'bg-surface-2 border border-border',
        ].join(' ')}
      >
        <span
          className={[
            'absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-text transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0',
          ].join(' ')}
        />
      </span>
      <span className="font-mono text-xs text-muted group-hover:text-text transition-colors">
        {label}
      </span>
    </button>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export function FieldEditPanel({ isStorageConfigured, asSheet = false }: FieldEditPanelProps) {
  const editingFieldId = useUIStore((s) => s.editingFieldId)
  const closeFieldEdit  = useUIStore((s) => s.closeFieldEdit)
  const nodes           = useNodeBoardStore((s) => s.nodes)
  const setNodes        = useNodeBoardStore((s) => s.setNodes)
  const d               = useUIStore((s) => s.cmsDict)

  const field = nodes.find((n) => n.id === editingFieldId && n.type === 'field') as
    | FieldNode
    | undefined

  // ── Form state ───────────────────────────────────────────────────────────────
  const [name, setName]           = useState('')
  const [isRequired, setRequired] = useState(false)
  const [fieldType, setFieldType] = useState<FieldType>('text')

  // type-specific config — lazy initializers read store synchronously to avoid wrong first render
  const [multiline, setMultiline] = useState(() => {
    const f = _getOpenFieldNode()
    if (f?.fieldType !== 'text') return false
    return ((f.config ?? {}) as TextFieldConfig).multiline ?? false
  })
  // Contraseña: el hash guardado nunca se muestra. Se edita escribiendo una nueva.
  const [passwordDirty, setPasswordDirty] = useState(false)
  const [showPassword, setShowPassword]   = useState(false)
  const [password, setPassword] = useState(() => {
    const f = _getOpenFieldNode()
    if (f?.fieldType !== 'text') return false
    return ((f.config ?? {}) as TextFieldConfig).password ?? false
  })
  const [maxLength, setMaxLength] = useState(() => {
    const f = _getOpenFieldNode()
    if (f?.fieldType !== 'text') return ''
    const c = (f.config ?? {}) as TextFieldConfig
    return c.maxLength != null ? String(c.maxLength) : ''
  })
  const [numSubtype, setNumSubtype]         = useState<'integer' | 'float'>('integer')
  const [numValueMode, setNumValueMode]     = useState<'fixed' | 'range'>('fixed')
  const [numFixedValue, setNumFixedValue]   = useState('')
  const [numMin, setNumMin]                 = useState('')
  const [numMax, setNumMax]                 = useState('')
  const [boolDefault, setBoolDefault]   = useState(false)
  const [trueLabel, setTrueLabel]       = useState('')
  const [falseLabel, setFalseLabel]     = useState('')
  const [relTarget, setRelTarget]       = useState('')
  const [relationType, setRelationType] = useState<'1:1' | '1:n' | 'n:m'>('1:n')
  const [textDefaultValue, setTextDefaultValue] = useState(() => {
    const f = _getOpenFieldNode()
    if (f?.fieldType !== 'text') return ''
    return f.defaultValue ?? ''
  })
  const [defaultUrl,     setDefaultUrl]     = useState<string | null>(null)
  const [defaultMediaId, setDefaultMediaId] = useState<string | null>(null)
  const [galleryItems,    setGalleryItems]    = useState<GalleryItem[]>([])
  const [galleryMaxItems, setGalleryMaxItems] = useState('')

  // Exclusive accordion: only one section open at a time (resolved in useEffect based on field type)
  const [openSection, setOpenSection] = useState<'content' | 'type' | null>(null)

  const [allContainers, setAllContainers] = useState<ContainerNode[]>([])
  const [errors, setErrors]               = useState<Record<string, string>>({})
  const [pending, startTransition]        = useTransition()

  const [pendingNewType, setPendingNewType] = useState<FieldType | null>(null)

  // ── Native wheel event: stop propagation to canvas ─────────────────────────
  const panelRef        = useRef<HTMLDivElement>(null)
  const overlayDownRef  = useRef(false)
  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    const stop = (e: WheelEvent) => e.stopPropagation()
    el.addEventListener('wheel', stop)
    return () => el.removeEventListener('wheel', stop)
  }, [])

  // ── Pre-fill form when field changes ─────────────────────────────────────────
  useEffect(() => {
    if (!field) return
    setName(field.name)
    setRequired(field.isRequired)
    setFieldType(field.fieldType)
    setErrors({})

    // Open "content" for fields with inline-editable content (text, number, image, video)
    const hasInlineContent = field.fieldType === 'text' || field.fieldType === 'number' || field.fieldType === 'boolean' || field.fieldType === 'image' || field.fieldType === 'video' || field.fieldType === 'gallery'
    setOpenSection(hasInlineContent ? 'content' : 'type')

    const cfg = field.config ?? {}

    if (field.fieldType === 'text') {
      const c = cfg as TextFieldConfig
      setMultiline(c.multiline ?? false)
      setPassword(c.password ?? false)
      setPasswordDirty(false)
      setShowPassword(false)
      setMaxLength(c.maxLength != null ? String(c.maxLength) : '')
      setTextDefaultValue(field.defaultValue ?? '')
    } else if (field.fieldType === 'number') {
      const c = cfg as NumberFieldConfig
      setNumSubtype(c.subtype ?? 'integer')
      setNumValueMode(c.valueMode ?? 'fixed')
      setNumFixedValue(c.fixedValue != null ? String(c.fixedValue) : '')
      setNumMin(c.min != null ? String(c.min) : '')
      setNumMax(c.max != null ? String(c.max) : '')
    } else if (field.fieldType === 'boolean') {
      const c = cfg as BooleanFieldConfig
      setBoolDefault(c.defaultValue ?? false)
      setTrueLabel(c.trueLabel ?? '')
      setFalseLabel(c.falseLabel ?? '')
    } else if (field.fieldType === 'relation') {
      const c = cfg as RelationFieldConfig
      setRelTarget(c.relationTargetId ?? field.relationTargetId ?? '')
      setRelationType(c.relationType ?? '1:n')
    } else if (field.fieldType === 'image') {
      const c = cfg as ImageFieldConfig
      setDefaultUrl(c.defaultUrl ?? null)
      setDefaultMediaId(c.defaultMediaId ?? null)
    } else if (field.fieldType === 'video') {
      const c = cfg as VideoFieldConfig
      setDefaultUrl(c.defaultUrl ?? null)
      setDefaultMediaId(c.defaultMediaId ?? null)
    } else if (field.fieldType === 'gallery') {
      const c = cfg as GalleryFieldConfig
      setGalleryItems(c.items ?? [])
      setGalleryMaxItems(c.maxItems != null ? String(c.maxItems) : '')
    }
  }, [field?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load containers for relation dropdown ─────────────────────────────────────
  useEffect(() => {
    if (!editingFieldId) return
    getContainerNodes().then((res) => {
      if (res.success) setAllContainers(res.data)
    })
  }, [editingFieldId])

  if (!editingFieldId || !field) return null

  // ── Validation ────────────────────────────────────────────────────────────────
  function validate(): boolean {
    if (!field) return false
    const errs: Record<string, string> = {}
    const trimmed = name.trim()

    if (!trimmed) {
      errs.name = d?.fieldEdit.errors.nameRequired ?? 'Name is required.'
    } else if (!/^[a-zA-Z0-9 _-]+$/.test(trimmed)) {
      errs.name = d?.fieldEdit.errors.nameInvalid ?? 'Name contains invalid characters.'
    } else {
      const taken = nodes.some(
        (n) => n.name.toLowerCase() === trimmed.toLowerCase() &&
               n.parentId === field.parentId &&
               n.id !== field.id,
      )
      if (taken) errs.name = d?.fieldEdit.errors.nameTaken ?? 'A node with this name already exists here.'
    }

    if (fieldType === 'number' && numValueMode === 'range') {
      const minVal = numMin !== '' ? Number(numMin) : null
      const maxVal = numMax !== '' ? Number(numMax) : null
      if (minVal !== null && maxVal !== null && minVal > maxVal) {
        errs.numRange = d?.fieldEdit.number.rangeError ?? 'Min must be less than or equal to Max.'
      }
    }

    if (fieldType === 'relation' && !relTarget) {
      errs.relTarget = d?.fieldEdit.errors.relTargetRequired ?? 'Please select a relation target.'
    }

    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  // ── Build config payload ──────────────────────────────────────────────────────
  function buildConfig() {
    if (fieldType === 'text') {
      return {
        multiline: password ? false : multiline,
        ...(maxLength !== '' ? { maxLength: Number(maxLength) } : {}),
        ...(password ? { password: true } : {}),
      } satisfies TextFieldConfig
    }
    if (fieldType === 'number') {
      return {
        subtype:   numSubtype,
        valueMode: numValueMode,
        ...(numValueMode === 'fixed' && numFixedValue !== '' ? { fixedValue: Number(numFixedValue) } : { fixedValue: null }),
        ...(numValueMode === 'range' && numMin !== '' ? { min: Number(numMin) } : {}),
        ...(numValueMode === 'range' && numMax !== '' ? { max: Number(numMax) } : {}),
      } satisfies NumberFieldConfig
    }
    if (fieldType === 'boolean') {
      return {
        defaultValue: boolDefault,
        ...(trueLabel  ? { trueLabel }  : {}),
        ...(falseLabel ? { falseLabel } : {}),
      } satisfies BooleanFieldConfig
    }
    if (fieldType === 'relation') {
      return {
        relationTargetId: relTarget,
        relationType,
      } satisfies RelationFieldConfig
    }
    if (fieldType === 'image') {
      return {
        defaultUrl:     defaultUrl ?? null,
        defaultMediaId: defaultMediaId ?? null,
      } satisfies ImageFieldConfig
    }
    if (fieldType === 'video') {
      return {
        defaultUrl:     defaultUrl ?? null,
        defaultMediaId: defaultMediaId ?? null,
      } satisfies VideoFieldConfig
    }
    if (fieldType === 'gallery') {
      return {
        items: galleryItems,
        ...(galleryMaxItems !== '' ? { maxItems: Number(galleryMaxItems) } : {}),
      } satisfies GalleryFieldConfig
    }
    return {}
  }

  // ── Submit ────────────────────────────────────────────────────────────────────
  function handleSubmit() {
    if (!field) return
    if (!validate()) return

    const config           = buildConfig()
    const relationTargetId = fieldType === 'relation' ? relTarget || null : null
    const typeChanged      = fieldType !== field.fieldType

    startTransition(async () => {
      // Type changed: use forced action that clears records data first
      if (typeChanged) {
        const result = await forceChangeFieldType({
          nodeId:           field.id,
          name:             name.trim(),
          isRequired,
          fieldType,
          defaultValue:     fieldType === 'text' ? (textDefaultValue.trim() || null) : null,
          config,
          relationTargetId,
        })

        if (!result.success) {
          const msg = result.error
          if (msg === 'NODE_NAME_TAKEN') {
            setErrors({ name: d?.fieldEdit.errors.nameTaken ?? 'A node with this name already exists here.' })
          } else {
            setErrors({ global: msg ?? (d?.fieldEdit.errors.unknown ?? 'Unknown error.') })
          }
          return
        }

        const updated = result.data
        setNodes(nodes.map((n) => (n.id === updated.id ? updated : n)))
        toast.success(d?.fieldEdit.saved ?? 'Data saved successfully.')
        closeFieldEdit()
        return
      }

      const result = await updateFieldMeta({
        nodeId:       field.id,
        name:         name.trim(),
        isRequired,
        fieldType,
        defaultValue: fieldType === 'text' ? (textDefaultValue.trim() || null) : undefined,
        config,
        relationTargetId,
      })

      if (!result.success) {
        const msg = result.error
        if (msg === 'NODE_NAME_TAKEN') {
          setErrors({ name: d?.fieldEdit.errors.nameTaken ?? 'A node with this name already exists here.' })
        } else {
          setErrors({ global: msg ?? (d?.fieldEdit.errors.unknown ?? 'Unknown error.') })
        }
        return
      }

      const updated = result.data
      setNodes(nodes.map((n) => (n.id === updated.id ? updated : n)))
      toast.success(d?.fieldEdit.saved ?? 'Data saved successfully.')
      closeFieldEdit()
    })
  }

  // ── Type-specific config section ──────────────────────────────────────────────
  const hasStoredHash = !passwordDirty && isPasswordHash(textDefaultValue)

  function renderTypeConfig() {
    if (fieldType === 'text') {
      return (
        <div className="flex flex-col gap-3">
          {!password && (
            <Toggle checked={multiline} onChange={setMultiline} label={d?.fieldEdit.text.multiline ?? 'Multiline (textarea)'} />
          )}
          <Toggle
            checked={password}
            onChange={(next) => {
              setPassword(next)
              if (next) setMultiline(false)
              // Un hash no sirve como texto normal: al desactivar se descarta.
              if (!next && !passwordDirty && isPasswordHash(textDefaultValue)) setTextDefaultValue('')
            }}
            label={d?.fieldEdit.text.password ?? 'Password (stored encrypted)'}
          />
          {password && (
            <p className="font-mono text-[11px] leading-relaxed text-muted">
              {d?.fieldEdit.text.passwordHint ?? 'The value is saved as a bcrypt hash and the API always returns it encrypted.'}
            </p>
          )}
          <Input
            label={d?.fieldEdit.text.maxLength ?? 'Max length (optional)'}
            type="number"
            min={1}
            size="sm"
            placeholder={d?.fieldEdit.text.maxLengthPlaceholder ?? 'e.g. 255'}
            value={maxLength}
            onChange={(e) => setMaxLength(e.target.value)}
          />
        </div>
      )
    }

    if (fieldType === 'image' || fieldType === 'video') {
      const isImg = fieldType === 'image'
      return (
        <div className="flex flex-col gap-3">
          {/* Storage status */}
          {isStorageConfigured ? (
            <div className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2.5">
              <CheckCircle2 size={14} className="text-success mt-0.5 shrink-0" />
              <p className="font-mono text-xs text-success leading-relaxed">
                {isImg
                  ? (d?.fieldEdit.storage.configuredImages ?? 'Storage configured. Images will be uploaded and optimized automatically in records.')
                  : (d?.fieldEdit.storage.configuredVideos ?? 'Storage configured. Videos will be uploaded and optimized automatically in records.')}
              </p>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2.5">
              <AlertTriangle size={14} className="text-warning mt-0.5 shrink-0" />
              <p className="font-mono text-xs text-warning leading-relaxed">
                {isImg
                  ? (d?.fieldEdit.storage.notConfiguredImages ?? 'Storage is not configured. Images can be added in Settings → Storage.')
                  : (d?.fieldEdit.storage.notConfiguredVideos ?? 'Storage is not configured. Videos can be added in Settings → Storage.')}
              </p>
            </div>
          )}
          {/* Accepted formats */}
          <p className="font-mono text-xs text-muted">
            {isImg
              ? (d?.fieldEdit.storage.imageFormats ?? 'Accepted formats: WebP, JPEG (auto-optimized)')
              : (d?.fieldEdit.storage.videoFormats ?? 'Accepted formats: MP4, WebM (auto-optimized)')}
          </p>
        </div>
      )
    }

    if (fieldType === 'relation') {
      const parentId = field?.parentId ?? null
      const validContainers = allContainers.filter(
        (c) => c.id !== parentId,
      )
      return (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label className="font-mono text-xs text-muted" htmlFor="rel-target">
              {d?.fieldEdit.relation.targetLabel ?? 'Target container'}
            </label>
            <select
              id="rel-target"
              value={relTarget}
              onChange={(e) => setRelTarget(e.target.value)}
              className="h-9 rounded-md border border-border bg-surface-2 px-3 font-mono text-xs text-text outline-none focus:border-primary transition-colors cursor-pointer"
            >
              <option value="">{d?.fieldEdit.relation.targetPlaceholder ?? 'Select a container'}</option>
              {validContainers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {errors.relTarget && (
              <p className="text-xs text-danger">{errors.relTarget}</p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <span className="font-mono text-xs text-muted">{d?.fieldEdit.relation.relationType ?? 'Relation type'}</span>
            <div className="flex gap-2">
              {(['1:1', '1:n', 'n:m'] as const).map((rt) => (
                <button
                  key={rt}
                  type="button"
                  onClick={() => setRelationType(rt)}
                  className={[
                    'flex-1 rounded-md border py-1.5 font-mono text-xs transition-all cursor-pointer',
                    relationType === rt
                      ? 'border-primary bg-surface text-primary'
                      : 'border-border bg-surface-2 text-muted hover:border-primary',
                  ].join(' ')}
                >
                  {rt}
                </button>
              ))}
            </div>
          </div>
          {relTarget && (
            <p className="font-mono text-xs text-accent">
              → {allContainers.find((c) => c.id === relTarget)?.name ?? relTarget}
            </p>
          )}
        </div>
      )
    }

    if (fieldType === 'gallery') {
      return (
        <div className="flex flex-col gap-3">
          <Input
            label={d?.fieldEdit.gallery.maxItems ?? 'Max images (optional)'}
            type="number"
            min={1}
            size="sm"
            placeholder={d?.fieldEdit.gallery.maxItemsPlaceholder ?? 'e.g. 10'}
            value={galleryMaxItems}
            onChange={(e) => setGalleryMaxItems(e.target.value)}
          />
        </div>
      )
    }

    return null
  }

  const mediaLabels = {
    noImage:       d?.fieldEdit.mediaContent.noImage       ?? 'No default image',
    noVideo:       d?.fieldEdit.mediaContent.noVideo       ?? 'No default video',
    dragOrSelect:  d?.fieldEdit.mediaContent.dragOrSelect  ?? 'Drag here or choose an option',
    dropHere:      d?.fieldEdit.mediaContent.dropHere      ?? 'Drop here',
    selectFromLib: d?.fieldEdit.mediaContent.selectFromLib ?? 'From library',
    uploadNew:     d?.fieldEdit.mediaContent.uploadNew     ?? 'Upload file',
    changeMedia:   d?.fieldEdit.mediaContent.changeMedia   ?? 'Change',
    removeMedia:   d?.fieldEdit.mediaContent.removeMedia   ?? 'Remove',
    confirmRemove: d?.fieldEdit.mediaContent.confirmRemove ?? 'Confirm?',
    otherTypesMsg: d?.fieldEdit.mediaContent.otherTypesMsg ?? 'This field\'s content is edited in the node\'s records.',
    uploading:     d?.fieldEdit.mediaContent.uploading     ?? 'Uploading…',
    optimizing:    d?.fieldEdit.mediaContent.optimizing    ?? 'Optimizing…',
    uploadError:   d?.fieldEdit.mediaContent.uploadError   ?? 'Upload failed.',
    fromUrl:       d?.fieldEdit.mediaContent.fromUrl       ?? 'From URL',
    urlPlaceholder: d?.fieldEdit.mediaContent.urlPlaceholder ?? 'https://…',
  }

  const innerContent = (
    <div className="flex flex-col">
      {/* Header — only shown in sheet (bottom drawer) mode */}
      {asSheet && (
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="font-mono text-sm text-text">{d?.fieldEdit.title ?? 'Edit field'}</span>
          <button
            onClick={closeFieldEdit}
            className="text-muted hover:text-text transition-colors cursor-pointer"
            aria-label="Close"
          >
            <Icon name="X" size="sm" />
          </button>
        </div>
      )}

      {/* ── Sección 2: Contenido (abierta por defecto) ──────────────────────── */}
      <FieldAccordionSection
        title={d?.fieldEdit.accordion.contentSection ?? 'Content'}
        open={openSection === 'content'}
        onToggle={() => setOpenSection((s) => (s === 'content' ? null : 'content'))}
      >
        {fieldType === 'text' ? (
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-xs text-muted">
              {d?.fieldEdit.text.defaultValueLabel ?? 'Default value (optional)'}
            </span>
            {password ? (
              <Input
                type={showPassword ? 'text' : 'password'}
                size="sm"
                autoComplete="new-password"
                placeholder={
                  hasStoredHash
                    ? (d?.fieldEdit.text.passwordStored ?? 'Saved and encrypted. Type to change it.')
                    : (d?.fieldEdit.text.passwordPlaceholder ?? 'Enter the password…')
                }
                value={hasStoredHash ? '' : textDefaultValue}
                onChange={(e) => {
                  setPasswordDirty(true)
                  setTextDefaultValue(e.target.value)
                }}
                suffix={
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="flex cursor-pointer items-center text-muted transition-colors hover:text-text"
                    aria-label={showPassword
                      ? (d?.fieldEdit.text.passwordHide ?? 'Hide password')
                      : (d?.fieldEdit.text.passwordShow ?? 'Show password')}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                }
              />
            ) : multiline ? (
              <RichTextEditor
                value={textDefaultValue}
                onChange={setTextDefaultValue}
                maxLength={maxLength !== '' ? Number(maxLength) : undefined}
                placeholder={d?.fieldEdit.text.defaultValuePlaceholder ?? 'Enter default text…'}
                labels={{
                  bold:          d?.fieldEdit.text.richTextBold           ?? 'Bold',
                  boldTip:       d?.fieldEdit.text.richTextBoldTip        ?? 'Make selected text bold',
                  italic:        d?.fieldEdit.text.richTextItalic         ?? 'Italic',
                  italicTip:     d?.fieldEdit.text.richTextItalicTip      ?? 'Make selected text italic',
                  title:         d?.fieldEdit.text.richTextTitle          ?? 'Title',
                  titleTip:      d?.fieldEdit.text.richTextTitleTip       ?? 'Format selected line as a heading',
                  alignLeft:     d?.fieldEdit.text.richTextAlignLeft      ?? 'Left',
                  alignCenter:   d?.fieldEdit.text.richTextAlignCenter    ?? 'Center',
                  alignRight:    d?.fieldEdit.text.richTextAlignRight     ?? 'Right',
                  color:         d?.fieldEdit.text.richTextColor          ?? 'Color',
                  colorTip:      d?.fieldEdit.text.richTextColorTip       ?? 'Apply color to selected text',
                  link:          d?.fieldEdit.text.richTextLink           ?? 'Link',
                  linkTip:       d?.fieldEdit.text.richTextLinkTip        ?? 'Insert a hyperlink',
                  linkTextLabel: d?.fieldEdit.text.richTextLinkTextLabel  ?? 'Text',
                  linkUrlLabel:  d?.fieldEdit.text.richTextLinkUrlLabel   ?? 'URL',
                  linkInsert:    d?.fieldEdit.text.richTextLinkInsert     ?? 'Insert',
                  linkCancel:    d?.fieldEdit.text.richTextLinkCancel     ?? 'Cancel',
                  html:          d?.fieldEdit.text.richTextHtml           ?? 'HTML',
                  htmlTip:       d?.fieldEdit.text.richTextHtmlTip        ?? 'Insert raw HTML code',
                  htmlCodeLabel: d?.fieldEdit.text.richTextHtmlCodeLabel  ?? 'HTML code',
                  htmlInsert:    d?.fieldEdit.text.richTextHtmlInsert     ?? 'Insert',
                  htmlCancel:    d?.fieldEdit.text.richTextHtmlCancel     ?? 'Cancel',
                  clear:         d?.fieldEdit.text.richTextClear          ?? 'Clear',
                  clearTip:      d?.fieldEdit.text.richTextClearTip       ?? 'Remove all formatting',
                }}
              />
            ) : (() => {
              const effectiveMax = maxLength !== '' ? Number(maxLength) : 1500
              const atLimit = textDefaultValue.length >= effectiveMax
              return (
                <>
                  <textarea
                    className={[
                      'w-full rounded-md border bg-surface-2 px-3 py-2 font-mono text-xs text-text placeholder:text-muted outline-none focus:border-primary transition-colors resize-y min-h-32',
                      atLimit ? 'border-danger/40' : 'border-border',
                    ].join(' ')}
                    rows={8}
                    placeholder={d?.fieldEdit.text.defaultValuePlaceholder ?? 'Enter default text…'}
                    value={textDefaultValue}
                    onChange={(e) => setTextDefaultValue(e.target.value)}
                    maxLength={effectiveMax}
                  />
                  <div className="flex justify-end">
                    <span className={`font-mono text-[10px] tabular-nums ${charCounterClass(textDefaultValue.length, effectiveMax)}`}>
                      {textDefaultValue.length}/{effectiveMax}
                    </span>
                  </div>
                </>
              )
            })()}
          </div>
        ) : fieldType === 'number' ? (
          <div className="flex flex-col gap-3">
            {/* Subtype */}
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs text-muted">{d?.fieldEdit.number.subtype ?? 'Subtype'}</span>
              <div className="flex gap-2">
                {(['integer', 'float'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setNumSubtype(s)}
                    className={[
                      'flex-1 rounded-md border py-1.5 font-mono text-xs transition-all cursor-pointer',
                      numSubtype === s
                        ? 'border-primary bg-surface text-primary'
                        : 'border-border bg-surface-2 text-muted hover:border-primary',
                    ].join(' ')}
                  >
                    {s === 'integer' ? (d?.fieldEdit.number.subtypeInt ?? s) : (d?.fieldEdit.number.subtypeFloat ?? s)}
                  </button>
                ))}
              </div>
            </div>
            {/* Value mode */}
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs text-muted">{d?.fieldEdit.number.valueModeLabel ?? 'Value type'}</span>
              <div className="flex gap-2">
                {(['fixed', 'range'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setNumValueMode(m)}
                    className={[
                      'flex-1 rounded-md border py-1.5 font-mono text-xs transition-all cursor-pointer',
                      numValueMode === m
                        ? 'border-primary bg-surface text-primary'
                        : 'border-border bg-surface-2 text-muted hover:border-primary',
                    ].join(' ')}
                  >
                    {m === 'fixed' ? (d?.fieldEdit.number.valueModeFixed ?? 'Fixed') : (d?.fieldEdit.number.valueModeRange ?? 'Range')}
                  </button>
                ))}
              </div>
            </div>
            {/* Value input(s) */}
            {numValueMode === 'fixed' ? (
              <Input
                label={d?.fieldEdit.number.fixedValue ?? 'Value'}
                type="number"
                size="sm"
                placeholder={d?.fieldEdit.number.fixedValuePlaceholder ?? 'e.g. 42'}
                value={numFixedValue}
                onChange={(e) => setNumFixedValue(e.target.value)}
              />
            ) : (
              <>
                <div className="flex gap-2">
                  <Input
                    label={d?.fieldEdit.number.min ?? 'Min'}
                    type="number"
                    size="sm"
                    placeholder={d?.fieldEdit.number.minPlaceholder ?? ''}
                    value={numMin}
                    onChange={(e) => setNumMin(e.target.value)}
                  />
                  <Input
                    label={d?.fieldEdit.number.max ?? 'Max'}
                    type="number"
                    size="sm"
                    placeholder={d?.fieldEdit.number.maxPlaceholder ?? ''}
                    value={numMax}
                    onChange={(e) => setNumMax(e.target.value)}
                  />
                </div>
                {errors.numRange && (
                  <p className="text-xs text-danger">{errors.numRange}</p>
                )}
              </>
            )}
          </div>
        ) : fieldType === 'boolean' ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs text-muted">{d?.fieldEdit.boolean.defaultValue ?? 'Default value'}</span>
              <div className="flex gap-2">
                {([true, false] as const).map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    onClick={() => setBoolDefault(v)}
                    className={[
                      'flex-1 rounded-md border py-1.5 font-mono text-xs transition-all cursor-pointer',
                      boolDefault === v
                        ? 'border-primary bg-surface text-primary'
                        : 'border-border bg-surface-2 text-muted hover:border-primary',
                    ].join(' ')}
                  >
                    {v ? 'true' : 'false'}
                  </button>
                ))}
              </div>
            </div>
            <Input
              label={d?.fieldEdit.boolean.trueLabel ?? 'True label (optional)'}
              size="sm"
              placeholder={d?.fieldEdit.boolean.truePlaceholder ?? 'e.g. Active'}
              value={trueLabel}
              onChange={(e) => setTrueLabel(e.target.value)}
            />
            <Input
              label={d?.fieldEdit.boolean.falseLabel ?? 'False label (optional)'}
              size="sm"
              placeholder={d?.fieldEdit.boolean.falsePlaceholder ?? 'e.g. Inactive'}
              value={falseLabel}
              onChange={(e) => setFalseLabel(e.target.value)}
            />
          </div>
        ) : fieldType === 'gallery' ? (
          <FieldGalleryContent
            nodeId={field?.parentId ?? undefined}
            items={galleryItems}
            maxItems={galleryMaxItems !== '' ? Number(galleryMaxItems) : undefined}
            onChange={async (newItems) => {
              setGalleryItems(newItems)
              if (!field) return
              const cfg: GalleryFieldConfig = {
                items: newItems,
                ...(galleryMaxItems !== '' ? { maxItems: Number(galleryMaxItems) } : {}),
              }
              const result = await updateFieldMeta({
                nodeId:    field.id,
                fieldType,
                config:    cfg,
              })
              if (result.success) {
                setNodes(nodes.map((n) => (n.id === result.data.id ? result.data : n)))
              }
            }}
            labels={{
              addImage:      d?.fieldEdit.galleryContent.addImage      ?? 'Add image',
              removeImage:   d?.fieldEdit.galleryContent.removeImage   ?? 'Remove',
              confirmRemove: d?.fieldEdit.galleryContent.confirmRemove ?? 'Confirm?',
              selectFromLib: d?.fieldEdit.galleryContent.selectFromLib ?? 'From library',
              uploadNew:     d?.fieldEdit.galleryContent.uploadNew     ?? 'Upload',
              empty:         d?.fieldEdit.galleryContent.empty         ?? 'No images yet.',
              maxReached:    d?.fieldEdit.galleryContent.maxReached    ?? 'Max images reached.',
              uploading:     d?.fieldEdit.galleryContent.uploading     ?? 'Uploading…',
              optimizing:    d?.fieldEdit.galleryContent.optimizing    ?? 'Optimizing…',
              uploadError:   d?.fieldEdit.galleryContent.uploadError   ?? 'Upload failed.',
              fromUrl:       d?.fieldEdit.galleryContent.fromUrl       ?? 'From URL',
              urlPlaceholder: d?.fieldEdit.galleryContent.urlPlaceholder ?? 'https://…',
              addAnotherUrl: d?.fieldEdit.galleryContent.addAnotherUrl ?? 'Add another link',
              addUrls:       d?.fieldEdit.galleryContent.addUrls       ?? 'Add',
            }}
          />
        ) : (
          <FieldMediaContent
            fieldType={fieldType}
            nodeId={field?.parentId ?? undefined}
            defaultUrl={defaultUrl}
            defaultMediaId={defaultMediaId}
            onChange={async (patch) => {
              const newUrl     = patch.defaultUrl     !== undefined ? (patch.defaultUrl     ?? null) : defaultUrl
              const newMediaId = patch.defaultMediaId !== undefined ? (patch.defaultMediaId ?? null) : defaultMediaId
              if (patch.defaultUrl     !== undefined) setDefaultUrl(newUrl)
              if (patch.defaultMediaId !== undefined) setDefaultMediaId(newMediaId)

              if (!field) return
              const result = await updateFieldMeta({
                nodeId:    field.id,
                fieldType,
                config: {
                  defaultUrl:     newUrl,
                  defaultMediaId: newMediaId,
                },
              })
              if (result.success) {
                setNodes(nodes.map((n) => (n.id === result.data.id ? result.data : n)))
              }
            }}
            labels={mediaLabels}
          />
        )}
      </FieldAccordionSection>

      {/* ── Sección 1: Tipo de campo (colapsada por defecto) ────────────────── */}
      <FieldAccordionSection
        title={d?.fieldEdit.accordion.typeSection ?? 'Field type'}
        open={openSection === 'type'}
        onToggle={() => setOpenSection((s) => (s === 'type' ? null : 'type'))}
      >
        <div className="flex flex-col gap-4">
          {/* Name */}
          <Input
            label={d?.fieldEdit.name ?? 'Name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            placeholder="field_name"
          />

          {/* Required toggle */}
          <Toggle
            checked={isRequired}
            onChange={setRequired}
            label={d?.fieldEdit.requiredToggle ?? 'Required field'}
          />

          {/* Field type picker */}
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-xs text-muted">{d?.fieldEdit.fieldType ?? 'Field type'}</span>
            <FieldTypePicker
              value={fieldType}
              onChange={(t) => {
                if (t === fieldType) return
                if (t !== field.fieldType) {
                  // Show warning before switching to a different type
                  setPendingNewType(t)
                } else {
                  // Reverting to original type — no warning needed
                  setFieldType(t)
                  setErrors((prev) => ({ ...prev, fieldType: '' }))
                }
              }}
            />
            {errors.fieldType && (
              <p className="text-xs text-danger">{errors.fieldType}</p>
            )}
          </div>

          {/* Type-specific config */}
          <div className="border-t border-border pt-3">
            {renderTypeConfig()}
          </div>

        </div>
      </FieldAccordionSection>

      {/* ── Actions — always visible, outside both accordion sections ────────── */}
      <div className="flex flex-col gap-2 px-4 py-3 border-t border-border">
        {errors.global && (
          <p className="text-xs text-danger">{errors.global}</p>
        )}
        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="flex-1"
            onClick={closeFieldEdit}
            disabled={pending}
          >
            {d?.fieldEdit.cancel ?? 'Cancel'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="flex-1"
            onClick={handleSubmit}
            disabled={pending}
          >
            {pending ? (d?.fieldEdit.saving ?? 'Saving…') : (d?.fieldEdit.save ?? 'Save')}
          </Button>
        </div>
      </div>
    </div>
  )

  const typeChangeConfirmModal = pendingNewType && (
    <>
      <div
        className="fixed inset-0 z-50"
        aria-hidden="true"
        onClick={() => setPendingNewType(null)}
      />
      <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
        <VHSTransition duration="fast">
          <div className="pointer-events-auto w-80 rounded-xl border border-danger/40 bg-surface shadow-2xl shadow-black/60 p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-sm text-text">
                {d?.fieldEdit.typeChangeConfirmTitle ?? 'Change attribute type'}
              </span>
              <span className="font-mono text-xs font-bold text-danger tracking-wide">
                {d?.fieldEdit.typeChangeConfirmBody ?? 'THE VALUE SAVED IN THIS CARD WILL BE LOST'}
              </span>
              <p className="font-mono text-[11px] text-muted leading-relaxed">
                {d?.fieldEdit.typeChangeConfirmSubtext ?? 'Changing the attribute type of the card will delete the current content.'}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="flex-1"
                onClick={() => setPendingNewType(null)}
              >
                {d?.fieldEdit.cancel ?? 'Cancel'}
              </Button>
              <Button
                variant="danger"
                size="sm"
                className="flex-1"
                onClick={() => {
                  setFieldType(pendingNewType)
                  setErrors((prev) => ({ ...prev, fieldType: '' }))
                  setPendingNewType(null)
                }}
              >
                {d?.fieldEdit.typeChangeConfirm ?? 'Change type'}
              </Button>
            </div>
          </div>
        </VHSTransition>
      </div>
    </>
  )

  if (asSheet) {
    return (
      <>
        <VHSTransition duration="fast">{innerContent}</VHSTransition>
        {typeChangeConfirmModal}
      </>
    )
  }

  return (
    <>
      <div
        className="absolute inset-0 z-40 flex items-center justify-center"
        role="dialog"
        aria-modal="true"
        aria-label={d?.fieldEdit.ariaLabel ?? 'Edit field'}
        onMouseDown={(e) => { overlayDownRef.current = e.target === e.currentTarget }}
        onMouseUp={(e) => { if (overlayDownRef.current && e.target === e.currentTarget) closeFieldEdit() }}
      >
        <VHSTransition duration="fast">
          <div
            ref={panelRef}
            className="w-85 sm:w-150 rounded-xl border border-border bg-surface shadow-2xl max-h-[calc(100vh-4rem)] overflow-y-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border px-4 py-3 sticky top-0 bg-surface z-10">
              <span className="font-mono text-sm text-text">{d?.fieldEdit.title ?? 'Edit field'}</span>
              <button
                onClick={closeFieldEdit}
                className="text-muted hover:text-text transition-colors cursor-pointer"
                aria-label="Close"
              >
                <Icon name="X" size="sm" />
              </button>
            </div>
            {innerContent}
          </div>
        </VHSTransition>
      </div>
      {typeChangeConfirmModal}
    </>
  )
}
