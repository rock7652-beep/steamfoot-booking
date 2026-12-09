"use client";
import { useEffect, useRef, useState } from "react";
export function DurationInput({ name, label, value, onChange }: { name: string; label: string; value: string; onChange: (value: string) => void }) {
  const [unit, setUnit] = useState(() => Number(value) % 60 === 0 ? 60 : 1);
  const [display, setDisplay] = useState(() => ({ canonical: value, text: String(Number(value) / unit) }));
  const text = display.canonical === value ? display.text : value === "" ? "" : String(Number(value) / unit);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const minutes = Number(text) * unit;
    input.current?.setCustomValidity(text !== "" && Math.abs(minutes - Math.round(minutes)) > 0.000001 ? "請輸入可換算為整數分鐘的時間，例如 1.5 小時。" : "");
  }, [text, unit]);
  return <div className="min-w-0 text-sm"><label htmlFor={name} className="text-earth-700">{label}</label><div className="mt-1 flex items-center gap-2"><span className="shrink-0 text-earth-500">前</span>
    <input ref={input} id={name} name={name} type="number" required min={0} max={43200 / unit} step="any" value={text} onChange={event => {
      const next = event.target.value;
      const minutes = Number(next) * unit;
      const canonical = next === "" ? "" : String(Math.abs(minutes - Math.round(minutes)) < 0.000001 ? Math.round(minutes) : minutes);
      setDisplay({ canonical, text: next }); onChange(canonical);
    }} className="min-h-11 w-full min-w-0 rounded-lg border border-earth-300 bg-white px-3 py-2 text-sm" />
    <select aria-label={`${label}單位`} value={unit} onChange={event => { const next = Number(event.target.value); setUnit(next); setDisplay({ canonical: value, text: value === "" ? "" : String(Number(value) / next) }); }} className="min-h-11 shrink-0 rounded-lg border border-earth-300 bg-white px-3 text-sm"><option value={60}>小時</option><option value={1}>分鐘</option></select>
  </div></div>;
}
