import { useId } from "react";

/**
 * Nhóm lựa chọn loại trừ nhau, hiện thành một dải nút (về mặt DOM là các ô radio). `compact`: dải nút nhỏ trong dòng đầu
 * của một panel; tên nhóm chỉ còn cho trình đọc màn hình.
 */
export function Choice<T extends string>({
  legend,
  value,
  options,
  onChange,
  disabled = false,
  compact = false,
}: {
  legend: string;
  value: T;
  options: [T, string][];
  onChange(value: T): void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={compact ? "choice choice--compact" : "choice"} disabled={disabled}>
      <legend>{legend}</legend>
      <div className="choice__options">
        {options.map(([option, label]) => (
          <label key={option}>
            <input type="radio" name={name} checked={value === option} onChange={() => onChange(option)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
