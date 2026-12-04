import { useState } from "react";

import {
  SIDE_WIDTH_PATTERNS,
  WHOLE_WIDTH_PATTERNS,
  WIDTH_PATTERNS,
  sampleWidthPatternPreview,
  type WidthPatternId,
} from "../fit/index.js";
import {
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverTrigger,
  ToolbarButton,
  UiTooltip,
} from "./ui-primitives.js";

export function PatternPreview({
  leftValues,
  rightValues,
  showAxis = false,
}: {
  readonly leftValues: readonly number[];
  readonly rightValues: readonly number[];
  readonly showAxis?: boolean;
}) {
  const count = Math.max(2, leftValues.length);
  const top = leftValues.map((value, index) => `${(index / (count - 1)) * 64 + 4},${13 - value * 9}`).join(" ");
  const bottom = [...rightValues]
    .reverse()
    .map((value, reverseIndex) => `${((count - 1 - reverseIndex) / (count - 1)) * 64 + 4},${13 + value * 9}`)
    .join(" ");
  return (
    <svg viewBox="0 0 72 26" aria-hidden="true">
      <polygon points={`${top} ${bottom}`} />
      {showAxis ? <line x1="4" y1="13" x2="68" y2="13" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.8" strokeDasharray="2 2" /> : null}
    </svg>
  );
}

function findPattern(id: WidthPatternId) {
  return WIDTH_PATTERNS.find((entry) => entry.id === id) ?? WIDTH_PATTERNS[0]!;
}

function describeSelection(left: WidthPatternId, right: WidthPatternId): string {
  const wholeMatch = WHOLE_WIDTH_PATTERNS.find((p) => p.sides[0] === left && p.sides[1] === right);
  if (wholeMatch) return wholeMatch.label;
  return `${findPattern(left).shortLabel} / ${findPattern(right).shortLabel}`;
}

export interface WidthProfilePickerProps {
  readonly leftPattern: WidthPatternId;
  readonly rightPattern: WidthPatternId;
  readonly tooltipLabel: string;
  readonly triggerClassName?: string;
  readonly useToolbarButton?: boolean;
  readonly onSelectPreset: (preset: WidthPatternId) => void;
  readonly onSelectSides: (left: WidthPatternId, right: WidthPatternId) => void;
}

export function WidthProfilePicker({
  leftPattern,
  rightPattern,
  tooltipLabel,
  triggerClassName = "pattern-trigger",
  useToolbarButton = false,
  onSelectPreset,
  onSelectSides,
}: WidthProfilePickerProps) {
  const [open, setOpen] = useState(false);
  const [splitTab, setSplitTab] = useState(false);
  const [activeSide, setActiveSide] = useState<"left" | "right">("left");

  const wholeMatch = WHOLE_WIDTH_PATTERNS.find((p) => p.sides[0] === leftPattern && p.sides[1] === rightPattern);
  const isAsymmetric = leftPattern !== rightPattern;
  const label = describeSelection(leftPattern, rightPattern);
  const leftPreview = sampleWidthPatternPreview(leftPattern);
  const rightPreview = sampleWidthPatternPreview(rightPattern);

  const triggerElement = useToolbarButton
    ? <ToolbarButton type="button" className={triggerClassName} aria-label={`Width profile: ${label}`} />
    : <button type="button" className={triggerClassName} aria-label={`Width profile: ${label}`} />;

  return (
    <Popover open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      if (nextOpen && !wholeMatch) setSplitTab(true);
    }}>
      <UiTooltip label={tooltipLabel}>
        <PopoverTrigger render={triggerElement}>
          <PatternPreview leftValues={leftPreview} rightValues={rightPreview} showAxis={isAsymmetric} />
          <span>{label}</span>
          <span className="pattern-caret" aria-hidden="true">▾</span>
        </PopoverTrigger>
      </UiTooltip>
      <PopoverContent className="pattern-menu ui-popover" side="bottom" align="start" sideOffset={6} collisionPadding={10}>
        <PopoverArrow className="ui-popover-arrow" />
        <div className="pattern-menu-header">
          <div className="pattern-mode-tabs" role="tablist" aria-label="Profile side mode">
            <button type="button" role="tab" aria-selected={!splitTab} onClick={() => setSplitTab(false)}>Both sides</button>
            <button type="button" role="tab" aria-selected={splitTab} onClick={() => setSplitTab(true)}>Split L / R</button>
          </div>
          <UiTooltip label="Flip left and right side profiles">
            <button
              type="button"
              className="pattern-flip-btn"
              onClick={() => onSelectSides(rightPattern, leftPattern)}
              disabled={leftPattern === rightPattern}
              aria-label="Flip left and right profiles"
            >
              ⇅
            </button>
          </UiTooltip>
        </div>

        {!splitTab ? (
          <div className="pattern-option-list">
            {WHOLE_WIDTH_PATTERNS.map((pattern) => {
              const pressed = wholeMatch?.id === pattern.id;
              return (
                <button
                  type="button"
                  key={pattern.id}
                  aria-pressed={pressed}
                  onClick={() => {
                    onSelectPreset(pattern.id);
                    setOpen(false);
                  }}
                >
                  <PatternPreview
                    leftValues={pattern.previewLeft}
                    rightValues={pattern.previewRight}
                    showAxis={pattern.sides[0] !== pattern.sides[1]}
                  />
                  <span>{pattern.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="pattern-split-body">
            <div className="pattern-side-tabs" role="tablist" aria-label="Choose side to edit">
              <button
                type="button"
                role="tab"
                aria-selected={activeSide === "left"}
                onClick={() => setActiveSide("left")}
              >
                <i className="side-dot side-left" />
                Left: <b>{findPattern(leftPattern).shortLabel}</b>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSide === "right"}
                onClick={() => setActiveSide("right")}
              >
                <i className="side-dot side-right" />
                Right: <b>{findPattern(rightPattern).shortLabel}</b>
              </button>
            </div>
            <div className="pattern-option-list">
              {SIDE_WIDTH_PATTERNS.map((pattern) => {
                const currentSidePattern = activeSide === "left" ? leftPattern : rightPattern;
                const flatValues = sampleWidthPatternPreview("flat");
                const sideValues = sampleWidthPatternPreview(pattern.id);
                return (
                  <button
                    type="button"
                    key={pattern.id}
                    aria-pressed={currentSidePattern === pattern.id}
                    onClick={() => {
                      if (activeSide === "left") onSelectSides(pattern.id, rightPattern);
                      else onSelectSides(leftPattern, pattern.id);
                    }}
                  >
                    <PatternPreview
                      leftValues={activeSide === "left" ? sideValues : flatValues}
                      rightValues={activeSide === "right" ? sideValues : flatValues}
                      showAxis
                    />
                    <span>{pattern.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
