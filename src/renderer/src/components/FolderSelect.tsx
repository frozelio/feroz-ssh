import type { Folder } from '@shared/connections'
import { folderOptions } from '../connection-form'

interface FolderSelectProps {
  folders: Folder[]
  value: string
  onChange(id: string): void
  /** Pasta que nao pode ser destino (ela mesma e as filhas). */
  excludeId?: string
}

export function FolderSelect({ folders, value, onChange, excludeId }: FolderSelectProps) {
  return (
    <label className="field folder">
      <span>Pasta</span>
      <select name="folder" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">(sem pasta)</option>
        {folderOptions(folders, excludeId).map((f) => (
          <option key={f.id} value={f.id}>
            {'\u00a0\u00a0'.repeat(f.depth) + f.name}
          </option>
        ))}
      </select>
    </label>
  )
}
