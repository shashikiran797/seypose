import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useInspectorPrefsStore } from '../../store/useInspectorPrefsStore';

// --- Context for current tab, search filtering, and section registry ---

interface InspectorTabContextValue {
  tabId: string;
  searchQuery: string;
  registerSection: (id: string, defaultOpen: boolean) => () => void;
}

const InspectorTabContext = createContext<InspectorTabContextValue>({
  tabId: 'default',
  searchQuery: '',
  registerSection: () => () => {},
});

export const InspectorTabProvider: React.FC<{
  tabId: string;
  searchQuery: string;
  registerSection: (id: string, defaultOpen: boolean) => () => void;
  children: React.ReactNode;
}> = ({ tabId, searchQuery, registerSection, children }) => (
  <InspectorTabContext.Provider value={{ tabId, searchQuery, registerSection }}>
    {children}
  </InspectorTabContext.Provider>
);

function extractSearchText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractSearchText).join(' ');
  if (React.isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof props.label === 'string') parts.push(props.label);
    if (typeof props.labelLeft === 'string') parts.push(props.labelLeft);
    if (typeof props.labelRight === 'string') parts.push(props.labelRight);
    if (typeof props.title === 'string') parts.push(props.title);
    if (typeof props.keywords === 'string') parts.push(props.keywords);
    if (Array.isArray(props.options)) {
      for (const opt of props.options) {
        if (opt && typeof opt === 'object' && 'label' in opt) {
          parts.push(String((opt as { label: unknown }).label));
        }
      }
    }
    if (props.children) parts.push(extractSearchText(props.children as React.ReactNode));
    return parts.join(' ');
  }
  return '';
}

function slugifyId(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// --- Collapsible Section (24px sticky header, 6px body padding, 2px gap, 1px #3a3a3d divider) ---

export const Section: React.FC<{
  title: string;
  id?: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  headerRight?: React.ReactNode;
  defaultOpen?: boolean;
  keywords?: string;
  children: React.ReactNode;
}> = ({
  title,
  id,
  icon,
  badge,
  headerRight,
  defaultOpen = true,
  keywords,
  children,
}) => {
  const { tabId, searchQuery, registerSection } = useContext(InspectorTabContext);
  const sectionId = id ?? slugifyId(title);

  const storedOpen = useInspectorPrefsStore(
    (s) => s.sectionOpen[tabId]?.[sectionId]
  );
  const setSectionOpen = useInspectorPrefsStore((s) => s.setSectionOpen);

  useEffect(() => {
    return registerSection(sectionId, defaultOpen);
  }, [registerSection, sectionId, defaultOpen]);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const titleMatches =
    !trimmedQuery ||
    title.toLowerCase().includes(trimmedQuery) ||
    (keywords ? keywords.toLowerCase().includes(trimmedQuery) : false);
  const childMatches =
    !trimmedQuery ||
    titleMatches ||
    extractSearchText(children).toLowerCase().includes(trimmedQuery);

  if (!childMatches) {
    return null;
  }

  const isOpen = trimmedQuery ? true : storedOpen !== undefined ? storedOpen : defaultOpen;

  return (
    <section className="border-b border-[#3a3a3d] rounded-none bg-[#1b1b1d]">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        onClick={() => setSectionOpen(tabId, sectionId, !isOpen)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSectionOpen(tabId, sectionId, !isOpen);
          }
        }}
        className="prop-header sticky top-0 z-10 px-2 bg-[#242426] hover:bg-[#2a2a2d] border-b border-[#3a3a3d]/70 flex items-center justify-between gap-1.5 cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#9b9ba1] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#9b9ba1] shrink-0" />
          )}
          {icon && <span className="text-[#9b9ba1] shrink-0 flex items-center">{icon}</span>}
          <span className="text-[12px] font-semibold text-[#e6e8ee] truncate">{title}</span>
          {badge && <span className="shrink-0">{badge}</span>}
        </div>
        {headerRight && (
          <div
            className="flex items-center gap-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {headerRight}
          </div>
        )}
      </div>

      {isOpen && (
        <div className="p-[6px] flex flex-col gap-[2px] transition-[opacity,transform] duration-[120ms] ease-out">
          {children}
        </div>
      )}
    </section>
  );
};

// --- Property Row (38% label left / 62% control right, 26px desktop / 34px touch) ---

export const Row: React.FC<{
  label: string;
  hint?: string;
  keywords?: string;
  children: React.ReactNode;
}> = ({ label, hint, keywords, children }) => {
  const { searchQuery } = useContext(InspectorTabContext);
  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const text = `${label} ${hint ?? ''} ${keywords ?? ''}`.toLowerCase();
    if (!text.includes(q)) return null;
  }

  return (
    <div title={hint} className="prop-row flex items-center gap-1.5 min-w-0">
      <div className="w-[38%] shrink-0 text-[12px] leading-tight text-[#9b9ba1] truncate pr-0.5">
        {label}
      </div>
      <div className="w-[62%] min-w-0 flex items-center gap-1">{children}</div>
    </div>
  );
};

// --- Full-width filterable block (for 3-col chip grids, compact lists, or tables) ---

export const FilterGroup: React.FC<{
  keywords?: string;
  children: React.ReactNode;
}> = ({ keywords, children }) => {
  const { searchQuery } = useContext(InspectorTabContext);
  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const text = `${keywords ?? ''} ${extractSearchText(children)}`.toLowerCase();
    if (!text.includes(q)) return null;
  }
  return <div className="flex flex-col gap-[2px]">{children}</div>;
};

// --- Blender-style Scrubbable NumberField (drag L/R to scrub, Shift=fine, Ctrl=snap, tap/dblclick to type, hover arrows) ---

export const NumberField: React.FC<{
  value: number;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  accentColor?: string; // e.g. '#ef4444' for X, '#22c55e' for Y, '#3b82f6' for Z
  prefix?: string;
  ariaLabel?: string;
  onChange: (val: number) => void;
  onCommit?: () => void;
}> = ({
  value,
  min = -Infinity,
  max = Infinity,
  step = 0.01,
  decimals = 2,
  unit = '',
  accentColor,
  prefix,
  ariaLabel,
  onChange,
  onCommit,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startVal: number;
    moved: boolean;
    committed: boolean;
  } | null>(null);

  const safeVal = Number.isFinite(value) ? value : 0;

  const clampAndRound = useCallback(
    (v: number): number => {
      const clamped = Math.max(min, Math.min(max, v));
      const factor = Math.pow(10, Math.min(decimals + 2, 6));
      return Math.round(clamped * factor) / factor;
    },
    [min, max, decimals]
  );

  const startEdit = useCallback(() => {
    setDraft(safeVal.toFixed(decimals));
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [safeVal, decimals]);

  const commitEdit = useCallback(() => {
    setEditing(false);
    const parsed = parseFloat(draft);
    if (Number.isFinite(parsed)) {
      const next = clampAndRound(parsed);
      if (next !== safeVal) {
        onCommit?.();
        onChange(next);
      }
    }
  }, [draft, clampAndRound, safeVal, onCommit, onChange]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editing || e.button !== 0) return;
    // Ignore clicks on hover stepper buttons
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startVal: safeVal,
      moved: false,
      committed: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    if (!st.moved && Math.abs(dx) >= 3) {
      st.moved = true;
      if (!st.committed) {
        st.committed = true;
        onCommit?.();
      }
    }
    if (!st.moved) return;

    const fineMult = e.shiftKey ? 0.1 : 1;
    // 4px per step feels crisp; larger ranges scale cleanly
    const rangeSpan = Number.isFinite(min) && Number.isFinite(max) ? max - min : 0;
    const baseRate = rangeSpan > 0 ? Math.max(step, rangeSpan / 180) : step;
    let raw = st.startVal + (dx / 4) * baseRate * fineMult;

    if (e.ctrlKey || e.metaKey) {
      const snapUnit = step >= 1 ? Math.max(step, 5) : step * 10;
      raw = Math.round(raw / snapUnit) * snapUnit;
    }

    onChange(clampAndRound(raw));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!st.moved) {
      startEdit();
    }
  };

  const handleStep = (dir: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const mult = e.shiftKey ? 0.1 : 1;
    onCommit?.();
    onChange(clampAndRound(safeVal + dir * step * mult));
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={(e) => {
        e.stopPropagation();
        startEdit();
      }}
      style={{
        touchAction: 'none',
        borderLeftWidth: accentColor ? '2px' : '1px',
        borderLeftColor: accentColor ?? '#3a3a3d',
      }}
      className="group prop-field relative flex-1 min-w-0 bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] rounded-[4px] flex items-center justify-between px-1.5 cursor-ew-resize select-none overflow-hidden"
    >
      {!editing ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label={ariaLabel ? `${ariaLabel} decrease` : 'Decrease'}
            onClick={(e) => handleStep(-1, e)}
            className="opacity-0 group-hover:opacity-100 absolute left-0 top-0 bottom-0 w-3.5 bg-[#242426]/90 hover:bg-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center z-10"
          >
            <ChevronLeft className="w-2.5 h-2.5" />
          </button>

          <div className="flex items-center justify-between gap-0.5 w-full min-w-0">
            {prefix && (
              <span className="text-[10.5px] font-semibold text-[#9b9ba1] shrink-0">
                {prefix}
              </span>
            )}
            <span
              className={`tabular-nums text-[12px] text-[#e6e8ee] truncate ${
                prefix ? 'text-right flex-1' : 'text-center flex-1'
              }`}
            >
              {safeVal.toFixed(decimals)}
              {unit && <span className="text-[#9b9ba1] text-[10.5px] ml-0.5">{unit}</span>}
            </span>
          </div>

          <button
            type="button"
            tabIndex={-1}
            aria-label={ariaLabel ? `${ariaLabel} increase` : 'Increase'}
            onClick={(e) => handleStep(1, e)}
            className="opacity-0 group-hover:opacity-100 absolute right-0 top-0 bottom-0 w-3.5 bg-[#242426]/90 hover:bg-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center z-10"
          >
            <ChevronRight className="w-2.5 h-2.5" />
          </button>
        </>
      ) : (
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitEdit();
            else if (e.key === 'Escape') setEditing(false);
          }}
          className="w-full h-full bg-transparent text-[12px] tabular-nums text-white text-center outline-none"
        />
      )}
    </div>
  );
};

// --- XYZ 3-column row with colored axis left edge ---

export const XYZRow: React.FC<{
  label: string;
  values: [number, number, number];
  step?: number;
  decimals?: number;
  unit?: string;
  min?: number;
  max?: number;
  hint?: string;
  onChange: (next: [number, number, number]) => void;
  onCommit?: () => void;
}> = ({
  label,
  values,
  step = 0.01,
  decimals = 2,
  unit = '',
  min,
  max,
  hint,
  onChange,
  onCommit,
}) => (
  <Row label={label} hint={hint}>
    <div className="grid grid-cols-3 gap-[2px] w-full">
      <NumberField
        ariaLabel={`${label} X`}
        value={values[0]}
        step={step}
        decimals={decimals}
        unit={unit}
        min={min}
        max={max}
        accentColor="#ef4444"
        onCommit={onCommit}
        onChange={(x) => onChange([x, values[1], values[2]])}
      />
      <NumberField
        ariaLabel={`${label} Y`}
        value={values[1]}
        step={step}
        decimals={decimals}
        unit={unit}
        min={min}
        max={max}
        accentColor="#22c55e"
        onCommit={onCommit}
        onChange={(y) => onChange([values[0], y, values[2]])}
      />
      <NumberField
        ariaLabel={`${label} Z`}
        value={values[2]}
        step={step}
        decimals={decimals}
        unit={unit}
        min={min}
        max={max}
        accentColor="#3b82f6"
        onCommit={onCommit}
        onChange={(z) => onChange([values[0], values[1], z])}
      />
    </div>
  </Row>
);

// --- Blender-style SliderField (fill bar drawn INSIDE field; drag anywhere to scrub; tap/dblclick to type) ---

export const SliderField: React.FC<{
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  unit?: string;
  inlineLabel?: string;
  ariaLabel?: string;
  onChange: (val: number) => void;
  onCommit?: () => void;
}> = ({
  value,
  min,
  max,
  step = 0.01,
  decimals = 2,
  unit = '',
  inlineLabel,
  ariaLabel,
  onChange,
  onCommit,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startVal: number;
    moved: boolean;
    committed: boolean;
  } | null>(null);

  const safeVal = Number.isFinite(value) ? value : min;
  const span = Math.max(max - min, 1e-6);
  const pct = Math.max(0, Math.min(100, ((safeVal - min) / span) * 100));

  const clampAndQuantize = useCallback(
    (raw: number, snapCtrl = false): number => {
      let v = Math.max(min, Math.min(max, raw));
      const qStep = snapCtrl ? (step >= 1 ? Math.max(step, 5) : step * 5) : step;
      if (qStep > 0) {
        v = Math.round((v - min) / qStep) * qStep + min;
      }
      const factor = Math.pow(10, Math.min(decimals + 2, 6));
      return Math.max(min, Math.min(max, Math.round(v * factor) / factor));
    },
    [min, max, step, decimals]
  );

  const startEdit = () => {
    setDraft(safeVal.toFixed(decimals));
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const commitEdit = () => {
    setEditing(false);
    const parsed = parseFloat(draft);
    if (Number.isFinite(parsed)) {
      const next = clampAndQuantize(parsed);
      if (next !== safeVal) {
        onCommit?.();
        onChange(next);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editing || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startVal: safeVal,
      moved: false,
      committed: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    if (!st.moved && Math.abs(dx) >= 3) {
      st.moved = true;
      if (!st.committed) {
        st.committed = true;
        onCommit?.();
      }
    }
    if (!st.moved) return;

    const width = Math.max(boxRef.current?.clientWidth || 120, 60);
    const sens = e.shiftKey ? 0.15 : 1;
    const deltaVal = (dx / width) * span * sens;
    onChange(clampAndQuantize(st.startVal + deltaVal, e.ctrlKey || e.metaKey));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!st.moved) {
      startEdit();
    }
  };

  const nudge = (dir: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const mult = e.shiftKey ? 0.5 : 1;
    onCommit?.();
    onChange(clampAndQuantize(safeVal + dir * step * mult));
  };

  return (
    <div
      ref={boxRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={(e) => {
        e.stopPropagation();
        startEdit();
      }}
      style={{ touchAction: 'none' }}
      className="group prop-field relative flex-1 min-w-0 bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] rounded-[4px] flex items-center px-2 cursor-ew-resize select-none overflow-hidden"
    >
      {/* Internal fill bar */}
      <div
        aria-hidden="true"
        style={{ width: `${pct}%` }}
        className="absolute inset-y-0 left-0 bg-[#FF9500]/28 pointer-events-none"
      />

      {!editing ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label={ariaLabel ? `${ariaLabel} decrease` : 'Decrease'}
            onClick={(e) => nudge(-1, e)}
            className="opacity-0 group-hover:opacity-100 absolute left-0 top-0 bottom-0 w-3.5 bg-[#242426]/90 hover:bg-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center z-10"
          >
            <ChevronLeft className="w-2.5 h-2.5" />
          </button>

          <div className="relative z-[1] flex items-center justify-between gap-1.5 w-full min-w-0">
            {inlineLabel ? (
              <span className="text-[11.5px] text-[#c7c9d1] truncate">{inlineLabel}</span>
            ) : (
              <span className="text-[11px] text-[#9b9ba1] truncate" />
            )}
            <span className="tabular-nums text-[12px] text-[#e6e8ee] shrink-0">
              {safeVal.toFixed(decimals)}
              {unit}
            </span>
          </div>

          <button
            type="button"
            tabIndex={-1}
            aria-label={ariaLabel ? `${ariaLabel} increase` : 'Increase'}
            onClick={(e) => nudge(1, e)}
            className="opacity-0 group-hover:opacity-100 absolute right-0 top-0 bottom-0 w-3.5 bg-[#242426]/90 hover:bg-[#3a3a3d] text-[#c7c9d1] flex items-center justify-center z-10"
          >
            <ChevronRight className="w-2.5 h-2.5" />
          </button>
        </>
      ) : (
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel ?? inlineLabel}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitEdit();
            else if (e.key === 'Escape') setEditing(false);
          }}
          className="relative z-[1] w-full h-full bg-transparent text-[12px] tabular-nums text-white text-center outline-none"
        />
      )}
    </div>
  );
};

// --- SliderRow (label left 38% | SliderField right 62%) ---

export const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  hint?: string;
  keywords?: string;
  onChange: (val: number) => void;
  onCommit?: () => void;
}> = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = '',
  decimals = 2,
  hint,
  keywords,
  onChange,
  onCommit,
}) => (
  <Row label={label} hint={hint} keywords={keywords}>
    <SliderField
      ariaLabel={label}
      value={value}
      min={min}
      max={max}
      step={step}
      decimals={decimals}
      unit={unit}
      onChange={onChange}
      onCommit={onCommit}
    />
  </Row>
);

// --- Compact Switch (28x16) + ToggleRow + TogglePairRow ---

export const Switch: React.FC<{
  checked: boolean;
  onChange: (val: boolean) => void;
  ariaLabel?: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-label={ariaLabel}
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`w-[28px] h-[16px] rounded-[4px] border relative shrink-0 cursor-pointer ${
      checked
        ? 'bg-[#FF9500] border-[#FF9500]'
        : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d]'
    }`}
  >
    <span
      className={`absolute top-[1px] w-[12px] h-[12px] rounded-[2px] bg-[#e6e8ee] ${
        checked ? 'left-[13px] bg-[#141416]' : 'left-[1px]'
      }`}
    />
  </button>
);

export const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
  hint?: string;
  keywords?: string;
}> = ({ label, checked, onChange, hint, keywords }) => {
  const id = useId();
  return (
    <Row label={label} hint={hint} keywords={keywords}>
      <div className="w-full flex items-center justify-end">
        <Switch ariaLabel={label} checked={checked} onChange={onChange} />
      </div>
      <span id={id} className="sr-only">
        {label}
      </span>
    </Row>
  );
};

export const TogglePairRow: React.FC<{
  labelLeft: string;
  checkedLeft: boolean;
  onChangeLeft: (v: boolean) => void;
  labelRight: string;
  checkedRight: boolean;
  onChangeRight: (v: boolean) => void;
}> = ({
  labelLeft,
  checkedLeft,
  onChangeLeft,
  labelRight,
  checkedRight,
  onChangeRight,
}) => {
  const { searchQuery } = useContext(InspectorTabContext);
  const q = searchQuery.trim().toLowerCase();
  if (q && !`${labelLeft} ${labelRight}`.toLowerCase().includes(q)) {
    return null;
  }

  return (
    <div className="prop-row grid grid-cols-2 gap-[2px] min-w-0">
      <button
        type="button"
        onClick={() => onChangeLeft(!checkedLeft)}
        className="prop-field px-1.5 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] flex items-center justify-between gap-1.5 min-w-0 cursor-pointer"
      >
        <span className="text-[11.5px] text-[#c7c9d1] truncate">{labelLeft}</span>
        <span
          className={`w-[26px] h-[14px] rounded-[3px] border relative shrink-0 ${
            checkedLeft ? 'bg-[#FF9500] border-[#FF9500]' : 'bg-[#1b1b1d] border-[#3a3a3d]'
          }`}
        >
          <span
            className={`absolute top-[1px] w-[10px] h-[10px] rounded-[2px] ${
              checkedLeft ? 'left-[13px] bg-[#141416]' : 'left-[1px] bg-[#9b9ba1]'
            }`}
          />
        </span>
      </button>
      <button
        type="button"
        onClick={() => onChangeRight(!checkedRight)}
        className="prop-field px-1.5 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] flex items-center justify-between gap-1.5 min-w-0 cursor-pointer"
      >
        <span className="text-[11.5px] text-[#c7c9d1] truncate">{labelRight}</span>
        <span
          className={`w-[26px] h-[14px] rounded-[3px] border relative shrink-0 ${
            checkedRight ? 'bg-[#FF9500] border-[#FF9500]' : 'bg-[#1b1b1d] border-[#3a3a3d]'
          }`}
        >
          <span
            className={`absolute top-[1px] w-[10px] h-[10px] rounded-[2px] ${
              checkedRight ? 'left-[13px] bg-[#141416]' : 'left-[1px] bg-[#9b9ba1]'
            }`}
          />
        </span>
      </button>
    </div>
  );
};

export const ToggleCell: React.FC<{
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
  hint?: string;
}> = ({ label, checked, onChange, hint }) => {
  const { searchQuery } = useContext(InspectorTabContext);
  const q = searchQuery.trim().toLowerCase();
  if (q && !`${label} ${hint ?? ''}`.toLowerCase().includes(q)) {
    return null;
  }

  return (
    <button
      type="button"
      title={hint ?? label}
      onClick={() => onChange(!checked)}
      className="prop-field px-1.5 rounded-[4px] border border-[#3a3a3d] bg-[#2b2b2e] hover:bg-[#343437] flex items-center justify-between gap-1.5 min-w-0 cursor-pointer"
    >
      <span className="text-[11.5px] text-[#c7c9d1] truncate">{label}</span>
      <span
        className={`w-[24px] h-[14px] rounded-[3px] border relative shrink-0 ${
          checked ? 'bg-[#FF9500] border-[#FF9500]' : 'bg-[#1b1b1d] border-[#3a3a3d]'
        }`}
      >
        <span
          className={`absolute top-[1px] w-[10px] h-[10px] rounded-[2px] ${
            checked ? 'left-[11px] bg-[#141416]' : 'left-[1px] bg-[#9b9ba1]'
          }`}
        />
      </span>
    </button>
  );
};

// --- ColorField (20x20 swatch + inline hex text inside same row, click swatch to open picker) ---

export const ColorField: React.FC<{
  value: string;
  onChange: (hex: string) => void;
  onFocus?: () => void;
  ariaLabel?: string;
}> = ({ value, onChange, onFocus, ariaLabel }) => {
  const pickerRef = useRef<HTMLInputElement>(null);
  const [hexDraft, setHexDraft] = useState(value.toUpperCase());

  useEffect(() => {
    setHexDraft(value.toUpperCase());
  }, [value]);

  const commitHex = () => {
    const clean = hexDraft.trim();
    const withHash = clean.startsWith('#') ? clean : `#${clean}`;
    if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
      onChange(withHash.toLowerCase());
    } else {
      setHexDraft(value.toUpperCase());
    }
  };

  return (
    <div className="prop-field flex-1 min-w-0 bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] rounded-[4px] px-1 flex items-center gap-1.5">
      <button
        type="button"
        aria-label={ariaLabel ?? 'Pick color'}
        onClick={() => pickerRef.current?.click()}
        style={{ backgroundColor: value }}
        className="w-[20px] h-[16px] rounded-[3px] border border-[#3a3a3d] shrink-0 cursor-pointer"
      />
      <input
        ref={pickerRef}
        type="color"
        aria-label={ariaLabel ?? 'Color picker'}
        value={value}
        onFocus={onFocus}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
      />
      <input
        type="text"
        aria-label={ariaLabel ? `${ariaLabel} hex` : 'Hex color'}
        value={hexDraft}
        onFocus={onFocus}
        onChange={(e) => {
          const v = e.target.value;
          setHexDraft(v);
          const withHash = v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`;
          if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
            onChange(withHash.toLowerCase());
          }
        }}
        onBlur={commitHex}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commitHex();
          else if (e.key === 'Escape') setHexDraft(value.toUpperCase());
        }}
        className="flex-1 min-w-0 bg-transparent text-[12px] tabular-nums text-[#e6e8ee] outline-none"
      />
    </div>
  );
};

// --- Compact Select matching field height ---

export const SelectField: React.FC<{
  value: string | number;
  onChange: (val: string) => void;
  options: Array<{ value: string | number; label: string }>;
  ariaLabel?: string;
}> = ({ value, onChange, options, ariaLabel }) => (
  <select
    aria-label={ariaLabel}
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="prop-field w-full min-w-0 bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] rounded-[4px] px-1.5 text-[12px] text-[#e6e8ee] outline-none focus:border-[#FF9500] cursor-pointer"
  >
    {options.map((o) => (
      <option key={o.value} value={o.value} className="bg-[#1b1b1d] text-[#e6e8ee]">
        {o.label}
      </option>
    ))}
  </select>
);

// --- Segmented Control (one row, equal widths, 24px height desktop, accent active) ---

export const Segmented: React.FC<{
  value: string;
  options: Array<{ value: string; label: string; icon?: React.ReactNode; disabled?: boolean }>;
  onChange: (val: string) => void;
}> = ({ value, options, onChange }) => (
  <div
    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    className="grid gap-[2px] w-full"
  >
    {options.map((opt) => {
      const active = value === opt.value;
      return (
        <button
          key={opt.value}
          type="button"
          disabled={opt.disabled}
          onClick={() => onChange(opt.value)}
          className={`prop-field min-h-[24px] px-1.5 rounded-[4px] border text-[11.5px] font-medium flex items-center justify-center gap-1 whitespace-nowrap truncate disabled:opacity-40 cursor-pointer ${
            active
              ? 'bg-[#FF9500] border-[#FF9500] text-[#141416] font-semibold'
              : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#c7c9d1]'
          }`}
        >
          {opt.icon}
          <span className="truncate">{opt.label}</span>
        </button>
      );
    })}
  </div>
);
