"use client";
// Small UI primitives for the lab.
import s from "../lab.module.css";

export const cx = (...xs) => xs.filter(Boolean).join(" ");

export function Section({ title, right, children }) {
  return (
    <div className={s.section}>
      <div className={s.sectionHead}>
        <span>{title}</span>
        <span className={s.spacer} />
        {right}
      </div>
      {children}
    </div>
  );
}

export function Seg({ options, value, onChange }) {
  return (
    <div className={s.seg}>
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} className={cx(s.segBtn, value === o.value && s.segActive)} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ label, value, min, max, onChange, title }) {
  return (
    <div className={s.fieldLabel} title={title}>
      <span>{label}</span>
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
