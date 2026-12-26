import type React from 'react'
import type { ClassificationType, ClassificationRule } from '../../models'

export interface ClassificationItem {
  name: string
  type: 'Application' | 'Website'
  category: ClassificationType
  icon: React.ElementType
  isStudy?: boolean
}

/**
 * Authoritative Classification Service Contract
 *
 * Invariants:
 * - Maps desktop application executables and website domains to productivity categories.
 * - Supports pattern-based ClassificationRules with soft deletion and synchronization.
 * - Supports independent Study designation that does not overwrite productivity category.
 */
export interface IClassificationService {
  initialize?(): Promise<void>

  // Classification Item Leaderboards & Categorization
  getItems(): ClassificationItem[]
  updateCategory(name: string, category: ClassificationType, effectiveTimestampMs?: number): void
  toggleStudyDesignation?(name: string, isStudy: boolean, effectiveTimestampMs?: number): void
  addItem(item: ClassificationItem): void
  deleteItem(name: string): void

  // Phase 6 Ambiguous Classification & Redaction Methods
  markAmbiguous?(name: string): void
  removeAmbiguous?(name: string): void
  getAmbiguousItems?(): ClassificationItem[]
  isAmbiguous?(name: string): boolean

  // Granular Classification Rules
  getRules?(): ClassificationRule[]
  addRule?(
    rule: Omit<ClassificationRule, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'deletedAt'>
  ): Promise<ClassificationRule>
  deleteRule?(id: string): Promise<void>
  restoreRule?(id: string): Promise<void>

  // Subscription
  subscribe(listener: () => void): () => void
}
