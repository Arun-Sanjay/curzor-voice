// Form controls for Hisaab. Native <select> and <input> elements, styled, so
// they are robust, keyboard friendly and easy to point at: each carries its
// data-curzor-id on the element itself.

import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { HisaabTaxType } from "../../../../shared/hisaab";

export type SelectOption = { value: string; label: string };

/**
 * Space is push-to-talk in Curzor, but the shell leaves Space alone while a
 * select or input has focus (it could be typing). Hisaab's selects and number
 * boxes never need a space, so after picking a party or typing a Qty, holding
 * Space should still talk instead of opening the list: drop focus and hand the
 * key to the page.
 */
function handOffSpace(event: ReactKeyboardEvent<HTMLElement>): void {
  if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  event.currentTarget.blur();
  if (event.repeat) return;
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
}

type SelectProps = {
  targetId: string;
  label: string;
  value: string | null;
  placeholder: string;
  options: readonly SelectOption[];
  onValue: (value: string) => void;
  invalid?: boolean;
};

export function Select({ targetId, label, value, placeholder, options, onValue, invalid }: SelectProps) {
  const classes = ["hs-select", value ? "" : "is-empty", invalid ? "is-invalid" : ""].filter(Boolean).join(" ");
  return (
    <select
      className={classes}
      data-curzor-id={targetId}
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={value ?? ""}
      onChange={(event) => onValue(event.target.value)}
      onKeyDown={handOffSpace}
    >
      <option value="" disabled>
        {placeholder}
      </option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Keeps digits and one decimal point, with at most `decimals` places and `maxWhole` whole digits. */
export function sanitizeNumberText(text: string, decimals: number, maxWhole = 7): string {
  let out = "";
  let seenDot = false;
  let whole = 0;
  let fraction = 0;
  for (const char of text.replace(/,/g, "")) {
    if (char >= "0" && char <= "9") {
      if (seenDot) {
        if (fraction < decimals) {
          out += char;
          fraction += 1;
        }
      } else if (whole < maxWhole) {
        out += char;
        whole += 1;
      }
    } else if (char === "." && !seenDot && decimals > 0) {
      seenDot = true;
      out += out ? "." : "0.";
    }
  }
  return out;
}

const draftFor = (value: number): string => (value > 0 ? String(value) : "");
const parseDraft = (draft: string): number => {
  const parsed = Number.parseFloat(draft);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

type NumberInputProps = {
  targetId: string;
  label: string;
  value: number;
  decimals: number;
  /** Called on every keystroke with the cleaned text ("", "1", "10", "2."). */
  onText: (text: string) => void;
  prefix?: string;
  suffix?: string | null;
  disabled?: boolean;
  invalid?: boolean;
};

/**
 * A numeric text box that keeps exactly what the learner typed ("2." on the
 * way to 2.5) while the controller holds the number. It follows the value
 * when it changes from elsewhere (choosing an item sets the rate).
 */
export function NumberInput({ targetId, label, value, decimals, onText, prefix, suffix, disabled, invalid }: NumberInputProps) {
  const [draft, setDraft] = useState(() => draftFor(value));
  const [followed, setFollowed] = useState(value);
  if (value !== followed) {
    setFollowed(value);
    if (parseDraft(draft) !== value) setDraft(draftFor(value));
  }
  const classes = ["hs-num", prefix ? "has-prefix" : "", suffix ? "has-suffix" : "", invalid ? "is-invalid" : "", disabled ? "is-disabled" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes}>
      {prefix ? <span className="hs-num-prefix">{prefix}</span> : null}
      <input
        className="hs-input hs-input-num"
        data-curzor-id={targetId}
        aria-label={label}
        aria-invalid={invalid || undefined}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder="0"
        disabled={disabled}
        value={draft}
        onKeyDown={handOffSpace}
        onChange={(event) => {
          const clean = sanitizeNumberText(event.target.value, decimals);
          // A key that was filtered out changes nothing: no event for it.
          if (clean === draft) return;
          setDraft(clean);
          onText(clean);
        }}
      />
      {suffix ? <span className="hs-num-suffix">{suffix}</span> : null}
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={className ? `hs-field ${className}` : "hs-field"}>
      <span className="hs-field-label">{label}</span>
      {children}
    </label>
  );
}

export function GstChip({ rate }: { rate: number }) {
  if (rate <= 0) return <span className="hs-chip is-none">—</span>;
  return <span className={`hs-chip ${rate >= 12 ? "is-indigo" : "is-teal"}`}>{rate}%</span>;
}

export function TaxTypeBadge({ taxType }: { taxType: HisaabTaxType | null }) {
  if (!taxType) return null;
  return taxType === "intra" ? (
    <span className="hs-taxtype is-intra">Same state · CGST + SGST</span>
  ) : (
    <span className="hs-taxtype is-inter">Other state · IGST</span>
  );
}

export function CardHead({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="hs-card-head">
      <h2 className="hs-card-title">{title}</h2>
      {aside ? <div className="hs-card-aside">{aside}</div> : null}
    </div>
  );
}

/** "2.5%" or "9%" */
export const percent = (value: number): string => `${Math.round(value * 100) / 100}%`;

type FormHeaderProps = {
  tone: "teal" | "indigo";
  icon: ReactNode;
  title: string;
  subtitle: string;
  numberLabel: string;
  number: string;
  dateText: string;
  status: "Draft" | "Saved";
};

/** The title row of a form: what it is, its number, date and status. */
export function FormHeader({ tone, icon, title, subtitle, numberLabel, number, dateText, status }: FormHeaderProps) {
  return (
    <div className={`hs-form-head tone-${tone}`}>
      <span className="hs-doc-icon">{icon}</span>
      <div className="hs-form-titles">
        <h1 className="hs-h1">{title}</h1>
        <p className="hs-sub">{subtitle}</p>
      </div>
      <dl className="hs-doc-meta">
        <div>
          <dt>{numberLabel}</dt>
          <dd className="hs-mono">{number}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{dateText}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`hs-status is-${status.toLowerCase()}`}>{status}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}
