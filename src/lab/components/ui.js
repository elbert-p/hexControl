"use client";
// Small UI primitives for the lab.
import { useState } from "react";
import s from "../lab.module.css";

export const cx = (...xs) => xs.filter(Boolean).join(" ");

export function Help({ text }) {
  if (!text) return null;
  return (
    <span className={s.help} title={text}>
      ?
    </span>
  );
}

export function Section({ title, right, children, collapsible = false, defaultOpen = true, help }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={s.section}>
      <div className={cx(s.sectionHead, collapsible && s.sectionHeadClick)} onClick={collapsible ? () => setOpen(!open) : undefined}>
        {collapsible && <span>{open ? "▾" : "▸"}</span>}
        <span>{title}</span>
        <Help text={help} />
        <span className={s.spacer} />
        {right}
      </div>
      {open && children}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, help, format = (v) => v, left, right }) {
  return (
    <div className={s.field}>
      <div className={s.fieldLabel}>
        <span className={s.row}>
          {label} <Help text={help} />
        </span>
        <span className={s.fieldValue}>{format(value)}</span>
      </div>
      <input className={s.range} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {(left || right) && (
        <div className={s.row} style={{ justifyContent: "space-between" }}>
          <span className={s.hint}>{left}</span>
          <span className={s.hint}>{right}</span>
        </div>
      )}
    </div>
  );
}

export function Seg({ options, value, onChange, label, help }) {
  return (
    <div className={s.field}>
      {label && (
        <div className={s.fieldLabel}>
          <span className={s.row}>
            {label} <Help text={help} />
          </span>
        </div>
      )}
      <div className={s.seg}>
        {options.map((o) => (
          <button key={o.value} type="button" title={o.title} className={cx(s.segBtn, value === o.value && s.segActive)} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange, help }) {
  return (
    <label className={s.toggleRow} onClick={() => onChange(!checked)}>
      <span className={cx(s.toggle, checked && s.toggleOn)} />
      <span>{label}</span>
      <Help text={help} />
    </label>
  );
}

export function Stepper({ label, value, min, max, onChange, help }) {
  return (
    <div className={s.fieldLabel} style={{ marginBottom: 8 }}>
      <span className={s.row}>
        {label} <Help text={help} />
      </span>
      <span className={s.stepper}>
        <button type="button" onClick={() => onChange(Math.max(min, value - 1))}>
          −
        </button>
        <span>{value}</span>
        <button type="button" onClick={() => onChange(Math.min(max, value + 1))}>
          +
        </button>
      </span>
    </div>
  );
}

export function Metric({ label, value, help, bar, tone, title }) {
  return (
    <div className={s.metric} title={title}>
      <span className={s.metricLabel}>
        {label} <Help text={help} />
      </span>
      <span className={cx(s.metricValue, tone === "good" && s.metricGood, tone === "bad" && s.metricBad, tone === "warn" && s.metricWarn)}>{value}</span>
      {bar != null && (
        <div className={s.bar}>
          <div className={s.barFill} style={{ width: `${Math.max(0, Math.min(1, bar)) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

export function Stars({ value, onChange, small }) {
  const [hover, setHover] = useState(null);
  const shown = hover ?? value ?? 0;
  return (
    <span className={s.stars} onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={cx(s.star, small && s.starSmall, n <= shown && s.starOn)}
          onMouseEnter={() => setHover(n)}
          onClick={(e) => {
            e.stopPropagation();
            onChange?.(value === n ? null : n);
          }}
          title={value === n ? "Click again to clear" : `${n} star${n > 1 ? "s" : ""}`}
        >
          ★
        </button>
      ))}
    </span>
  );
}

export function DiffChip({ label }) {
  if (!label) return null;
  return <span className={cx(s.chip, s[`diff_${label}`])}>{label}</span>;
}

export function Progress({ value }) {
  return (
    <div className={s.progress}>
      <div className={s.progressFill} style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
    </div>
  );
}

export function Modal({ title, onClose, children, wide, right }) {
  return (
    <div className={s.modal} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx(s.modalCard, wide && s.modalWide)}>
        <div className={s.modalHead}>
          <span>{title}</span>
          <span className={s.spacer} />
          {right}
          <button className={s.iconBtn} onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className={s.modalBody}>{children}</div>
      </div>
    </div>
  );
}

export const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);
export const fmt = (x, d = 1) => (x == null || Number.isNaN(x) ? "—" : Number(x).toFixed(d));
