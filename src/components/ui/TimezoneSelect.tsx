import { useState, useRef, useEffect, useCallback, useId } from 'react'
import { ChevronDown, Check } from 'lucide-react'

export interface TimezoneOption {
  readonly value: string
  readonly label: string
}

export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { value: 'auto', label: 'Auto-detect (Host Operating System)' },
  { value: 'America/New_York', label: 'America/New_York (US Eastern Time)' },
  { value: 'America/Chicago', label: 'America/Chicago (US Central Time)' },
  { value: 'America/Denver', label: 'America/Denver (US Mountain Time)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (US Pacific Time)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'Europe/Paris', label: 'Europe/Paris (CET/CEST)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (JST)' },
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
  { value: 'Pacific/Chatham', label: 'Pacific/Chatham (Chatham Standard/Daylight)' },
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
] as const

export interface TimezoneSelectProps {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly disabled?: boolean
  readonly id?: string
  readonly labelId?: string
}

/**
 * Accessible, theme-aware Timezone Selection dropdown adhering to Daybit design standards.
 * Guarantees high-contrast readability across Blue Dark, Green Dark, Blue Light, and Green Light.
 */
export function TimezoneSelect({
  value,
  onChange,
  disabled = false,
  id,
  labelId,
}: TimezoneSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listboxRef = useRef<HTMLDivElement>(null)
  const optionsRef = useRef<Array<HTMLDivElement | null>>([])

  const generatedId = useId()
  const triggerId = id || `tz-select-${generatedId}`
  const listboxId = `tz-listbox-${generatedId}`

  const selectedIndex = TIMEZONE_OPTIONS.findIndex((opt) => opt.value === value)
  const selectedOption = selectedIndex >= 0 ? TIMEZONE_OPTIONS[selectedIndex] : TIMEZONE_OPTIONS[0]
  const [highlightedIndex, setHighlightedIndex] = useState(selectedIndex >= 0 ? selectedIndex : 0)

  // Sync highlighted index when selected value changes
  useEffect(() => {
    if (selectedIndex >= 0) {
      setHighlightedIndex(selectedIndex)
    }
  }, [selectedIndex])

  // Scroll highlighted option into view
  const scrollHighlightedIntoView = useCallback((index: number) => {
    const el = optionsRef.current[index]
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [])

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return

    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('touchstart', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('touchstart', handleClickOutside)
    }
  }, [isOpen])

  // Scroll into view when opened
  useEffect(() => {
    if (isOpen) {
      scrollHighlightedIntoView(highlightedIndex)
    }
  }, [isOpen, highlightedIndex, scrollHighlightedIntoView])

  const handleSelect = (val: string) => {
    onChange(val)
    setIsOpen(false)
    triggerRef.current?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setIsOpen(true)
        if (selectedIndex >= 0) {
          setHighlightedIndex(selectedIndex)
        }
      }
      return
    }

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault()
        const nextIndex = (highlightedIndex + 1) % TIMEZONE_OPTIONS.length
        setHighlightedIndex(nextIndex)
        scrollHighlightedIntoView(nextIndex)
        break
      }
      case 'ArrowUp': {
        e.preventDefault()
        const prevIndex = (highlightedIndex - 1 + TIMEZONE_OPTIONS.length) % TIMEZONE_OPTIONS.length
        setHighlightedIndex(prevIndex)
        scrollHighlightedIntoView(prevIndex)
        break
      }
      case 'Home': {
        e.preventDefault()
        setHighlightedIndex(0)
        scrollHighlightedIntoView(0)
        break
      }
      case 'End': {
        e.preventDefault()
        const lastIndex = TIMEZONE_OPTIONS.length - 1
        setHighlightedIndex(lastIndex)
        scrollHighlightedIntoView(lastIndex)
        break
      }
      case 'Enter':
      case ' ': {
        e.preventDefault()
        if (highlightedIndex >= 0 && highlightedIndex < TIMEZONE_OPTIONS.length) {
          handleSelect(TIMEZONE_OPTIONS[highlightedIndex].value)
        }
        break
      }
      case 'Escape': {
        e.preventDefault()
        setIsOpen(false)
        triggerRef.current?.focus()
        break
      }
      case 'Tab': {
        setIsOpen(false)
        break
      }
      default: {
        // Quick type-ahead search
        if (e.key.length === 1 && /[a-zA-Z0-9]/.test(e.key)) {
          const char = e.key.toLowerCase()
          const matchIndex = TIMEZONE_OPTIONS.findIndex((opt, idx) => {
            if (idx <= highlightedIndex) return false
            return opt.label.toLowerCase().startsWith(char) || opt.value.toLowerCase().startsWith(char)
          })

          const finalIndex =
            matchIndex >= 0
              ? matchIndex
              : TIMEZONE_OPTIONS.findIndex(
                  (opt) => opt.label.toLowerCase().startsWith(char) || opt.value.toLowerCase().startsWith(char)
                )

          if (finalIndex >= 0) {
            e.preventDefault()
            setHighlightedIndex(finalIndex)
            scrollHighlightedIntoView(finalIndex)
          }
        }
        break
      }
    }
  }

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Combobox Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        id={triggerId}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-labelledby={labelId}
        aria-activedescendant={
          isOpen && highlightedIndex >= 0
            ? `tz-opt-${TIMEZONE_OPTIONS[highlightedIndex].value.replace(/[^a-zA-Z0-9_-]/g, '_')}`
            : undefined
        }
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full h-10 rounded-xl border bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none flex items-center justify-between text-left transition select-none ${
          isOpen ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/30' : 'border-[var(--border)] hover:border-[var(--muted)]/40'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className="truncate font-medium">{selectedOption?.label || value}</span>
        <ChevronDown
          className={`size-4 text-[var(--muted)] transition-transform duration-200 shrink-0 ml-2 ${
            isOpen ? 'rotate-180 text-[var(--accent)]' : ''
          }`}
        />
      </button>

      {/* Dropdown Options Popup */}
      {isOpen && (
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          aria-labelledby={labelId}
          tabIndex={-1}
          className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-2xl backdrop-blur-md max-h-60 overflow-y-auto"
        >
          {TIMEZONE_OPTIONS.map((opt, idx) => {
            const isSelected = opt.value === value
            const isHighlighted = idx === highlightedIndex
            const optId = `tz-opt-${opt.value.replace(/[^a-zA-Z0-9_-]/g, '_')}`

            return (
              <div
                key={opt.value}
                id={optId}
                ref={(el) => {
                  optionsRef.current[idx] = el
                }}
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelect(opt.value)}
                onMouseEnter={() => setHighlightedIndex(idx)}
                className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer transition select-none ${
                  isSelected
                    ? 'bg-[var(--soft-accent)] text-[var(--accent)] font-semibold'
                    : isHighlighted
                      ? 'bg-[var(--hover)] text-[var(--text)]'
                      : 'text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <span className="truncate pr-2">{opt.label}</span>
                {isSelected && <Check className="size-3.5 text-[var(--accent)] shrink-0 ml-1" />}
              </div>
            )
          })}
        </div>
      )}

      {/* Hidden native select for form accessibility / testing tools */}
      <select
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only pointer-events-none"
      >
        {TIMEZONE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  )
}

