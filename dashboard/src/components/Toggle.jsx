export default function Toggle({ checked, onChange, children, ...props }) {
  return <label className="row"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} {...props} />{children}</label>
}
