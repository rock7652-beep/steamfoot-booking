"use client";

export function SteamBookingCreditChoice({
  usePlan,
  onChange,
  disabled,
}: {
  usePlan: boolean;
  onChange: (usePlan: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="block min-w-0 text-base font-semibold text-earth-800">
      本次使用方式
      <select
        className="mt-2 min-h-12 w-full min-w-0 rounded-lg border border-earth-300 bg-white px-3 text-base font-normal"
        value={usePlan ? "plan" : "makeup"}
        onChange={(event) => onChange(event.target.value === "plan")}
        disabled={disabled}
      >
        <option value="makeup">優先使用補課券</option>
        <option value="plan">使用方案堂數（保留補課券）</option>
      </select>
    </label>
  );
}
