import { useId, useState } from "react";

export function PasswordInput({ label, ...inputProps }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field__control">
        <input {...inputProps} id={id} type={visible ? "text" : "password"} />
        <button type="button" className="password-field__toggle" aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`} aria-pressed={visible} onClick={() => setVisible((current) => !current)}>
          {visible ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}
